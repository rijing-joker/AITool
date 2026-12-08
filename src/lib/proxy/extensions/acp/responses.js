"use strict";

// Native HTTP Responses continuation follows EasyCLIProxyAPI d439dc8f (MIT).
// This registry exists only in the live bridge and holds no persistent prompts.
const { randomUUID } = require("node:crypto");
const protocol = require("./protocol");
const { fail } = require("./state");
const MAX_SESSIONS = 6;
const LIVE_MS = 2 * 60 * 1000;

const invalid = () => fail("ACP_RESPONSES_UNSUPPORTED", 400);
const isObject = value => value && typeof value === "object" && !Array.isArray(value);
function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content) || content.some(part => !["input_text", "output_text", "text"].includes(part?.type) || typeof part.text !== "string")) {
    throw fail("ACP_TEXT_ONLY", 400);
  }
  return content.map(part => part.text).join("");
}

function toolKey(name, namespace) {
  if (typeof name !== "string" || !/^[A-Za-z_][A-Za-z_0-9-]{0,63}$/.test(name)) throw invalid();
  if (namespace == null) return name;
  if (typeof namespace !== "string" || !/^[A-Za-z_][A-Za-z_0-9.-]{0,95}$/.test(namespace)) throw invalid();
  return `aitool_ns_${protocol.digest([namespace, name]).slice(0, 40)}`;
}

function declarations(tools = []) {
  if (!Array.isArray(tools)) throw invalid();
  const functions = [], names = new Map();
  const add = (tool, namespace) => {
    if (tool?.type !== "function") throw invalid();
    const key = toolKey(tool.name, namespace);
    if (names.has(key) || functions.length >= 64) throw invalid();
    names.set(key, { name: tool.name, ...(namespace ? { namespace } : {}) });
    functions.push({ type: "function", function: { name: key, description: tool.description, parameters: tool.parameters, strict: tool.strict } });
  };
  for (const tool of tools) {
    if (tool?.type === "namespace" && typeof tool.name === "string" && Array.isArray(tool.tools)) {
      for (const child of tool.tools) add(child, tool.name);
    } else add(tool);
  }
  return { functions, names };
}

function inputMessages(input) {
  if (typeof input === "string") return [{ role: "user", content: input }];
  if (!Array.isArray(input) || input.length > 4096) throw invalid();
  const messages = [];
  for (const item of input) {
    if (!isObject(item)) throw invalid();
    if (item.type === "reasoning") continue;
    if (item.type === "function_call") {
      const call = { id: item.call_id, type: "function", function: {
        name: toolKey(item.name, item.namespace), arguments: item.arguments,
      } };
      const previous = messages.at(-1);
      if (previous?.role === "assistant") (previous.tool_calls ||= []).push(call);
      else messages.push({ role: "assistant", content: null, tool_calls: [call] });
      continue;
    }
    if (item.type === "function_call_output") {
      messages.push({ role: "tool", tool_call_id: item.call_id, content: textOf(item.output) });
      continue;
    }
    if (item.type != null && item.type !== "message" || !["system", "developer", "user", "assistant"].includes(item.role)) throw invalid();
    messages.push({ role: item.role, content: textOf(item.content) });
  }
  return messages;
}

function normalize(body, parent) {
  const allowed = new Set(["model", "input", "instructions", "tools", "tool_choice", "stream", "store", "previous_response_id",
    "reasoning", "max_output_tokens", "temperature", "top_p", "parallel_tool_calls", "metadata", "client_metadata",
    "prompt_cache_key", "safety_identifier", "include", "text", "user"]);
  if (!isObject(body) || Object.keys(body).some(key => !allowed.has(key)) ||
      typeof body.model !== "string" || !body.model.startsWith("acp/") ||
      body.previous_response_id != null && typeof body.previous_response_id !== "string" ||
      body.instructions != null && typeof body.instructions !== "string" || body.client_metadata != null && !isObject(body.client_metadata) ||
      body.reasoning != null && !isObject(body.reasoning) || body.text != null && !isObject(body.text) ||
      body.text?.format != null && body.text.format.type !== "text" ||
      body.include != null && (!Array.isArray(body.include) || body.include.some(field => field !== "reasoning.encrypted_content"))) throw invalid();
  const input = inputMessages(body.input);
  if (!input.length) throw invalid();
  const declared = body.tools == null && parent ? parent.declared : declarations(body.tools);
  const messages = parent ? [...parent.turn.expected, ...input] : [...input];
  if (body.instructions) messages.unshift({ role: "system", content: body.instructions });
  if (parent && body.instructions) {
    // The live session already owns its original system append.
    messages.shift();
    if (body.instructions !== parent.instructions) throw fail("ACP_CONTINUATION_CHANGED", 409);
  }
  const toolChoice = body.tool_choice ?? parent?.chat.tool_choice;
  const chat = { model: body.model, messages, tools: declared.functions, tool_choice: toolChoice,
    stream: body.stream, store: body.store, max_completion_tokens: body.max_output_tokens,
    temperature: body.temperature, top_p: body.top_p, parallel_tool_calls: body.parallel_tool_calls,
    metadata: body.metadata, user: body.user, prompt_cache_key: body.prompt_cache_key, safety_identifier: body.safety_identifier };
  return { chat, declared, input, instructions: body.instructions ?? parent?.instructions, ignored: [
    ...(body.reasoning ? ["reasoning"] : []), ...(body.text?.verbosity ? ["text.verbosity"] : []),
  ] };
}

function createRegistry({ waitMs = 600000 } = {}) {
  const entries = new Map();
  const remove = (id, record) => { entries.delete(id); clearTimeout(record.timer); };
  function dropTurn(turn) {
    for (const [id, record] of entries) if (record.turn === turn) remove(id, record);
  }
  async function retire(id, record) {
    remove(id, record);
    await record.turn.cancel();
  }
  function prepare(body, scope, state, models) {
    const owns = record => record?.scope === scope && record.turn.accountId === state.active &&
      record.turn.generation === state.generation && !record.turn.disposed;
    const id = body?.previous_response_id;
    let parent = id == null ? null : entries.get(id);
    if (id != null && !owns(parent)) throw fail("ACP_CONTINUATION_CHANGED", 409);
    const input = normalize(body, parent);
    const request = protocol.parse(input.chat, models);
    let delta = input.input;
    if (!parent) {
      const matches = [];
      for (const record of entries.values()) {
        if (!owns(record) || record.turn.identity !== protocol.requestIdentity(request)) continue;
        const count = record.turn.expected.length;
        if (count >= request.messages.length) continue;
        if (protocol.historyDigest(request.messages.slice(0, count)) === protocol.historyDigest(record.turn.expected)) matches.push(record);
      }
      if (matches.length === 1) {
        [parent] = matches;
        delta = request.messages.slice(parent.turn.expected.length);
      }
    }
    if (request.results.length && !parent) throw fail("ACP_CONTINUATION_CHANGED", 409);
    if (parent) {
      if (parent.turn.identity !== protocol.requestIdentity(request) || Boolean(request.results.length) === parent.turn.done ||
          delta.some(message => message.role !== (request.results.length ? "tool" : "user"))) throw fail("ACP_CONTINUATION_CHANGED", 409);
      if (!request.results.length) request.prompt = protocol.parse({ ...input.chat, messages: delta }, models).prompt;
    }
    return { ...input, request, parent };
  }
  function consume(record) {
    if (entries.get(record.id) !== record) throw fail("ACP_CONTINUATION_CHANGED", 409);
    remove(record.id, record);
  }
  function remember(id, scope, plan, turn, pending) {
    if (turn.disposed) return;
    dropTurn(turn);
    const record = { id, scope, turn, declared: plan.declared, instructions: plan.instructions, chat: { tool_choice: plan.chat.tool_choice } };
    record.timer = setTimeout(() => { void retire(id, record).catch(() => {}); }, pending ? waitMs : LIVE_MS);
    record.timer.unref();
    entries.set(id, record);
    if (entries.size > MAX_SESSIONS) {
      const [oldId, old] = entries.entries().next().value;
      void retire(oldId, old).catch(() => {});
    }
  }
  return { prepare, consume, remember, dropTurn };
}

function wireUsage(value) {
  return value ? { input_tokens: value.prompt_tokens, output_tokens: value.completion_tokens, total_tokens: value.total_tokens,
    input_tokens_details: value.prompt_tokens_details, output_tokens_details: value.completion_tokens_details } : null;
}

function responder(res, model, names, stream, responseId) {
  const id = `resp_acp_${responseId.replaceAll("-", "")}`, created_at = Math.floor(Date.now() / 1000);
  const message = { id: `msg_${randomUUID().replaceAll("-", "")}`, type: "message", role: "assistant", status: "in_progress", content: [] };
  const output = [];
  const envelope = (status, usage = null) => ({ id, object: "response", created_at, model, status, output, usage, error: null, incomplete_details: null });
  let sequence = 0, started = false, partOpen = false, text = "";
  const emit = (type, fields) => {
    if (res.destroyed) throw fail("ACP_CANCELED", 499);
    if (!res.headersSent) res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
    if (res.writableLength > 2 * 1024 * 1024) throw fail("ACP_RESPONSE_LIMIT", 502);
    res.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: sequence++, ...fields })}\n\n`);
  };
  const start = () => {
    if (started) return;
    started = true;
    emit("response.created", { response: envelope("in_progress") });
    emit("response.in_progress", { response: envelope("in_progress") });
  };
  const onText = part => {
    start();
    if (!partOpen) {
      partOpen = true;
      emit("response.output_item.added", { output_index: 0, item: message });
      emit("response.content_part.added", { item_id: message.id, output_index: 0, content_index: 0, part: { type: "output_text", text: "", annotations: [] } });
    }
    text += part;
    emit("response.output_text.delta", { item_id: message.id, output_index: 0, content_index: 0, delta: part });
  };
  function complete(result) {
    if (stream) start();
    const content = result.message.content;
    if (content) {
      if (stream && !partOpen) onText(content);
      const part = { type: "output_text", text: stream ? text : content, annotations: [] };
      Object.assign(message, { status: "completed", content: [part] });
      output.push(message);
      if (stream) {
        emit("response.output_text.done", { item_id: message.id, output_index: 0, content_index: 0, text });
        emit("response.content_part.done", { item_id: message.id, output_index: 0, content_index: 0, part });
        emit("response.output_item.done", { output_index: 0, item: message });
      }
    }
    for (const call of result.message.tool_calls || []) {
      const item = { type: "function_call", id: `fc_${randomUUID().replaceAll("-", "")}`, call_id: call.id, status: "completed",
        ...(names.get(call.function.name) || { name: call.function.name }), arguments: call.function.arguments };
      const output_index = output.length;
      output.push(item);
      if (stream) {
        emit("response.output_item.added", { output_index, item: { ...item, status: "in_progress", arguments: "" } });
        emit("response.function_call_arguments.delta", { output_index, item_id: item.id, delta: item.arguments });
        emit("response.function_call_arguments.done", { output_index, item_id: item.id, arguments: item.arguments });
        emit("response.output_item.done", { output_index, item });
      }
    }
    const response = envelope("completed", wireUsage(result.usage));
    if (stream) { emit("response.completed", { response }); res.end(); }
    return response;
  }
  return { id, onText: stream ? onText : undefined, complete };
}

module.exports = { createRegistry, responder };
