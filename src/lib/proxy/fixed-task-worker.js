"use strict";
const crypto = require("node:crypto"), protocol = require("./fixed-task-protocol"), runtime = require("./fixed-task-runtime"), { samples } = require("./provider-performance");
let controller = null, busy = false, disconnected = false;
function post(value) {
  if (!process.connected || disconnected) return Promise.resolve();
  return new Promise((resolve, reject) => process.send(value, error => error ? reject(error) : resolve()));
}
function cancel() { controller?.abort(Object.assign(new Error("FIXED_TASK_CANCELED"), { code: "FIXED_TASK_CANCELED" })); }
async function run(spec) {
  if (busy) return; busy = true; controller = new AbortController();
  if (!Number.isInteger(spec.repeats) || spec.repeats < 1 || spec.repeats > 3 || !Number.isInteger(spec.timeoutMs) || spec.timeoutMs < 1000 || spec.timeoutMs > 60000) throw new Error("FIXED_TASK_INVALID_OPTIONS");
  let sent = Promise.resolve(), completed = 0;
  // One conversation id for the whole job; a Command Code target carries it on every call.
  const sessionId = crypto.randomUUID();
  try {
    for (let repeat = 0; repeat < spec.repeats; repeat++) for (const task of protocol.TASKS) {
      if (controller.signal.aborted) break;
      const taskId = `${repeat + 1}:${task.id}`; let toolMatched = null, finalMatched = false, status = "mismatch", reason = null;
      const call = async (history, turn) => {
        const callId = crypto.randomUUID(), signal = AbortSignal.any([controller.signal, AbortSignal.timeout(spec.timeoutMs)]), startedAt = new Date().toISOString();
        await post({ event: "call-start", callId, taskId, task: task.id, repeat: repeat + 1, turn, startedAt });
        let result, failure;
        try { result = await runtime.runCall({ document: spec.document, target: spec.target, binary: spec.binary, body: protocol.request(task, spec.target.model, history), signal, sessionId,
          onUsage: record => { sent = sent.then(() => post({ event: "usage", callId, record })); } }); }
        catch (error) { failure = error; }
        await sent;
        const records = result?.nativeRecords || failure?.nativeRecords || [], native = records.length === 1 ? records[0] : null, performance = native ? samples(native) : { first: null, speed: null };
        const fact = { callId, taskId, task: task.id, repeat: repeat + 1, turn, startedAt, finishedAt: new Date().toISOString(),
          requestedModel: spec.target.model, responseModel: native?.response_model || result?.reply.model || null,
          nativeExecutions: records.map(record => ({ executionId: record.execution_id, requestId: record.request_id, sourceHash: record.source_hash || null, provider: record.provider || null, failed: record.failed, canceled: record.canceled, failureStatus: record.failure_status })),
          attribution: result?.identityVerified || failure?.identityVerified ? "verified" : records.length ? "mismatch" : "unknown",
          outputTokens: native?.usage_known ? native.tokens.outputTokens : null, ttftMs: native ? performance.first : result?.ttftMs ?? null,
          latencyMs: native?.latencyMs > 0 ? native.latencyMs : result?.latencyMs ?? null, decodeTps: performance.speed,
          timingSource: native ? "core" : result ? "client" : "unknown", usageKnown: native?.usage_known === true,
          failed: Boolean(failure), canceled: controller.signal.aborted,
          error: failure ? controller.signal.aborted ? "canceled" : failure.name === "TimeoutError" ? "timeout" : /^FIXED_TASK_[A-Z_]+$/.test(failure.message) ? failure.message : "FIXED_TASK_CALL_FAILED" : null,
          httpStatus: Number.isInteger(failure?.status) ? failure.status : null, finishReason: result?.reply.finish || null };
        completed++; await post({ event: "call-done", fact, completed });
        if (failure) throw failure;
        return result.reply;
      };
      try {
        let reply = await call([], 1);
        if (task.tool) {
          const checked = protocol.evaluateTool(task, reply.calls); toolMatched = checked.matched && reply.finish === "tool_calls";
          if (toolMatched) reply = await call(checked.history, 2); else reason = checked.reason || "tool-finish";
        }
        finalMatched = (!task.tool || toolMatched) && reply.finish === "stop" && protocol.answerMatches(task, reply.content);
        status = finalMatched ? "passed" : "mismatch"; reason ||= finalMatched ? null : reply.finish === "length" ? "output-limit" : "answer-mismatch";
      } catch (error) { status = controller.signal.aborted ? "canceled" : "failed"; reason = controller.signal.aborted ? "canceled" : error.name === "TimeoutError" ? "timeout" : "call-failed"; }
      await post({ event: "task-done", result: { taskId, task: task.id, repeat: repeat + 1, status, toolMatched, answerMatched: finalMatched, reason } });
    }
    await sent; await post({ event: "done", canceled: controller.signal.aborted, completed });
  } finally { await runtime.stopAll(); }
}
process.on("message", message => {
  if (message?.event === "cancel") cancel();
  else if (message?.event === "start" && !busy) run(message.spec).catch(async () => { await post({ event: "fatal", error: "FIXED_TASK_WORKER_FAILED" }).catch(() => {}); }).finally(() => { if (process.connected) process.disconnect(); });
});
process.once("disconnect", () => { disconnected = true; cancel(); setTimeout(() => { void runtime.stopAll().finally(() => process.exit(0)); }, 3000).unref(); });
process.once("SIGTERM", cancel); process.once("SIGINT", cancel);
