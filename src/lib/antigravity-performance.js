"use strict";
// Native CortexStepMetadata timing, verified in Magpie 1549ccf7436f:
// timestamp fields 1/6/7 and usage field 9.11 (vendor response identity).
// This consumes the same generation/model/usage decoder as the ledger reader.
const native = require("./antigravity-native");
const { normalizePerformance, mergePerformance } = require("./session-performance");
const MAX_DURATION = 60 * 60 * 1000;

function timestamp(value) {
  if (!Buffer.isBuffer(value)) return null;
  try {
    const fields = native.findAntigravityProtoFields(value), seconds = fields.find(field => field.num === 1)?.val, nanos = fields.find(field => field.num === 2)?.val ?? 0;
    if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 2 ** 40 || !Number.isSafeInteger(nanos) || nanos < 0 || nanos >= 1e9) return null;
    return seconds * 1000 + nanos / 1e6;
  } catch { return null; }
}
function metadata(row) {
  if (!Number.isSafeInteger(row.idx) || row.idx < 0 || typeof row.hex !== "string" || !/^X'[a-f0-9]*'$/i.test(row.hex)) return null;
  try {
    const fields = native.findAntigravityProtoFields(Buffer.from(row.hex.slice(2, -1), "hex")), get = number => fields.find(field => field.num === number)?.val;
    const usage = get(9), response = Buffer.isBuffer(usage) ? native.protoString(native.findAntigravityProtoFields(usage).find(field => field.num === 11)?.val) : null;
    return { startedAt: timestamp(get(1)), firstAt: timestamp(get(6)), endedAt: timestamp(get(7)), responseId: response && response.length <= 512 && !/[\x00-\x1f\x7f]/.test(response) ? response : null };
  } catch { return null; }
}
function callsFromRows(rows, { completedSteps = null, failedSteps = new Set() } = {}) {
  if (!Array.isArray(rows) || rows.length > 100_000) throw new Error("Antigravity performance row limit exceeded");
  const generations = native.generationsFromRows(rows), calls = new Map();
  for (const row of rows.filter(row => row.kind === "step" && row.step_type === 15).sort((a, b) => a.idx - b.idx)) {
    const time = metadata(row); if (!time) continue;
    const info = generations.get(row.idx), key = time.responseId ? `response:${time.responseId}` : `step:${row.idx}`;
    const previous = calls.get(key);
    calls.set(key, {
      key, step: row.idx, model: info?.model || null, usage: native.nativeUsage(info),
      startedAt: previous ? previous.startedAt === null || time.startedAt === null ? null : Math.min(previous.startedAt, time.startedAt) : time.startedAt,
      firstAt: previous ? previous.firstAt === null || time.firstAt === null ? null : Math.min(previous.firstAt, time.firstAt) : time.firstAt,
      endedAt: time.endedAt,
      completed: Boolean(completedSteps?.has(row.idx)),
      failed: Boolean(previous?.failed || failedSteps.has(row.idx)),
      modelConflict: Boolean(previous?.modelConflict || previous?.model && info?.model && previous.model !== info.model),
    });
  }
  return [...calls.values()].map(call => {
    const durationMs = call.startedAt !== null && call.endedAt !== null ? call.endedAt - call.startedAt : null;
    const valid = durationMs !== null && durationMs > 0 && durationMs <= MAX_DURATION;
    const firstResponseMs = valid && call.firstAt !== null && call.firstAt >= call.startedAt && call.firstAt <= call.endedAt ? call.firstAt - call.startedAt : null;
    return { ...call, durationMs: valid ? durationMs : null, firstResponseMs, eligible: valid && call.completed && !call.failed && !call.modelConflict };
  });
}
function performanceFromCalls(calls) {
  let performance = normalizePerformance(); const byModel = new Map();
  for (const call of calls) {
    if (!call.eligible) continue;
    const output = call.usage?.output_tokens ?? 0, delta = {};
    if (call.firstResponseMs !== null) { delta.first_response_total_ms = call.firstResponseMs; delta.first_response_sample_count = 1; }
    // Existing session speed has a conservative 200-token/1-second floor.
    // The proxy's separately ranked speed samples retain their own contract.
    if (output >= 200 && call.durationMs >= 1000 && call.firstResponseMs !== null) Object.assign(delta, { estimated_output_tokens: output, estimated_duration_ms: call.durationMs, estimated_request_count: 1 });
    performance = mergePerformance(performance, delta);
    if (call.model) byModel.set(call.model, mergePerformance(byModel.get(call.model), delta));
  }
  return { performance, byModel };
}
const SQL = "SELECT 'generation' AS kind, idx, NULL AS step_type, quote(data) AS hex FROM gen_metadata UNION ALL SELECT 'step' AS kind, idx, step_type, quote(metadata) AS hex FROM steps WHERE step_type=15 ORDER BY kind, idx";
async function readNativeData(dbPath, read, options = {}) {
  const limits = { readOnly: true, throwOnReadFailure: true, maxBuffer: 64 * 1024 * 1024, timeout: 15000 };
  const tables = await read(dbPath, "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('steps','gen_metadata')", limits);
  if (!tables.some(row => row.name === "gen_metadata")) return { generations: new Map(), calls: [] };
  const hasSteps = tables.some(row => row.name === "steps");
  // Guard before hex materialization as well as after decoding. The shared
  // SQLite reader's node:sqlite fallback returns rows in memory; a post-read
  // row ceiling alone would not bound that allocation.
  const budgets = await read(dbPath, "SELECT count(*) AS row_count, coalesce(sum(length(data)),0) AS metadata_bytes FROM gen_metadata" + (hasSteps ? " UNION ALL SELECT count(*) AS row_count, coalesce(sum(length(metadata)),0) AS metadata_bytes FROM steps WHERE step_type=15" : ""), limits);
  if (!budgets.length || budgets.some(row => !Number.isSafeInteger(row.row_count) || row.row_count < 0 || !Number.isSafeInteger(row.metadata_bytes) || row.metadata_bytes < 0)
    || budgets.reduce((sum, row) => sum + row.row_count, 0) > 100000 || budgets.reduce((sum, row) => sum + row.metadata_bytes, 0) > 24 * 1024 * 1024) throw new Error("Antigravity native metadata read limit exceeded");
  const rows = await read(dbPath, (hasSteps ? SQL : "SELECT 'generation' AS kind, idx, NULL AS step_type, quote(data) AS hex FROM gen_metadata ORDER BY idx") + " LIMIT 100001", limits);
  return { generations: native.generationsFromRows(rows), calls: hasSteps ? callsFromRows(rows, options) : [] };
}
async function readCalls(dbPath, read, options = {}) { return (await readNativeData(dbPath, read, options)).calls; }
module.exports = { timestamp, callsFromRows, performanceFromCalls, readCalls, readNativeData };
