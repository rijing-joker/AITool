"use strict";
const net = require("node:net");
const { normalizeRecord } = require("./usage-record");
const MAX_BUFFER = 1024 * 1024, MAX_BULK = 256 * 1024;
function frame(buffer, offset = 0, depth = 0) {
  if (depth > 4) throw new Error("FIXED_TASK_USAGE_DEPTH");
  const end = buffer.indexOf("\r\n", offset); if (end < 0) return null;
  const kind = String.fromCharCode(buffer[offset]), text = buffer.toString("utf8", offset + 1, end), next = end + 2;
  if (kind === "+" || kind === "-") return { value: { kind, text }, next };
  if (!["*", "$", ":"].includes(kind) || !/^-?\d{1,9}$/.test(text)) throw new Error("FIXED_TASK_USAGE_FRAME");
  const count = Number(text);
  if (kind === ":") return { value: count, next };
  if (count === -1) return { value: null, next };
  if (count < 0 || count > (kind === "*" ? 32 : MAX_BULK)) throw new Error("FIXED_TASK_USAGE_LIMIT");
  if (kind === "$") {
    if (buffer.length < next + count + 2) return null;
    if (buffer[next + count] !== 13 || buffer[next + count + 1] !== 10) throw new Error("FIXED_TASK_USAGE_FRAME");
    return { value: buffer.toString("utf8", next, next + count), next: next + count + 2 };
  }
  const values = []; let position = next;
  for (let index = 0; index < count; index++) { const parsed = frame(buffer, position, depth + 1); if (!parsed) return null; values.push(parsed.value); position = parsed.next; }
  return { value: values, next: position };
}
function sanitize(value) {
  const row = normalizeRecord(value); if (!row || typeof row.execution_id !== "string" || !row.execution_id || row.execution_id.length > 512) return null;
  // Every fixed task has a nonempty prompt. The core emits an all-zero receipt
  // when the upstream supplies no usage; that cannot establish a free call.
  row.usage_known = row.usage_known !== false && Object.entries(row.tokens).some(([key, count]) => key !== "accountingVersion" && Number.isFinite(count) && count > 0);
  return Object.fromEntries(["id", "request_id", "execution_id", "timestamp", "provider", "model", "alias", "response_model", "executor_type", "latencyMs", "ttftMs", "tokens", "usage_known", "usageDetails", "failed", "canceled", "failure_status", "failure_code", "auth_index", "source_hash", "api_key_hash", "api_key_display"].filter(key => row[key] !== undefined).map(key => [key, row[key]]));
}
function subscribe({ port, token, onRecord, signal }) {
  return new Promise((resolve, reject) => {
    let pending = Buffer.alloc(0), ready = false, auth = false; const seen = new Set();
    const socket = net.connect({ port, host: "127.0.0.1" });
    const command = values => "*" + values.length + "\r\n" + values.map(value => `$${Buffer.byteLength(value)}\r\n${value}\r\n`).join("");
    const abort = () => socket.destroy(signal.reason instanceof Error ? signal.reason : new Error("FIXED_TASK_CANCELED"));
    const timer = setTimeout(() => socket.destroy(new Error("FIXED_TASK_USAGE_TIMEOUT")), 5000);
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener("abort", abort); };
    if (signal?.aborted) abort(); else signal?.addEventListener("abort", abort, { once: true });
    socket.once("connect", () => socket.write(command(["AUTH", token])));
    socket.on("data", chunk => {
      try {
        pending = pending.length ? Buffer.concat([pending, chunk]) : chunk; if (pending.length > MAX_BUFFER) throw new Error("FIXED_TASK_USAGE_LIMIT");
        for (;;) {
          const parsed = frame(pending); if (!parsed) break; pending = pending.subarray(parsed.next); const value = parsed.value;
          if (!auth) { if (value?.kind !== "+" || value.text !== "OK") throw new Error("FIXED_TASK_USAGE_AUTH_FAILED"); auth = true; socket.write(command(["SUBSCRIBE", "usage"])); }
          else if (!ready && Array.isArray(value) && value[0] === "subscribe" && value[1] === "usage") { ready = true; clearTimeout(timer); resolve({ socket, close: () => { cleanup(); socket.destroy(); } }); }
          else if (ready && Array.isArray(value) && value[0] === "message" && value[1] === "usage") {
            let row; try { row = sanitize(JSON.parse(value[2])); } catch { continue; }
            if (!row || seen.has(row.execution_id)) continue;
            if (seen.size >= 256) throw new Error("FIXED_TASK_USAGE_RECORD_LIMIT");
            seen.add(row.execution_id); onRecord(row);
          }
        }
      } catch (error) { socket.destroy(error); }
    });
    socket.on("error", error => { if (!ready) reject(error); });
    socket.once("close", () => { cleanup(); if (!ready) reject(new Error("FIXED_TASK_USAGE_CLOSED")); });
  });
}
module.exports = { frame, sanitize, subscribe };
