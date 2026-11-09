"use strict";
// OpenClaw / Copilot transcript mapping follows cc-switch bd487e8 (MIT).
const fs = require("node:fs/promises");
const path = require("node:path");
const { nativeBlocks, legacyBlocks } = require("./session-blocks");
const { normalizeShellOutput } = require("./session-tool-results");
const APPS = ["openclaw", "copilot"];
const parse = (value) => {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};
const time = (value) => {
  const n = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(n) ? n : null;
};
function roots(app, home, env = {}) {
  return app === "openclaw"
    ? [
        path.join(
          env.OPENCLAW_STATE_DIR || path.join(home, ".openclaw"),
          "agents",
        ),
      ]
    : [
        path.join(
          env.COPILOT_HOME || path.join(home, ".copilot"),
          "session-state",
        ),
      ];
}
async function document(file, validate) {
  await validate(file);
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > 128 * 1024 * 1024)
    throw new Error("Session exceeds the transcript size limit");
  return (await fs.readFile(file, "utf8"))
    .split("\n")
    .map(parse)
    .filter(Boolean);
}
async function companion(file, app, validate) {
  const target = path.join(
    path.dirname(file),
    app === "copilot" ? "workspace.yaml" : "sessions.json",
  );
  try {
    await validate(target);
    if ((await fs.stat(target)).size > 4 * 1024 * 1024)
      throw new Error("Session metadata is too large");
    const raw = await fs.readFile(target, "utf8");
    return app === "copilot"
      ? require("yaml").parse(raw) || {}
      : parse(raw) || {};
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}
async function validateSource(app, source, home, env, validate) {
  if (!path.isAbsolute(source))
    throw new Error("Session path must be absolute");
  const valid = roots(app, home, env).some((root) => {
    const parts = path.relative(root, source).split(path.sep);
    return app === "copilot"
      ? parts.length === 2 && parts[1] === "events.jsonl"
      : parts.length === 3 &&
          parts[1] === "sessions" &&
          parts[2].endsWith(".jsonl");
  });
  if (!valid) throw new Error("Not a registered session transcript");
  await validate(source);
}
async function dependencies(app, source, validate) {
  const files = [await validate(source)];
  const sidecar = path.join(
    path.dirname(source),
    app === "copilot" ? "workspace.yaml" : "sessions.json",
  );
  try {
    await fs.lstat(sidecar);
    files.push(await validate(sidecar));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return files.sort();
}
async function read(app, source, validate) {
  const rows = await document(source, validate);
  if (app === "openclaw") {
    const folded = require("./session-sources").fold("pi", rows);
    for (const message of folded.messages)
      if (message.role === "user") {
        message.content = message.content.replace(
          /\n\[message_id:[^\n]*\]\s*$/,
          "",
        );
        message.blocks = (message.blocks || legacyBlocks(message)).map(
          (block) =>
            block.type === "text"
              ? {
                  ...block,
                  text: block.text.replace(/\n\[message_id:[^\n]*\]\s*$/, ""),
                }
              : block,
        );
      }
    return folded;
  }
  const messages = [];
  let pending = null;
  for (const event of rows) {
    const data = event.data || {};
    if (data.parentToolCallId != null) continue;
    const row = {
      role: "assistant",
      content: "",
      ts: time(event.timestamp),
      id: data.messageId || event.id,
    };
    if (event.type === "session.usage_record") {
      pending = data.usage;
      continue;
    }
    if (event.type === "user.message") {
      row.role = "user";
      row.content = typeof data.content === "string" ? data.content : "";
    } else if (event.type === "assistant.message") {
      row.content = typeof data.content === "string" ? data.content : "";
      row.thinking = data.reasoningText;
      row.model = data.model || pending?.model;
      row.toolCalls = (data.toolRequests || [])
        .filter((call) => call.name !== "report_intent")
        .map((call) => ({
          id: call.toolCallId,
          name: call.name,
          input: call.arguments,
        }));
      if (pending)
        row.meta = {
          inputTokens: pending.inputTokens,
          outputTokens: pending.outputTokens,
          cacheReadTokens: pending.cacheReadTokens,
          durationMs: pending.durationMs,
        };
      pending = null;
    } else if (event.type === "tool.execution_complete") {
      if (
        data.result?.detailedContent &&
        data.result.content === "Intent logged"
      )
        continue;
      row.role = "tool";
      const content =
        data.success === false
          ? data.error?.message || ""
          : data.result?.content || "";
      row.toolResults = [
        {
          callId: data.toolCallId,
          ...normalizeShellOutput(content),
          status:
            data.success === false
              ? "failed"
              : data.success === true
                ? "success"
                : undefined,
        },
      ];
      row.content = row.toolResults[0].output;
    } else if (event.type === "session.compaction_complete") {
      row.role = "system";
      row.blocks = [
        { type: "event", kind: "compaction", text: data.summaryContent || "" },
      ];
    } else continue;
    row.blocks ||= legacyBlocks(row);
    if (row.blocks.length) messages.push(row);
  }
  return { messages, usage: null };
}
async function list(app, home, env, validate) {
  const files = [];
  const entries = async (dir) => {
    try {
      await validate(dir);
      return await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  };
  for (const root of roots(app, home, env))
    for (const entry of await entries(root)) {
      if (!entry.isDirectory()) continue;
      if (app === "copilot")
        files.push(path.join(root, entry.name, "events.jsonl"));
      else
        for (const item of await entries(
          path.join(root, entry.name, "sessions"),
        ))
          if (item.isFile() && item.name.endsWith(".jsonl"))
            files.push(path.join(root, entry.name, "sessions", item.name));
    }
  const sessions = [];
  for (const sourcePath of files)
    try {
      const records = await document(sourcePath, validate),
        extra = await companion(sourcePath, app, validate);
      const header = records.find(
        (row) => row.type === (app === "copilot" ? "session.start" : "session"),
      );
      const sessionId = String(
        extra.id ||
          header?.data?.sessionId ||
          header?.id ||
          path.basename(
            app === "copilot" ? path.dirname(sourcePath) : sourcePath,
            ".jsonl",
          ),
      );
      const transcript = await read(app, sourcePath, validate);
      const first = transcript.messages.find(
        (row) => row.role === "user" && !row.injected && row.content?.trim(),
      );
      const last = [...transcript.messages]
        .reverse()
        .find((row) => row.role === "assistant" && row.content?.trim());
      const display =
        app === "openclaw"
          ? Object.values(extra).find((row) => row?.sessionId === sessionId)
              ?.displayName
          : extra.name;
      const times = records
        .map((row) => time(row.timestamp))
        .filter(Number.isFinite);
      sessions.push({
        appId: app,
        sessionId,
        sourcePath,
        title: display || first?.content.slice(0, 80) || null,
        summary:
          extra.summary ||
          last?.content.slice(0, 160) ||
          first?.content.slice(0, 160) ||
          null,
        projectDir:
          extra.cwd || header?.data?.context?.cwd || header?.cwd || null,
        createdAt:
          time(
            extra.created_at || header?.data?.startTime || header?.timestamp,
          ) ||
          times[0] ||
          null,
        lastActiveAt: time(extra.updated_at) || times.at(-1) || null,
        resumeCommand:
          app === "copilot" && /^[\w-]+$/.test(sessionId)
            ? `copilot --resume ${sessionId}`
            : null,
      });
    } catch (error) {
      if (
        error.code !== "ENOENT" &&
        /outside|symlink|metadata/.test(error.message)
      )
        throw error;
    }
  return sessions;
}
module.exports = { APPS, roots, list, read, dependencies, validateSource };
