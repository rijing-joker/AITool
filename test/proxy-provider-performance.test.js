"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), performance = require("../src/lib/proxy/provider-performance");
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const row = values => ({ timestamp: "2026-11-18T10:00:00Z", provider: "fixture-provider", source_hash: "a".repeat(64), auth_index: "native-fixture-default", model: "fixture-model", latencyMs: 2100, ttftMs: 100, tokens: { outputTokens: 200 }, ...values });
test("ranked speed is the median of eligible per-call decode speeds and excludes short, failed and canceled replies", () => {
  const result = performance.aggregate([row(), row({ latencyMs: 550, ttftMs: 50, tokens: { outputTokens: 100 } }),
    row({ latencyMs: 2200, ttftMs: 200, tokens: { outputTokens: 400 } }), row({ tokens: { outputTokens: 99 } }),
    row({ failed: true, tokens: { outputTokens: 10000 } }), row({ failed: true, canceled: true })]);
  assert.equal(result.attempts, 6); const [group] = result.groups;
  assert.equal(group.median_decode_tps, 200); assert.equal(group.speed_samples, 3); assert.equal(group.ttft_samples, 4); assert.equal(group.median_ttft_ms, 100);
  assert.equal(group.successes, 4); assert.equal(group.failures, 1); assert.equal(group.canceled, 1); assert.equal(group.rank, 1);
});
test("native source hashes isolate suppliers while unknown sources never acquire a supplier rank", () => {
  const result = performance.aggregate([row({ source_label: 'ignored raw property' }), row({ source_hash: 'b'.repeat(64), tokens: { outputTokens: 500 } }),
    row({ source_hash: '', auth_index: '', tokens: { outputTokens: 100000 } }), row({ source_hash: '', auth_index: 'native-runtime-index' })]);
  assert.equal(result.groups.length, 4); assert.equal(new Set(result.groups.map(group => group.id)).size, 4);
  const unknown = result.groups.find(group => group.attribution === 'unknown'); assert.equal(unknown.rank, null);
  assert.equal(result.groups.find(group => group.attribution === 'runtime-index').rank, null);
  assert.equal(result.groups.filter(group => group.rank !== null).length, 2);
});
test("response model differences remain observations attached to the response model and native remarks", () => {
  const [group] = performance.aggregate([row({ model: 'requested-alias', response_model: 'observed-model', source_display: 'Native provider · reviewed note' })]).groups;
  assert.equal(group.model, 'observed-model'); assert.equal(group.response_model_differences, 1); assert.equal(group.source_label, 'Native provider · reviewed note');
});
test("missing, inverted and implausible timing cannot manufacture a fastest result", () => {
  for (const values of [{ ttftMs: null }, { ttftMs: 0 }, { latencyMs: 90 }, { latencyMs: 100 }, { latencyMs: 3600001 }, { latencyMs: -1 }, { ttftMs: NaN }, { tokens: { outputTokens: 0 } }, { tokens: { outputTokens: 100.5 } }, { tokens: { outputTokens: Number.MAX_SAFE_INTEGER + 1 } }]) {
    const [group] = performance.aggregate([row(values)]).groups; assert.equal(group.median_decode_tps, null); assert.equal(group.rank, null);
  }
});
test("an actual positive short decode window remains eligible when its output reaches the 100-token contract", () => {
  const [group] = performance.aggregate([row({ latencyMs: 120, tokens: { outputTokens: 100 } })]).groups;
  assert.equal(group.speed_samples, 1); assert.equal(group.median_decode_tps, 5000);
});
test("bounded aggregation reports a partial range and excludes bodies, raw credentials and native indices", () => {
  const input = [row({ api_key: 'PRIVATE_CLIENT_KEY', source: 'PRIVATE_NATIVE_KEY', request_body: 'PRIVATE_PROMPT', response_body: 'PRIVATE_RESPONSE', auth_index: 'PRIVATE_INDEX' }), row({ timestamp: '2026-11-19T10:00:00Z' })];
  const result = performance.aggregate(input, { maxRows: 1 }); assert.equal(result.limited, true); assert.equal(result.attempts, 1); assert.equal(result.observed_until, '2026-11-18T10:00:00.000Z');
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_/); assert.equal(performance.aggregate([]).observed_from, null);
});

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-provider-performance-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'records-2026-11-18.jsonl');
  return { directory, file, write: rows => fs.writeFile(file, rows.map(JSON.stringify).join('\n') + '\n') };
}
test("bounded snapshots retain the latest records, share warm results and strip arbitrary body fields before caching", async t => {
  const f = await fixture(t); await f.write(Array.from({ length: 10 }, (_, i) => row({ id: String(i), timestamp: `2026-11-18T10:00:${String(i).padStart(2,'0')}Z`, request_body: 'PRIVATE_BODY', response_body: 'PRIVATE_RESPONSE' })));
  const reader = performance.createSnapshotReader({ maxRows: 3 }), first = await reader.read(f.directory), second = await reader.read(f.directory);
  assert.equal(first, second); assert.deepEqual(first.rows.map(row => row.id), ['9','8','7']); assert.equal(first.limited, true); assert.ok(first.reasons.includes('record-limit'));
  assert.doesNotMatch(JSON.stringify(first), /PRIVATE_/);
  await fs.appendFile(f.file, JSON.stringify(row({ id: '10', timestamp: '2026-11-18T10:00:10Z' })) + '\n');
  const appended = await reader.read(f.directory); assert.notEqual(appended, first); assert.equal(appended.rows[0].id, '10'); assert.equal(appended.rows.length, 3);
});
test("byte/file limits disclose the retained scope instead of presenting older absent records as full history", async t => {
  const f = await fixture(t); await f.write([row({ id: 'newest' })]);
  await fs.writeFile(path.join(f.directory, 'records-2026-11-17.jsonl'), JSON.stringify(row({ id: 'older' })) + '\n');
  const oneFile = await performance.createSnapshotReader({ maxFiles: 1 }).read(f.directory); assert.deepEqual(oneFile.rows.map(row => row.id), ['newest']); assert.equal(oneFile.covered_since, '2026-11-18T00:00:00Z'); assert.ok(oneFile.reasons.includes('file-limit'));
  const large = Array.from({ length: 4 }, (_, i) => row({ id: `tail-${i}` })); await f.write(large);
  const bytes = Buffer.byteLength(JSON.stringify(large[0]) + '\n') * 2;
  const tail = await performance.createSnapshotReader({ maxBytes: bytes }).read(f.directory); assert.ok(tail.reasons.includes('byte-limit')); assert.ok(tail.rows.some(row => row.id === 'tail-3')); assert.ok(tail.rows.length <= 2);
});
test("partial tails and malformed/oversized records are disclosed and can be retried without acknowledging them", async t => {
  const f = await fixture(t); await f.write([row({ id: 'valid' })]); await fs.appendFile(f.file, '{"id":');
  const reader = performance.createSnapshotReader(), incomplete = await reader.read(f.directory); assert.ok(incomplete.reasons.includes('pending-tail')); assert.deepEqual(incomplete.rows.map(row => row.id), ['valid']);
  await f.write([row({ id: 'repaired' })]); const repaired = await reader.read(f.directory); assert.equal(repaired.limited, false); assert.equal(repaired.rows[0].id, 'repaired');
  const oversized = await performance.createSnapshotReader({ maxRecordBytes: 16 }).read(f.directory); assert.equal(oversized.rows.length, 0); assert.ok(oversized.reasons.includes('invalid-record'));
});
test("long model identities remain distinct and unknown models cannot acquire a model-specific rank", () => {
  const prefix = 'native-model-'.repeat(80), result = performance.aggregate([row({ model: prefix+'a' }), row({ model: prefix+'b' }), row({ model: '', response_model: '' })]);
  assert.equal(result.groups.length, 3); assert.equal(result.groups.find(group => group.model === 'unknown').rank, null); assert.ok(result.groups.some(group => group.model === prefix+'a'));
});
test("valid JSON without a physical newline stays pending until the writer commits it", async t => {
  const f = await fixture(t); await f.write([row({ id: 'committed' })]);
  await fs.appendFile(f.file, JSON.stringify(row({ id: 'pending' })));
  const reader = performance.createSnapshotReader(), pending = await reader.read(f.directory);
  assert.deepEqual(pending.rows.map(row => row.id), ['committed']); assert.ok(pending.reasons.includes('pending-tail'));
  await fs.appendFile(f.file, '\n'); const committed = await reader.read(f.directory);
  assert.equal(committed.rows.length, 2); assert.equal(committed.limited, false);
});
test("reused native keys keep different runtime sources separate and hash-only legacy observations unranked", () => {
  const result = performance.aggregate([
    row({ provider: "codex", auth_index: "native-relay-A", source_display: "Native relay A", latencyMs: 1100 }),
    row({ provider: "codex", auth_index: "native-relay-B", source_display: "Native relay B", latencyMs: 2100 }),
    row({ provider: "codex", auth_index: "", source_display: "Legacy credential", latencyMs: 140 }),
  ]);
  assert.equal(result.groups.length, 3); assert.equal(new Set(result.groups.map(group => group.id)).size, 3);
  const [a, b, legacy] = result.groups; assert.equal(a.source_label, "Native relay A"); assert.equal(a.median_decode_tps, 200); assert.equal(a.attempts, 1); assert.equal(a.rank, 1);
  assert.equal(b.source_label, "Native relay B"); assert.equal(b.median_decode_tps, 100); assert.equal(b.attempts, 1); assert.equal(b.rank, 2);
  assert.equal(legacy.attribution, "hash-only"); assert.equal(legacy.median_decode_tps, 5000); assert.equal(legacy.rank, null);
  assert.doesNotMatch(JSON.stringify(result), /native-relay-[AB]/);
});
