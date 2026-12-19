"use strict";
const { createDecoder, hasError } = require("./health-stream");
const session = require("../commandcode-session");
const SECTIONS = new Set(["openai-compatibility", "codex", "claude", "gemini", "xai", "meta", "vertex", "interactions"]);
function select(document, target) {
  if (!document || document["config-version"] !== 8 || !SECTIONS.has(target?.section)) throw new Error("FIXED_TASK_NATIVE_CONFIG_REQUIRED");
  const groups = document["api-keys"]?.[target.section];
  if (!Array.isArray(groups) || !Number.isInteger(target.groupIndex) || target.groupIndex < 0 || !Number.isInteger(target.keyIndex) || target.keyIndex < 0) throw new Error("FIXED_TASK_INVALID_TARGET");
  const group = groups[target.groupIndex], key = group?.keys?.[target.keyIndex];
  if (!group || group.disabled === true || !key || key.disabled === true || typeof key["api-key"] !== "string" || !key["api-key"].trim() || key.weight != null && !(Number(key.weight) > 0)) throw new Error("FIXED_TASK_TARGET_UNAVAILABLE");
  if (typeof target.model !== "string" || !target.model || target.model.length > 4096 || !Array.isArray(group.models)) throw new Error("FIXED_TASK_INVALID_MODEL");
  const model = group.models.find(model => (model.alias || model.name) === target.model);
  if (!model || model.disabled === true || model.image === true || typeof model.name !== "string" || !model.name) throw new Error("FIXED_TASK_INVALID_MODEL");
  const prefix = typeof group.prefix === "string" && group.prefix.trim() ? group.prefix.trim().replace(/\/$/, "") + "/" : "";
  return { group, key, model, routeModel: prefix + target.model, nativeIndex: key.auth_index || key["auth-index"] || null };
}
function isolatedConfig(document, target, { port, managementKey, clientKey, directory, sessionId = null }) {
  const selected = select(document, target), clone = structuredClone(selected.group);
  const key = structuredClone(selected.key); for (const field of ["auth_index", "auth-index", "test-model", "testModel"]) delete key[field];
  for (const field of ["auth_index", "auth-index", "test-model", "testModel"]) delete clone[field];
  clone.keys = [key]; clone["request-retry"] = 0;
  // A private core serves this job alone, so Command Code gets a plain
  // conversation id instead of the rule the shared core expands.
  const group = session.withStaticSession(target.section, clone, sessionId);
  const cfg = { "config-version": 8, server: { host: "127.0.0.1", port },
    management: { "secret-key": managementKey, "allow-remote": false, "disable-control-panel": true, "disable-auto-update-panel": true },
    access: { "api-keys": [clientKey] }, oauth: { "auth-dir": directory }, "api-keys": { [target.section]: [group] },
    requests: { ...structuredClone(document.requests || {}), streaming: { ...structuredClone(document.requests?.streaming || {}), "bootstrap-retries": 0 }, "passthrough-headers": false },
    upstream: structuredClone(document.upstream || {}), models: structuredClone(document.models || {}), payload: structuredClone(document.payload || {}),
    routing: { retry: { "request-retry": 0 }, "session-affinity-rebind-on": "never" },
    observability: { logs: { "request-log": false, "error-logs-max-files": 0 }, usage: { "usage-statistics-enabled": true, "redis-usage-queue-retention-seconds": 3600 } } };
  return { config: cfg, routeModel: selected.routeModel, nativeIndex: selected.nativeIndex };
}
// Accept only complete Chat stream observations. No transport bytes or response
// bodies are returned as saved facts; content/tool messages remain in memory.
async function readChat(response, { signal, maxBytes = 256 * 1024, onFirst } = {}) {
  if (!response.ok) {
    // A refusal is read only far enough to name it; the text is never saved.
    const status = response.status;
    const text = status === 400 ? await peekBody(response) : "";
    if (status !== 400) await response.body?.cancel();
    const refused = status === 400 && session.isSessionRequired(400, text);
    const error = new Error(refused ? "FIXED_TASK_SESSION_ID_REQUIRED" : "FIXED_TASK_HTTP_ERROR"); error.status = status; throw error;
  }
  if (!/text\/event-stream/i.test(response.headers.get("content-type") || "")) { await response.body?.cancel(); throw new Error("FIXED_TASK_STREAM_REQUIRED"); }
  const reader = response.body.getReader(), decoder = createDecoder("text/event-stream"), calls = new Map();
  let bytes = 0, content = "", model = null, finish = null, usage = null, first = false;
  try {
    for (;;) {
      const { done, value } = await reader.read(); signal?.throwIfAborted(); bytes += value?.byteLength || 0;
      if (bytes > maxBytes) throw new Error("FIXED_TASK_RESPONSE_LIMIT");
      for (const event of decoder.push(value, done)) {
        if (hasError(event)) throw new Error("FIXED_TASK_UPSTREAM_ERROR");
        if (typeof event.model === "string" && event.model.length <= 4096) { if (model && model !== event.model) throw new Error("FIXED_TASK_RESPONSE_MODEL_CONFLICT"); model = event.model; }
        if (event.usage && typeof event.usage === "object") usage = event.usage;
        const choices = Array.isArray(event.choices) ? event.choices : [];
        if (choices.some(choice => choice.index !== 0)) throw new Error("FIXED_TASK_MULTIPLE_CHOICES");
        for (const choice of choices) {
          if (typeof choice.delta?.content === "string" && choice.delta.content) { content += choice.delta.content; if (!first) { first = true; onFirst?.(); } }
          for (const call of Array.isArray(choice.delta?.tool_calls) ? choice.delta.tool_calls : []) {
            if (!Number.isInteger(call.index) || call.index < 0 || call.index > 3) throw new Error("FIXED_TASK_TOOL_LIMIT");
            const previous = calls.get(call.index) || { id: "", type: "function", function: { name: "", arguments: "" } };
            if (call.id != null) { if (typeof call.id !== "string" || previous.id && previous.id !== call.id) throw new Error("FIXED_TASK_TOOL_ID_CONFLICT"); previous.id = call.id; }
            if (call.type != null && call.type !== "function") throw new Error("FIXED_TASK_TOOL_TYPE");
            for (const field of ["name", "arguments"]) if (call.function?.[field] != null) { if (typeof call.function[field] !== "string") throw new Error("FIXED_TASK_TOOL_FORMAT"); previous.function[field] += call.function[field]; }
            calls.set(call.index, previous); if (!first) { first = true; onFirst?.(); }
          }
          if (choice.finish_reason != null) { if (finish && finish !== choice.finish_reason) throw new Error("FIXED_TASK_FINISH_CONFLICT"); finish = choice.finish_reason; }
        }
      }
      if (done) break;
    }
    if (!finish) throw new Error("FIXED_TASK_TRUNCATED_STREAM");
    return { content, calls: [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, call]) => call), model, finish, usage };
  } finally { await reader.cancel().catch(() => {}); }
}
async function peekBody(response, limit = 4096) {
  const reader = response.body?.getReader?.(); if (!reader) return "";
  const decoder = new TextDecoder(); let text = "", bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      bytes += value.byteLength; text += decoder.decode(value, { stream: true });
      if (bytes >= limit) break;
    }
  } catch { return ""; }
  finally { await reader.cancel().catch(() => {}); }
  return text.slice(0, limit);
}
module.exports = { select, isolatedConfig, readChat };
