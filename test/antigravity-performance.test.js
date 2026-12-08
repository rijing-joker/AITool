"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict");
const performance = require("../src/lib/antigravity-performance");
const T0 = 1700000000000;
function varint(value) { let number = BigInt(value), bytes = []; do { let byte = Number(number & 127n); number >>= 7n; if (number) byte |= 128; bytes.push(byte); } while (number); return Buffer.from(bytes); }
function proto(values) { return Buffer.concat(values.map(([key, value]) => Buffer.isBuffer(value) ? Buffer.concat([varint(key * 8 + 2), varint(value.length), value]) : Buffer.concat([varint(key * 8), varint(value)]))); }
function time(ms) { const seconds = Math.floor(ms / 1000), nanos = Math.round((ms - seconds * 1000) * 1e6); return proto([[1, seconds], [2, nanos]]); }
function generation(index = 0, model = "gemini-4-carbon-high") {
  return { kind: "generation", idx: index, hex: `X'${proto([[1, proto([[21, Buffer.from(model)], [4, proto([[2, 50], [3, 500], [9, 400], [10, 100]])]])]]).toString("hex")}'` };
}
function step(index, { start = T0, first = T0 + 100, end = T0 + 2000, response = "native-response", generationIndex = 0 } = {}) {
  const fields = [[20, proto(generationIndex ? [[3, generationIndex]] : [])]];
  if (start !== null) fields.push([1, time(start)]); if (first !== null) fields.push([6, time(first)]); if (end !== null) fields.push([7, time(end)]);
  if (response !== null) fields.push([9, proto([[11, Buffer.from(response)]])]);
  return { kind: "step", idx: index, step_type: 15, hex: `X'${proto(fields).toString("hex")}'` };
}
test("native response snapshots retain the first timing and final usage without double counting", () => {
  const calls = performance.callsFromRows([step(1, { start: T0 + 1100, first: T0 + 1200, end: T0 + 2400 }), generation(), step(0)], { completedSteps: new Set([0, 1]) });
  assert.equal(calls.length, 1); assert.equal(calls[0].durationMs, 2400); assert.equal(calls[0].firstResponseMs, 100);
  assert.equal(calls[0].usage.output_tokens, 500); assert.equal(calls[0].usage.reasoning_tokens, 100);
  const result = performance.performanceFromCalls(calls);
  assert.equal(result.performance.estimated_request_count, 1); assert.equal(result.performance.estimated_output_tokens, 500);
  assert.equal(result.byModel.get("gemini-4-carbon-high").first_response_ms, 100);
});
test("missing, inverted, failed and unconfirmed native timing cannot manufacture speed samples", () => {
  for (const [change, options] of [
    [{ first: null }, { completedSteps: new Set([0]) }], [{ start: null }, { completedSteps: new Set([0]) }],
    [{ end: null }, { completedSteps: new Set([0]) }], [{ end: T0 - 1 }, { completedSteps: new Set([0]) }],
    [{ first: T0 + 3000 }, { completedSteps: new Set([0]) }], [{}, { completedSteps: new Set([0]), failedSteps: new Set([0]) }], [{}, {}],
  ]) {
    const result = performance.performanceFromCalls(performance.callsFromRows([generation(), step(0, change)], options));
    assert.equal(result.performance.estimated_request_count, 0);
  }
});
test("distinct responses remain distinct and a model conflict is not attributed to either model", () => {
  const calls = performance.callsFromRows([generation(), generation(1, "gemini-4-hydrogen"), step(0), step(1, { response: "other", generationIndex: 1 })], { completedSteps: new Set([0, 1]) });
  assert.equal(calls.length, 2); assert.equal(performance.performanceFromCalls(calls).performance.estimated_request_count, 2);
  const conflict = performance.callsFromRows([generation(), generation(1, "gemini-4-hydrogen"), step(0), step(1, { generationIndex: 1 })], { completedSteps: new Set([0, 1]) });
  assert.equal(conflict[0].modelConflict, true); assert.equal(performance.performanceFromCalls(conflict).performance.estimated_request_count, 0);
});
test("native reader joins steps and generation metadata in one bounded read query", async () => {
  const sql = [];
  const calls = await performance.readCalls("/fixture/native.db", async (file, query, options) => {
    assert.equal(file, "/fixture/native.db"); assert.equal(options.readOnly, true); assert.equal(options.throwOnReadFailure, true); assert.ok(options.maxBuffer <= 64 * 1024 * 1024);
    sql.push(query);
    if (query.includes("sqlite_master")) return [{ name: "steps" }, { name: "gen_metadata" }];
    if (query.startsWith("PRAGMA")) return ["idx", "step_type", "metadata", "status"].map(name => ({ name }));
    if (query.includes("metadata_bytes")) return [{ row_count: 2, metadata_bytes: 500 }];
    return [generation(), step(0)];
  }, { completedSteps: new Set([0]) });
  assert.equal(sql.length, 4); assert.match(sql[3], /UNION ALL/); assert.match(sql[3], /LIMIT 100001/); assert.equal(calls[0].eligible, true);
});
test("native read rejects excessive row/blob budgets before materializing the metadata", async () => {
  for (const budget of [{ row_count: 100001, metadata_bytes: 1 }, { row_count: 1, metadata_bytes: 24 * 1024 * 1024 + 1 }]) {
    let reads = 0;
    await assert.rejects(performance.readCalls('/fixture/native.db', async (file, query) => {
      reads++; if (query.includes('sqlite_master')) return [{ name: 'steps' }, { name: 'gen_metadata' }];
      if (query.startsWith('PRAGMA')) return ['idx', 'step_type', 'metadata'].map(name => ({ name }));
      assert.match(query, /metadata_bytes/); return [budget];
    }), /read limit exceeded/);
    assert.equal(reads, 3);
  }
});
