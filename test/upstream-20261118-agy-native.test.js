"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { DatabaseSync } = require("node:sqlite");
const native = require("../src/lib/antigravity-native");
const rollout = require("../src/lib/rollout");
const sessions = require("../src/lib/sessions");
const sources = require("../src/lib/session-sources");
const { readSqliteJsonRows } = require("../src/lib/sqlite-reader");
function varint(value) { const bytes = []; let n = BigInt(value); do { let b = Number(n & 127n); n >>= 7n; if (n) b |= 128; bytes.push(b); } while (n); return Buffer.from(bytes); }
function field(tag, value) { const data = typeof value === "string" ? Buffer.from(value) : value; return typeof data === "number" ? Buffer.concat([varint(tag * 8), varint(data)]) : Buffer.concat([varint(tag * 8 + 2), varint(data.length), data]); }
const proto = (...fields) => Buffer.concat(fields);
function generation(base, tiered, legacy = 0) {
  return field(1, proto(field(19, base), ...(tiered === undefined ? [] : [field(21, tiered)]), field(4, proto(field(1, 1), field(2, 4), field(3, 8), field(5, 2), field(9, 5), field(10, 3))), field(20, proto(field(1, "last_step_index"), field(2, String(legacy))))));
}
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "aitool-agy-native-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const root = path.join(home, ".gemini/antigravity-cli"), file = path.join(root, "brain/session/.system_generated/logs/transcript_full.jsonl"), dbPath = path.join(root, "conversations/session.db");
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath); t.after(() => { if (db.isOpen) db.close(); });
  db.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY,data BLOB); CREATE TABLE steps(idx INTEGER PRIMARY KEY,step_type INTEGER,metadata BLOB)");
  const insert = (step, index, bytes) => { db.prepare("INSERT INTO gen_metadata VALUES (?,?)").run(index, bytes); db.prepare("INSERT INTO steps VALUES (?,15,?)").run(step, field(20, index === 0 ? Buffer.alloc(0) : field(3, index))); };
  const lines = [
    { type: "USER_INPUT", step_index: 0, created_at: "2026-11-18T10:00:00Z", content: "Model Selection changed to Orchestrator (Carbon)" },
    { type: "PLANNER_RESPONSE", step_index: 1, created_at: "2026-11-18T10:01:00Z", content: "First answer", status: "DONE" },
    { type: "USER_INPUT", step_index: 2, created_at: "2026-11-18T10:02:00Z", content: "Next question" },
    { type: "PLANNER_RESPONSE", step_index: 3, created_at: "2026-11-18T10:03:00Z", content: "Next answer", status: "DONE" },
  ];
  fs.writeFileSync(file, lines.map(JSON.stringify).join("\n") + "\n");
  return { home, file, dbPath, db, insert, lines };
}
for (const [base, tiered, expected] of [
  ["gemini-pro-orchestrator", "Orchestrator (Carbon)", "gemini-4-carbon"],
  ["gemini-pro-orchestrator-argon", "Orchestrator (Argon)", "gemini-4-argon"],
  ["gemini-flash-worker-agy", "Gemini Flash", "gemini-4-hydrogen"],
  ["gemini-pro-orchestrator", "gemini-4-argon-high", "gemini-4-argon-high"],
  ["gemini-flash-worker-agy", "Gemini 4 Hydrogen (Orchestrator)", "Gemini 4 Hydrogen (Orchestrator)"],
  ["future-worker", "FutureNative-ID", "FutureNative-ID"],
  ["g1-pro", undefined, "g1-pro"],
  ["g1-pro", "gemini-4-carbon-high", "gemini-4-carbon-high"],
  ["gemini-pro-orchestrator", 3, "gemini-4-carbon"],
]) test(`native per-generation model evidence: ${base}/${tiered}`, () => {
  assert.equal(native.extractAntigravityGenInfo(generation(base, tiered)).model, expected);
});
test("actual step references include omitted zero and override legacy guesses without duplicate generations", t => {
  const f = fixture(t); f.insert(1, 0, generation("gemini-pro-orchestrator", undefined, 8)); f.insert(3, 7, generation("gemini-flash-worker-agy", undefined, 0));
  const models = native.readGenerationsSync(f.dbPath, readSqliteJsonRows);
  assert.equal(models.get(1).model, "gemini-4-carbon"); assert.equal(models.get(3).model, "gemini-4-hydrogen");
  assert.equal(models.has(9), false); assert.equal(models.size, 2);
  assert.equal(models.get(1).generationIndex, 0);
});
test("legacy metadata remains readable without native steps", t => {
  const f = fixture(t); f.db.exec("DROP TABLE steps"); f.db.prepare("INSERT INTO gen_metadata VALUES(0,?)").run(generation("gemini-3.8-flash", undefined));
  assert.equal(native.readGenerationsSync(f.dbPath, readSqliteJsonRows).get(1).model, "gemini-3.8-flash");
});
test("ledger and transcript use the same native model and mutually exclusive token semantics", async t => {
  const f = fixture(t); f.insert(1, 0, generation("gemini-pro-orchestrator", "gemini-4-carbon-high")); f.insert(3, 7, generation("gemini-flash-worker-agy", "Gemini Flash", 2));
  const cursors = { files: {}, hourly: { buckets: {} } }, queuePath = path.join(f.home, "queue.jsonl");
  await rollout.parseAntigravityIncremental({ sessionFiles: [f.file], cursors, queuePath });
  const buckets = Object.values(cursors.hourly.buckets).filter(row => row.totals.total_tokens > 0);
  assert.deepEqual(Object.keys(cursors.hourly.buckets).map(key => key.split("|")[1]).sort(), ["gemini-4-carbon-high", "gemini-4-hydrogen"]);
  assert.equal(buckets.reduce((sum, row) => sum + row.totals.total_tokens, 0), 30);
  const bytes = fs.readFileSync(queuePath);
  await rollout.parseAntigravityIncremental({ sessionFiles: [f.file], cursors, queuePath });
  assert.deepEqual(fs.readFileSync(queuePath), bytes);
  const transcript = await sessions.readSession({ app: "agy", sourcePath: f.file, home: f.home });
  assert.deepEqual(transcript.messages.filter(row => row.role === "assistant").map(row => row.model), ["gemini-4-carbon-high", "gemini-4-hydrogen"]);
  assert.equal(transcript.usage.totalTokens, 30);
  assert.equal(transcript.usage.outputTokens, 16); assert.equal(transcript.usage.reasoningTokens, 6);
  assert.ok(transcript.messages.find(row => row.model === "gemini-4-carbon-high").requestModel.includes("Orchestrator"));
});
test("WAL-only changes invalidate transcript cache while SHM reader marks do not", async t => {
  const f = fixture(t); f.db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;"); f.insert(1, 0, generation("gemini-pro-orchestrator", undefined));
  const first = await sessions.readSession({ app: "agy", sourcePath: f.file, home: f.home });
  f.db.prepare("UPDATE gen_metadata SET data=? WHERE idx=0").run(generation("gemini-flash-worker-agy", undefined));
  const second = await sessions.readSession({ app: "agy", sourcePath: f.file, home: f.home });
  assert.notEqual(second.revision, first.revision);
  assert.equal(second.messages.find(row => row.role === "assistant").model, "gemini-4-hydrogen");
  const third = await sessions.readSession({ app: "agy", sourcePath: f.file, home: f.home });
  assert.equal(third.revision, second.revision);
  assert.ok((await sources.dependencies("agy", f.file, async value => value)).some(value => value.endsWith("-shm")));
});
test("root-clamped native companions cannot disclose an outside database or WAL", async t => {
  const f = fixture(t); f.db.close();
  const outside = path.join(f.home, "outside.db"); const out = new DatabaseSync(outside); out.exec("CREATE TABLE gen_metadata(idx INTEGER,data BLOB)"); out.close();
  fs.unlinkSync(f.dbPath); fs.symlinkSync(outside, f.dbPath);
  await assert.rejects(sessions.readSession({ app: "agy", sourcePath: f.file, home: f.home }), /outside|allowed|root/i);
});
test("unreadable native database never returns a fabricated successful parse", async t => {
  const f = fixture(t); f.insert(1, 0, generation("gemini-pro-orchestrator", undefined));
  fs.writeFileSync(f.dbPath, "not sqlite");
  await assert.rejects(sessions.readSession({ app: "agy", sourcePath: f.file, home: f.home }));
});
