"use strict";

// Ordered transcript blocks, adapted from cc-switch bd487e8 (MIT). Legacy
// messages remain a supported projection; references never authorize a read.
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const text = (value) => (typeof value === "string" ? value : "");

function imageBlock(value) {
  const source = value?.source;
  const url = value?.image_url?.url || value?.image_url || value?.url;
  const dataUrl =
    source?.type === "base64"
      ? `data:${source.media_type};base64,${source.data}`
      : typeof url === "string" && url.startsWith("data:image/")
        ? url
        : typeof value?.data === "string" && typeof value?.mimeType === "string"
          ? `data:${value.mimeType};base64,${value.data}`
          : value?.dataUrl;
  const file = source?.type === "file" ? source.path : value?.path;
  if (dataUrl && dataUrl.length <= Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 100)
    return {
      type: "image",
      image: {
        dataUrl,
        mediaType: dataUrl.slice(5, dataUrl.indexOf(";")),
        alt: value.alt,
      },
    };
  if (typeof file === "string")
    return { type: "image", image: { path: file, alt: value.alt } };
  return { type: "image", image: { oversized: true } };
}

function nativeBlocks(parts, calls = [], results = []) {
  if (typeof parts === "string")
    return parts ? [{ type: "text", text: parts }] : [];
  const blocks = [];
  for (const part of Array.isArray(parts) ? parts : []) {
    if (!part) continue;
    if (typeof part === "string") {
      blocks.push({ type: "text", text: part });
      continue;
    }
    if (["image", "input_image", "image_url"].includes(part.type))
      blocks.push(imageBlock(part));
    else if (
      ["thinking", "reasoning", "redacted_thinking"].includes(part.type) ||
      part.thought
    )
      blocks.push({ type: "thinking", text: text(part.thinking || part.text) });
    else if (
      ["tool_use", "toolCall", "tool_call", "tool-call"].includes(part.type)
    ) {
      const call = calls.find(
        (call) => (call.id || call.callId) === (part.id || part.callId),
      ) || {
        id: part.id,
        name: part.name,
        input: part.input || part.arguments,
      };
      blocks.push({ type: "tool_call", call });
    } else if (["step-start", "step-finish"].includes(part.type)) {
      blocks.push({
        type: "step",
        phase: part.type === "step-start" ? "start" : "finish",
        costUsd: part.cost,
        tokens: part.tokens,
      });
    } else if (part.type === "tool") {
      const id = part.callID || part.id;
      const call = calls.find((call) => call.id === id);
      const result = results.find((result) => result.callId === id);
      if (call) blocks.push({ type: "tool_call", call });
      if (result) blocks.push({ type: "tool_result", result });
    } else if (["tool_result", "toolResult"].includes(part.type)) {
      const result = results.find(
        (result) =>
          (result.toolUseId || result.callId) ===
          (part.tool_use_id || part.toolCallId),
      ) || {
        callId: part.tool_use_id || part.toolCallId,
        content: text(part.content),
        isError: part.is_error,
      };
      blocks.push({ type: "tool_result", result });
      for (const image of Array.isArray(part.content)
        ? part.content.filter((item) => item?.type === "image")
        : [])
        blocks.push(imageBlock(image));
    } else if (typeof part.text === "string")
      blocks.push({ type: "text", text: part.text });
  }
  return blocks;
}

function legacyBlocks(message) {
  if (Array.isArray(message.blocks)) return message.blocks;
  const blocks = [];
  // A mixed legacy user row resolves earlier calls before starting a question.
  if (message.role === "user")
    for (const result of message.toolResults || [])
      blocks.push({ type: "tool_result", result });
  if (message.thinking)
    blocks.push({
      type: "thinking",
      text: message.thinking,
      full: message.thinkingRef,
    });
  if (
    message.content &&
    !(message.role === "tool" && message.toolResults?.length)
  )
    blocks.push({
      type: "text",
      text: message.content,
      full: message.contentRef,
    });
  for (const call of message.toolCalls || [])
    blocks.push({ type: "tool_call", call });
  if (message.role !== "user")
    for (const result of message.toolResults || [])
      blocks.push({ type: "tool_result", result });
  for (const image of message.images || [])
    blocks.push({ type: "image", image });
  return blocks;
}

function transcriptBlocks(session, preview = false) {
  let turn = 0;
  const messages = session.messages.map((message, index) => {
    const blocks = legacyBlocks(message).map((block) => structuredClone(block));
    if (
      !message.injected &&
      message.role === "user" &&
      blocks.some(
        (block) =>
          (block.type === "text" && block.text?.trim()) ||
          block.type === "image",
      )
    )
      turn++;
    const row = {
      role: message.role,
      content: preview
        ? (message.content || "").slice(0, 1200)
        : message.content || "",
      ts: message.ts,
      id: message.id || `m${index}`,
      turnId: message.turnId || `t${turn}`,
      injected: message.injected === true,
      blocks,
      meta: {
        ...message.meta,
        ...(message.model ? { model: message.model } : {}),
        ...(message.usage ? { usage: message.usage } : {}),
      },
    };
    if (preview)
      for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
        const block = blocks[blockIndex];
        const replace = (object, field, suffix) => {
          const value = object?.[field];
          if (value == null) return;
          const encoded =
            typeof value === "string" ? value : JSON.stringify(value);
          if (encoded.length <= 4096) return;
          object[`${field}Ref`] = {
            id: `${index}:block:${blockIndex}:${suffix}`,
            length: encoded.length,
            ...(typeof value !== "string" ? { encoding: "json" } : {}),
          };
          if (typeof value === "string") object[field] = encoded.slice(0, 1200);
          else delete object[field];
        };
        replace(block, "text", "text");
        const originalPatch = block.call?.patch;
        if (block.call) {
          let args =
            block.call.input ?? block.call.args ?? block.call.arguments;
          if (typeof args === "string") {
            try {
              args = JSON.parse(args);
            } catch {
              args = { text: args };
            }
          }
          if (args && typeof args === "object")
            block.call.previewInput = Object.fromEntries(
              Object.entries(args)
                .filter(
                  ([key, value]) =>
                    [
                      "file_path",
                      "filePath",
                      "path",
                      "fileName",
                      "command",
                      "cmd",
                      "pattern",
                      "query",
                      "description",
                      "prompt",
                      "url",
                      "agent_type",
                      "model",
                    ].includes(key) && typeof value === "string",
                )
                .map(([key, value]) => [key, value.slice(0, 400)]),
            );
        }
        for (const field of ["input", "args", "arguments", "patch"])
          replace(block.call, field, `call.${field}`);
        if (block.call?.patchRef && originalPatch) {
          block.call.patch = { ...originalPatch };
          delete block.call.patch.body;
        }
        for (const field of ["output", "content", "diff", "structuredPatch"])
          replace(block.result, field, `result.${field}`);
        if (block.image?.dataUrl) {
          const value = block.image.dataUrl;
          block.image.imageRef = {
            id: `${index}:block:${blockIndex}:image.dataUrl`,
            length: value.length,
          };
          delete block.image.dataUrl;
        }
      }
    return row;
  });
  return { ...session, schemaVersion: 2, messages, preview };
}

function blockValue(session, reference) {
  const match = String(reference).match(
    /^(\d+):block:(\d+):(text|(?:call|result|image)\.[a-zA-Z]+)$/,
  );
  if (!match) throw new Error("Invalid session block reference");
  const block = legacyBlocks(session.messages[Number(match[1])] || {})[
    Number(match[2])
  ];
  const [object, field] = match[3].split(".");
  const value = field ? block?.[object]?.[field] : block?.[object];
  if (value == null) throw new Error("Session content is unavailable");
  return typeof value === "string" ? value : JSON.stringify(value);
}

module.exports = {
  nativeBlocks,
  legacyBlocks,
  imageBlock,
  transcriptBlocks,
  blockValue,
  MAX_IMAGE_BYTES,
};
