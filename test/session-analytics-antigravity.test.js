"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const analytics = require("../src/lib/session-analytics"), nativeSessions = require("../src/lib/antigravity-session"), { readSqliteJsonRowsAsync } = require("../src/lib/sqlite-reader");
const T0 = Date.UTC(2026, 10, 18, 10);
const ID = "11111111-1111-1111-1111-111111111111";
function varint(value) { let n = BigInt(value), bytes = []; do { let b = Number(n & 127n); n >>= 7n; if (n) b |= 128; bytes.push(b); } while (n); return Buffer.from(bytes); }
function proto(fields) { return Buffer.concat(fields.map(([tag, value]) => Buffer.isBuffer(value) ? Buffer.concat([varint(tag * 8 + 2), varint(value.length), value]) : Buffer.concat([varint(tag * 8), varint(value)]))); }
const time = ms => proto([[1, Math.floor(ms / 1000)], [2, (ms % 1000) * 1e6]]);
function generation(output = 500, model = "gemini-4-carbon-high", base = "gemini-pro-orchestrator") { return proto([[1, proto([[19, Buffer.from(base)], [21, Buffer.from(model)], [4, proto([[2, 50], [5, 20], [3, output], [9, output - 100], [10, 100]])]])]]); }
function metadata({ start = T0, first = T0 + 100, end = T0 + 2000, response = "native-response", index = 0 } = {}) {
  return proto([[20, proto(index ? [[3, index]] : [])], [9, proto([[11, Buffer.from(response)]])], ...[[1, start], [6, first], [7, end]].filter(([, value]) => value !== null).map(([tag, ms]) => [tag, time(ms)])]);
}
async function fixture(t, variant = "antigravity-cli") {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-agy-performance-"));
  const root = path.join(home, ".gemini", variant), logs = path.join(root, "brain", ID, ".system_generated", "logs"), dbPath = path.join(root, "conversations", `${ID}.db`);
  await fs.mkdir(logs, { recursive: true }); await fs.mkdir(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath); db.exec("PRAGMA journal_mode=WAL; CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY,data BLOB); CREATE TABLE steps(idx INTEGER PRIMARY KEY,step_type INTEGER,metadata BLOB)");
  db.prepare("INSERT INTO gen_metadata VALUES(0,?)").run(generation()); db.prepare("INSERT INTO steps VALUES(1,15,?)").run(metadata());
  const file = path.join(logs, "transcript_full.jsonl"), rows = [
    { type: "USER_INPUT", step_index: 0, created_at: new Date(T0 - 1000).toISOString(), content: "PRIVATE_PROMPT" },
    { type: "PLANNER_RESPONSE", step_index: 1, status: "DONE", created_at: new Date(T0 + 2000).toISOString(), content: "PRIVATE_REPLY" },
  ];
  const write = () => fs.writeFile(file, rows.map(JSON.stringify).join("\n") + "\n"); await write();
  t.after(async () => { if (db.isOpen) db.close(); await fs.rm(home, { force: true, recursive: true }); });
  return { home, root, file, dbPath, db, rows, write, options: { home, env: {} } };
}
test("registered native scanner keeps ledger tokens, per-model timing and private metadata in cold and warm consumers", async t => {
  const f = await fixture(t);
  const first = await analytics.buildSessionAnalytics({ home: f.home, force: true }); assert.equal(first.length, 1);
  const row = first[0]; assert.equal(row.source, "antigravity"); assert.equal(row.total_tokens, 570);
  assert.deepEqual(row.tokens, { input_tokens: 50, cached_input_tokens: 20, cache_creation_input_tokens: 0, output_tokens: 400, reasoning_output_tokens: 100, total_tokens: 570 });
  assert.equal(row.performance.estimated_tokens_per_second, 250); assert.equal(row.performance.first_response_ms, 100); assert.equal(row.active_ms, 3000);
  assert.equal(row.model_usage[0].performance.estimated_request_count, 1); assert.equal(row.model, "gemini-4-carbon-high");
  const sidecar = analytics.resolveSessionSidecarPath(f.home), bytes = await fs.readFile(sidecar, "utf8"); assert.doesNotMatch(bytes, /PRIVATE_PROMPT|PRIVATE_REPLY|native-response/);
  const meta = JSON.parse(await fs.readFile(`${sidecar}.meta.json`, "utf8")); assert.equal(meta.version, 35);
  assert.equal((await fs.stat(sidecar)).mode & 0o777, 0o600);
  const warm = await analytics.buildSessionAnalytics({ home: f.home }); assert.deepEqual(warm[0].performance, row.performance);
  const summary = analytics.summarizeSessions(first); assert.equal(summary.by_model[0].performance.estimated_tokens_per_second, 250);
  const browser = analytics.listSessionsForBrowser(first).sessions[0]; assert.equal(browser.performance_source, "antigravity-native"); assert.equal(browser.resume_command, null);
  assert.equal(row.provenance.provider_attribution, "unknown");
});
test("cross-step response snapshots count timing once while transcript and ledger usage semantics stay unchanged", async t => {
  const f = await fixture(t); f.db.prepare("INSERT INTO steps VALUES(2,15,?)").run(metadata({ start: T0 + 1000, first: T0 + 1200, end: T0 + 3000 }));
  f.rows.push({ ...f.rows[1], step_index: 2, created_at: new Date(T0 + 3000).toISOString() }); f.rows.push({ ...f.rows[1], content: "replacement snapshot" }); await f.write();
  const [row] = await analytics.scanAntigravitySessions([f.file], f.options);
  assert.equal(row.usage_events, 2); assert.equal(row.total_tokens, 1140); assert.equal(row.performance.estimated_request_count, 1); assert.equal(row.performance.estimated_tokens_per_second, 500 / 3);
  const session = await require("../src/lib/sessions").readSession({ app: "agy", sourcePath: f.file, ...f.options }); assert.equal(session.usage.totalTokens, row.total_tokens);
  const cursors = { files: {}, hourly: { buckets: {} } }, queuePath = path.join(f.home, "queue.jsonl");
  await require("../src/lib/rollout").parseAntigravityIncremental({ sessionFiles: [f.file], cursors, queuePath });
  assert.equal(Object.values(cursors.hourly.buckets).reduce((sum, bucket) => sum + bucket.totals.total_tokens, 0), row.total_tokens);
  const queue = await fs.readFile(queuePath); await require("../src/lib/rollout").parseAntigravityIncremental({ sessionFiles: [f.file], cursors, queuePath }); assert.deepEqual(await fs.readFile(queuePath), queue);
});
test("WAL-only timing edits invalidate the sidecar without changing usage or reading default accounts", async t => {
  const f = await fixture(t); const first = await analytics.buildSessionAnalytics({ home: f.home, force: true });
  f.db.prepare("UPDATE steps SET metadata=? WHERE idx=1").run(metadata({ first: T0 + 500, end: T0 + 5000 }));
  const next = await analytics.buildSessionAnalytics({ home: f.home, cacheTtlMs: 0 });
  assert.equal(next[0].performance.estimated_tokens_per_second, 100); assert.equal(next[0].performance.first_response_ms, 500); assert.deepEqual(next[0].tokens, first[0].tokens);
  assert.equal(next[0].session_hash, first[0].session_hash); assert.deepEqual((await analytics.buildSessionAnalytics({ home: f.home }))[0].performance, next[0].performance);
});
test("partial history retains the committed snapshot and forces a retry even when stats later return to the same size", async t => {
  const f = await fixture(t); const first = await analytics.buildSessionAnalytics({ home: f.home, force: true }), sidecar = analytics.resolveSessionSidecarPath(f.home), before = await fs.readFile(sidecar);
  await fs.appendFile(f.file, '{"step_index":');
  const failed = await analytics.buildSessionAnalytics({ home: f.home, cacheTtlMs: 0 }); assert.deepEqual(failed[0].tokens, first[0].tokens); assert.equal(failed.skippedFiles, 1); assert.deepEqual(await fs.readFile(sidecar), before);
  await f.write(); f.db.prepare("UPDATE steps SET metadata=? WHERE idx=1").run(metadata({ first: T0 + 300 }));
  const repaired = await analytics.buildSessionAnalytics({ home: f.home }); assert.equal(repaired[0].performance.first_response_ms, 300);
  await assert.rejects(fs.stat(`${sidecar}.meta.json.antigravity-incomplete`), { code: "ENOENT" });
});
test("failed, canceled, missing and inverted timing produce unknown speed, including an unfinished final snapshot", async t => {
  const f = await fixture(t);
  for (const status of ["FAILED", "CANCELED", "RUNNING"]) {
    f.rows[1].status = status; await f.write(); const [row] = await analytics.scanAntigravitySessions([f.file], f.options); assert.equal(row.performance.estimated_request_count, 0);
  }
  f.rows[1].status = "DONE"; await f.write();
  for (const values of [{ first: null }, { start: null }, { end: null }, { end: T0 - 1 }, { first: T0 + 3000 }]) {
    f.db.prepare("UPDATE steps SET metadata=? WHERE idx=1").run(metadata(values)); const [row] = await analytics.scanAntigravitySessions([f.file], f.options); assert.equal(row.performance.estimated_tokens_per_second, null);
  }
});
test("unregistered paths, escaping DB companions and a mid-query native edit are refused without partial cache writes", async t => {
  const f = await fixture(t), outside = path.join(f.home, "outside.db");
  await assert.rejects(nativeSessions.readSessions([path.join(f.home, "outside.jsonl")], f.options), /registered/);
  const original = path.join(f.root, "saved.db"); await fs.copyFile(f.dbPath, outside); f.db.close(); await fs.rename(f.dbPath, original); await fs.symlink(outside, f.dbPath);
  await assert.rejects(nativeSessions.readSessions([f.file], f.options), /escapes/);
  await fs.rm(f.dbPath); await fs.rename(original, f.dbPath);
  let changed = false;
  await assert.rejects(nativeSessions.readSessions([f.file], { ...f.options, read: async (...args) => { const result = await readSqliteJsonRowsAsync(...args); if (!changed) { changed = true; await fs.appendFile(f.file, "\n"); } return result; } }), /changed/);
});
test("missing native metadata keeps usage unknown and legacy generation schemas preserve usage without manufactured timing", async t => {
  const f = await fixture(t); f.db.exec("DROP TABLE steps");
  // Legacy last_step_index 0 maps the generation to planner step 1.
  const bytes = proto([[1, proto([[19, Buffer.from("g1-pro")], [20, proto([[1, Buffer.from("last_step_index")], [2, Buffer.from("0")]])], [4, proto([[2, 50], [3, 500]])]])]]);
  f.db.prepare("UPDATE gen_metadata SET data=?").run(bytes);
  let [row] = await analytics.scanAntigravitySessions([f.file], f.options); assert.equal(row.total_tokens, 550); assert.equal(row.performance.estimated_request_count, 0);
  f.db.close(); await fs.rm(f.dbPath); [row] = await analytics.scanAntigravitySessions([f.file], f.options); assert.equal(row.total_tokens, 0); assert.equal(row.usage_is_incomplete, true); assert.equal(row.performance.first_response_ms, null);
});

test("the same UUID in native/T3 copies is selected once, while Insiders remains a separate identity", async t => {
  const f = await fixture(t); f.db.close();
  const t3 = path.join(f.home, '.t3/userdata/providers/antigravity/profile/antigravity-acp');
  await fs.cp(f.root, t3, { recursive: true });
  const file = path.join(t3, 'brain', ID, '.system_generated/logs/transcript_full.jsonl');
  await fs.appendFile(file, JSON.stringify({ ...f.rows[1], content: 'new longer physical copy' }) + '\n');
  const insiders = path.join(f.home, '.gemini/antigravity-insiders'); await fs.cp(f.root, insiders, { recursive: true });
  const rows = await analytics.buildSessionAnalytics({ home: f.home, force: true });
  assert.equal(rows.length, 2); assert.equal(new Set(rows.map(row => row.session_hash)).size, 2);
  assert.equal(rows.reduce((sum, row) => sum + row.total_tokens, 0), 1140);
  assert.equal(analytics.listSessionsForBrowser(rows).sessions.length, 2);
  // No query-side WAL/SHM may appear beside an exited native writer's DB.
  for (const root of [f.root, t3, insiders]) for (const suffix of ['-wal', '-shm']) await assert.rejects(fs.stat(path.join(root, 'conversations', ID + '.db' + suffix)), { code: 'ENOENT' });
});

test("summary metadata updates invalidate its companion revision, while an unknown schema grants no title", async t => {
  const f = await fixture(t), db = new DatabaseSync(path.join(f.root, 'conversation_summaries.db')); t.after(() => db.close());
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE conversation_summaries(conversation_id TEXT,title TEXT,workspace_uris TEXT)');
  db.prepare('INSERT INTO conversation_summaries VALUES(?,?,?)').run(ID, 'native title', '["file:///tmp/native-workspace"]');
  const first = await analytics.buildSessionAnalytics({ home: f.home, force: true }); assert.equal(first[0].title, 'native title'); assert.equal(first[0].project_ref, '/tmp/native-workspace');
  db.prepare('UPDATE conversation_summaries SET title=?').run('renamed title');
  const next = await analytics.buildSessionAnalytics({ home: f.home, cacheTtlMs: 0 }); assert.equal(next[0].title, 'renamed title'); assert.deepEqual(next[0].performance, first[0].performance);
  db.exec('DROP TABLE conversation_summaries; CREATE TABLE conversation_summaries(id TEXT,body TEXT)');
  const [unknown] = await analytics.scanAntigravitySessions([f.file], f.options); assert.equal(unknown.title, null); assert.equal(unknown.project_ref, null);
});

test("query failures remove private read snapshots and never query an original native path", async t => {
  const f = await fixture(t); let temp;
  await assert.rejects(nativeSessions.readSessions([f.file], { ...f.options, read: async target => {
    assert.notEqual(target, f.dbPath); temp = path.dirname(target);
    assert.equal((await fs.stat(temp)).mode & 0o777, 0o700); assert.equal((await fs.stat(target)).mode & 0o777, 0o600);
    throw new Error('fixture bounded read failed');
  } }), /fixture bounded read failed/);
  await assert.rejects(fs.stat(temp), { code: 'ENOENT' });
});

test("date-scoped native samples use the same completed-call buckets as their usage and keep selected model unknown", async t => {
  const f = await fixture(t), nextDay = T0 + 24 * 60 * 60 * 1000;
  f.db.prepare('INSERT INTO steps VALUES(2,15,?)').run(metadata({ start: nextDay, first: nextDay + 500, end: nextDay + 5000, response: 'next-day-response' }));
  f.rows.push({ ...f.rows[1], step_index: 2, created_at: new Date(nextDay + 5000).toISOString() }); await f.write();
  const rows = await analytics.scanAntigravitySessions([f.file], f.options);
  const scoped = analytics.listSessionsForBrowser(rows, { from: '2026-11-19', to: '2026-11-19', timeZone: 'UTC' }).sessions[0];
  assert.equal(scoped.total_tokens, 570); assert.equal(scoped.performance.estimated_request_count, 1); assert.equal(scoped.performance.estimated_tokens_per_second, 100); assert.equal(scoped.performance.first_response_ms, 500);
  assert.deepEqual(scoped.model_usage[0].performance, scoped.performance); assert.deepEqual(scoped.model_usage[0].selected_models, []); assert.equal(scoped.model_usage[0].model_attribution, 'effective');
});

test("internal MODEL_* enums never become model buckets: usage and timing follow the native base model, else the selected model", async t => {
  const f = await fixture(t), at = ms => new Date(ms).toISOString();
  const selection = (step, change) => ({ type: "USER_INPUT", step_index: step, source: "USER_EXPLICIT", created_at: at(T0 - 1000), content: `<USER_SETTINGS_CHANGE>\nThe user changed setting \`Model Selection\` ${change}. No need to comment.\n</USER_SETTINGS_CHANGE>` });
  const planner = (step, extra = {}) => ({ type: "PLANNER_RESPONSE", step_index: step, status: "DONE", created_at: at(T0 + 2000 * step), ...extra });
  f.db.exec("DELETE FROM gen_metadata; DELETE FROM steps");
  // The tiered field carries the enum while the base field names the model; an orchestrator base keeps its role.
  for (const [idx, base] of ["gpt-6.2-astra", "gemini-pro-orchestrator"].entries()) {
    f.db.prepare("INSERT INTO gen_metadata VALUES(?,?)").run(idx, generation(500, "MODEL_GOOGLE_GEMINI_INTERNAL_BYOM", base));
    f.db.prepare("INSERT INTO steps VALUES(?,15,?)").run(idx + 1, metadata({ start: T0 + idx * 3000, first: T0 + idx * 3000 + 100, end: T0 + idx * 3000 + 2000, response: `response-${idx}`, index: idx }));
  }
  await fs.writeFile(f.file, [selection(0, "from Gemini 4 Neon (High) to "), planner(1), planner(2, { created_at: at(T0 + 5000) })].map(JSON.stringify).join("\n") + "\n");
  let [row] = await analytics.scanAntigravitySessions([f.file], f.options);
  const perModel = row => Object.fromEntries(row.model_usage.map(usage => [usage.model, [usage.total_tokens, usage.performance.estimated_request_count]]));
  assert.equal(row.total_tokens, 1140);
  assert.deepEqual(perModel(row), { "gpt-6.2-astra": [570, 1], "gemini-4-carbon": [570, 1] });
  assert.deepEqual(Object.fromEntries(row.usage_buckets.map(bucket => [bucket.model, [bucket.total_tokens, bucket.performance.estimated_request_count]])), { "gpt-6.2-astra": [570, 1], "gemini-4-carbon": [570, 1] });
  // Without the native DB the enum follows the selected model, and a cleared selection leaves it unknown rather than stale.
  f.db.close(); await fs.rm(f.dbPath);
  await fs.writeFile(f.file, [selection(0, "from None to Gemini 4 Neon (High)"), planner(1, { model: "MODEL_PLACEHOLDER_M18", input_tokens: 60, output_tokens: 15 }), selection(2, "from Gemini 4 Neon (High) to "), planner(3, { model: "MODEL_GOOGLE_GEMINI_INTERNAL_BYOM", input_tokens: 80, output_tokens: 10 })].map(JSON.stringify).join("\n") + "\n");
  [row] = await analytics.scanAntigravitySessions([f.file], f.options);
  assert.equal(row.total_tokens, 165); assert.equal(row.usage_is_incomplete, false);
  assert.deepEqual(perModel(row), { "gemini-4-neon-high": [75, 0], "antigravity-unknown": [90, 0] });
  assert.deepEqual(analytics.summarizeSessions(await analytics.buildSessionAnalytics({ home: f.home, force: true })).by_model.map(usage => usage.model).sort(), ["antigravity-unknown", "gemini-4-neon-high"]);
  // Only all-caps enum names are excluded; ordinary ids stay as written.
  await fs.writeFile(f.file, [planner(1, { model: "model_v1", input_tokens: 60, output_tokens: 15 }), planner(2, { model: "MODEL_1234", input_tokens: 1, output_tokens: 1 })].map(JSON.stringify).join("\n") + "\n");
  [row] = await analytics.scanAntigravitySessions([f.file], f.options);
  assert.deepEqual(perModel(row), { "model_v1": [75, 0], "MODEL_1234": [2, 0] });
});

const setModel = (step, label) => ({
  type: "USER_INPUT", source: "USER_EXPLICIT", step_index: step, created_at: new Date(T0 + step * 2000).toISOString(),
  content: `<USER_SETTINGS_CHANGE>\nThe user changed setting \`Model Selection\` from Auto to ${label}. No need to comment.\n</USER_SETTINGS_CHANGE>`,
});
const enumModel = "MODEL_PLACEHOLDER_M18";

test("Antigravity DB-only enum, base model and explicit clear agree across transcript, analytics, timing and ledger", async t => {
  const f = await fixture(t), planner = f.rows[1];
  f.db.exec("DELETE FROM gen_metadata; DELETE FROM steps");
  const bases = ["gpt-6.2-astra", "", enumModel, ""];
  for (const [index, base] of bases.entries()) {
    const step = [1, 2, 4, 5][index], start = T0 + 2000 * step;
    f.db.prepare("INSERT INTO gen_metadata VALUES(?,?)").run(index, generation(500, enumModel, base));
    f.db.prepare("INSERT INTO steps VALUES(?,15,?)").run(step, metadata({ start, first: start + 100, end: start + 1800, response: "r" + step, index }));
  }
  f.rows.splice(0, f.rows.length, setModel(0, "Gemini 4 Neon (High)"), planner,
    { ...planner, step_index: 2 }, setModel(3, "None"), { ...planner, step_index: 4 },
    { ...planner, step_index: 5, model: "explicit-native" });
  await f.write();
  const expected = ["gpt-6.2-astra", "gemini-4-neon-high", "antigravity-unknown", "explicit-native"];
  const [row] = await analytics.scanAntigravitySessions([f.file], f.options);
  assert.deepEqual(row.model_usage.map(r => r.model).sort(), [...expected].sort());
  assert.equal(row.total_tokens, 4 * 570);
  for (const r of [...row.model_usage, ...row.usage_buckets]) {
    assert.equal(r.total_tokens, 570);
    assert.equal(r.performance.estimated_request_count, 1);
  }
  const session = await require("../src/lib/sessions").readSession({ app: "agy", sourcePath: f.file, ...f.options });
  assert.deepEqual(session.messages.filter(m => m.role === "assistant").map(m => m.model), expected);
  assert.equal(session.messages.filter(m => m.role === "assistant").at(-1).requestModel, undefined);
  assert.equal(session.usage.totalTokens, row.total_tokens);
  const rollout = require("../src/lib/rollout");
  const queuePath = path.join(f.home, "queue.jsonl"), cursors = { files: {} };
  const sync = state => rollout.parseAntigravityIncremental({ sessionFiles: [f.file], cursors: state, queuePath });
  await sync(cursors);
  const queued = async () => (await fs.readFile(queuePath, "utf8")).trim().split("\n").map(JSON.parse);
  const activeModels = async () => [...new Map((await queued()).map(r => [r.model, r.total_tokens]))]
    .filter(([, total]) => total > 0).sort();
  assert.deepEqual(await activeModels(), expected.map(id => [id, 570]).sort());

  // Simulate the old per-file ledger and queue without changing transcript or DB stats.
  const old = value => value.replaceAll("gemini-4-neon-high", enumModel);
  const stale = JSON.parse(old(JSON.stringify(cursors)));
  stale.files[f.file].extractorRevision = 4;
  await fs.writeFile(queuePath, old(await fs.readFile(queuePath, "utf8")));
  const repaired = await sync(stale);
  assert.equal(repaired.eventsAggregated, 0);
  assert.equal((await queued()).findLast(r => r.model === enumModel).total_tokens, 0);
  assert.deepEqual(await activeModels(), expected.map(id => [id, 570]).sort());
  const bytes = await fs.readFile(queuePath);
  assert.equal((await sync(stale)).bucketsQueued, 0);
  assert.deepEqual(await fs.readFile(queuePath), bytes);
});

test("an Antigravity DB-only usage step uses the selection at that step, even with a later change", async t => {
  const f = await fixture(t);
  f.db.exec("ALTER TABLE steps ADD COLUMN status INTEGER DEFAULT 3");
  f.db.prepare("UPDATE gen_metadata SET data=?").run(generation(500, enumModel, ""));
  f.db.prepare("UPDATE steps SET metadata=?").run(proto([[20, proto([])], [1, time(T0)],
    [6, time(T0 + 100)], [7, time(T0 + 2000)], [9, proto([[2, 70], [3, 500]])]]));
  f.rows.splice(0, f.rows.length, setModel(0, "Gemini 4 Neon (High)"), setModel(2, "None"));
  await f.write();
  const [row] = await analytics.scanAntigravitySessions([f.file], f.options);
  assert.equal(row.model_usage[0].model, "gemini-4-neon-high");
  assert.equal(row.model_usage[0].performance.estimated_request_count, 1);
  const queuePath = path.join(f.home, "queue.jsonl");
  await require("../src/lib/rollout").parseAntigravityIncremental({ sessionFiles: [f.file], cursors: {}, queuePath });
  const bucket = JSON.parse(await fs.readFile(queuePath, "utf8"));
  assert.equal(bucket.model, "gemini-4-neon-high");
  assert.equal(bucket.total_tokens, 570);
});

test("Antigravity appends keep the selection distinct from the last concrete generation", async t => {
  const f = await fixture(t);
  const file = path.join(path.dirname(f.file), "transcript.jsonl");
  await fs.rename(f.file, file);
  f.db.prepare("INSERT INTO gen_metadata VALUES(1,?)").run(generation(500, enumModel, ""));
  f.db.prepare("INSERT INTO steps VALUES(2,15,?)").run(metadata({ index: 1, response: "second" }));
  const events = [setModel(0, "Gemini 4 Neon (High)"), f.rows[1]];
  await fs.writeFile(file, events.map(JSON.stringify).join("\n") + "\n");
  const { parseAntigravityIncremental } = require("../src/lib/rollout");
  const queuePath = path.join(f.home, "queue.jsonl"), cursors = {};
  const sync = () => parseAntigravityIncremental({ sessionFiles: [file], cursors, queuePath });
  await sync();
  assert.equal(cursors.files[file].currentModel, "gemini-4-carbon-high");
  assert.equal(cursors.files[file].selectedModel, "gemini-4-neon-high");
  await fs.appendFile(file, JSON.stringify({ ...f.rows[1], step_index: 2 }) + "\n");
  assert.equal((await sync()).eventsAggregated, 1);
  const rows = (await fs.readFile(queuePath, "utf8")).trim().split("\n").map(JSON.parse);
  assert.deepEqual(rows.map(row => [row.model, row.total_tokens]), [["gemini-4-carbon-high", 570], ["gemini-4-neon-high", 570]]);
  assert.equal((await sync()).bucketsQueued, 0);
});

test("Antigravity selection parsing separates the requested label from usage IDs and ignores user requests", () => {
  const native = require("../src/lib/antigravity-native");
  const legacy = { type: "USER_INPUT", content: "Model Selection changed to Gemini 4 Neon (High)." };
  assert.equal(native.modelSelectionLabel(legacy), "Gemini 4 Neon (High)");
  assert.equal(native.modelSelection(legacy), "gemini-4-neon-high");
  assert.equal(native.modelSelection({ ...legacy, content: "<USER_REQUEST>\n" + legacy.content + "\n</USER_REQUEST>" }), undefined);
  assert.equal(native.modelSelection({ ...legacy, content: "Changed setting `Model Selection` from Auto to GPT-6.2 Astra." }), "gpt-6.2-astra");
  assert.equal(native.modelSelection(setModel(1, "")), null);
  assert.equal(native.modelSelection(setModel(2, enumModel)), null);
});

test("AGY model selection only reads top-level events and the first line of legacy records", () => {
  const { modelSelection } = require("../src/lib/antigravity-native");
  const genuine = setModel(1, "Claude Opus 5.6 (Fast)");
  const quoted = setModel(2, "Gemini 4 Neon").content;
  const row = content => modelSelection({ ...genuine, content });
  assert.equal(row("<USER_REQUEST>" + quoted + "</USER_REQUEST>"), undefined);
  assert.equal(row("Please explain\nModel Selection changed to Some Model."), undefined);
  assert.equal(row(genuine.content + "\n<ADDITIONAL_METADATA>" + quoted + "</ADDITIONAL_METADATA>"), "claude-opus-5.6-fast");
  assert.equal(row(genuine.content + "\n" + quoted), "gemini-4-neon");
  assert.equal(row(genuine.content + "\n" + setModel(3, "None").content), null);
  assert.equal(row("<USER_REQUEST>" + quoted), undefined);
});
