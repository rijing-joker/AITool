"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { resolveOpenclawSessionFiles, parseOpenclawIncremental } = require("../src/lib/rollout");
const { ensureOpenclawSessionPluginFiles } = require("../src/lib/openclaw-session-plugin");
const { cmdSync } = require("../src/commands/sync");
const { withHome } = require("./helpers/with-home");
let DatabaseSync;
try { ({ DatabaseSync } = require("node:sqlite")); } catch {}

for (const agentId of ["main", "agents"]) test(`OpenClaw SQLite imports and auto hooks are idempotent for agent ${agentId}`, { skip: !DatabaseSync }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tt-openclaw-sqlite-"));
  let db;
  t.after(() => { db?.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const home = path.join(root, "oc");
  const agent = path.join(home, "agents", agentId);
  fs.mkdirSync(path.join(agent, "agent"), { recursive: true });
  fs.mkdirSync(path.join(agent, "session-sqlite-import-archive"));
  const dbPath = path.join(agent, "agent", "openclaw-agent.sqlite");
  db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE session_windows(session_id TEXT PRIMARY KEY, session_key TEXT, updated_at INTEGER, reason TEXT); CREATE TABLE transcript_events(session_id TEXT, seq INTEGER, event_json TEXT, created_at INTEGER)");
  db.exec(`INSERT INTO session_windows VALUES ('s1', 'agent:${agentId}:main', 1, 'initial'), ('checkpoint', 'agent:${agentId}:main', 100, 'compaction')`);
  const event = (id, timestamp, model) => ({ type: "message", id, timestamp, message: {
    role: "assistant", model, content: "PRIVATE CONTENT MUST NOT BE COPIED", provider: "openai",
    usage: { input: 100, output: 20, cacheRead: 80, cacheWrite: 10, totalTokens: 130 },
  } });
  const first = event("e1", "2026-10-09T23:45:00Z", "gpt-5.4");
  const insert = db.prepare("INSERT INTO transcript_events VALUES (?, ?, ?, 1)");
  insert.run("s1", 0, JSON.stringify(first));
  insert.run("checkpoint", 0, JSON.stringify(event("checkpoint-copy", "2026-10-09T23:45:00Z", "gpt-5.4")));
  fs.writeFileSync(path.join(agent, "session-sqlite-import-archive", "s1-topic-42.jsonl"), JSON.stringify(first) + "\n");
  const queuePath = path.join(root, "queue.jsonl");
  const cursors = { files: {} };
  const files = await resolveOpenclawSessionFiles({ TOKENTRACKER_OPENCLAW_HOME: home });
  assert.ok(files.includes(dbPath));
  const sync = () => parseOpenclawIncremental({ sessionFiles: files, cursors, queuePath });
  assert.equal((await sync()).eventsAggregated, 1);
  assert.equal((await sync()).eventsAggregated, 0);
  insert.run("s1", 1, JSON.stringify(event("e2", "2026-10-10T00:15:00Z", "gpt-5.5")));
  assert.equal((await sync()).eventsAggregated, 1);
  assert.equal((await sync()).eventsAggregated, 0);
  const rows = fs.readFileSync(queuePath, "utf8").trim().split("\n").map(JSON.parse);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.model), ["gpt-5.4", "gpt-5.5"]);
  assert.deepEqual(rows.map((r) => r.hour_start), ["2026-10-09T23:30:00.000Z", "2026-10-10T00:00:00.000Z"]);
  for (const row of rows) {
    assert.equal(row.input_tokens, 20);
    assert.equal(row.cached_input_tokens, 80);
    assert.equal(row.cache_creation_input_tokens, 10);
    assert.equal(row.total_tokens, 130);
  }
  assert.ok(!JSON.stringify(cursors).includes("PRIVATE CONTENT"));

  const trackerDir = path.join(root, "tracker");
  if (agentId === "agents") {
    db.exec(`CREATE TABLE session_nodes(session_key TEXT PRIMARY KEY, current_session_id TEXT);
      INSERT INTO session_nodes VALUES ('agent:${agentId}:main', 's1');
      INSERT INTO session_windows VALUES ('newer-but-not-current', 'agent:${agentId}:main', 200, 'reset')`);
  }
  const pluginDir = path.join(root, "plugin");
  await ensureOpenclawSessionPluginFiles({ pluginDir, trackerDir, openclawHome: home });
  const pluginPath = path.join(pluginDir, "openclaw-session-sync", "index.js");
  // Exercise generated ESM rather than matching its source text.
  const module = await import(pathToFileURL(pluginPath).href);
  const handlers = {};
  module.default({ on: (name, fn) => { handlers[name] = fn; } });
  const cp = require("node:child_process");
  const originalSpawn = cp.spawn;
  const calls = [];
  cp.spawn = (...args) => { calls.push(args); return { unref() {} }; };
  try { await handlers.agent_end({}, { sessionKey: `agent:${agentId}:main`, agentId }); }
  finally { cp.spawn = originalSpawn; }
  assert.equal(calls.length, 1);
  assert.equal(calls[0][2].env.TOKENTRACKER_OPENCLAW_PREV_SESSION_ID, "s1");
  assert.equal(calls[0][2].env.TOKENTRACKER_OPENCLAW_PREV_TOTAL_TOKENS, undefined);
  const restoreHome = withHome(root);
  const names = ["TOKENTRACKER_OPENCLAW_AGENT_ID", "TOKENTRACKER_OPENCLAW_PREV_SESSION_ID", "TOKENTRACKER_OPENCLAW_HOME", "TOKENTRACKER_OPENCLAW_SESSION_KEY", "TOKENTRACKER_DEVICE_TOKEN"];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  try {
    for (const name of names) {
      if (calls[0][2].env[name] && name !== "TOKENTRACKER_DEVICE_TOKEN") process.env[name] = calls[0][2].env[name];
      else delete process.env[name];
    }
    await cmdSync(["--auto", "--from-openclaw"]);
    const autoQueue = path.join(root, ".tokentracker", "tracker", "queue.jsonl");
    const firstAuto = fs.readFileSync(autoQueue, "utf8");
    const autoRows = firstAuto.trim().split("\n").map(JSON.parse);
    assert.equal(autoRows.reduce((sum, row) => sum + row.total_tokens, 0), 260);
    await cmdSync(["--auto", "--from-openclaw"]);
    assert.equal(fs.readFileSync(autoQueue, "utf8"), firstAuto);
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name];
    }
    restoreHome();
  }
});

test("OpenClaw session browser reads live SQLite windows, active branches and cold storage", { skip: !DatabaseSync }, async (t) => {
  const { zstdCompressSync } = require("node:zlib");
  const sessions = require("../src/lib/sessions");
  const operations = require("../src/lib/session-operations");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tt-openclaw-live-"));
  let db;
  t.after(() => { db?.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const home = path.join(root, "home");
  const agentDir = path.join(home, ".openclaw", "agents", "main");
  fs.mkdirSync(path.join(agentDir, "agent"), { recursive: true });
  fs.mkdirSync(path.join(agentDir, "sessions"), { recursive: true });
  const dbPath = path.join(agentDir, "agent", "openclaw-agent.sqlite");
  db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE session_windows(session_id TEXT PRIMARY KEY, session_key TEXT, display_name TEXT, created_at INTEGER, updated_at INTEGER, reason TEXT);
    CREATE TABLE session_nodes(session_key TEXT PRIMARY KEY, current_session_id TEXT, label TEXT, display_name TEXT, last_activity_at INTEGER);
    CREATE TABLE transcript_events(session_id TEXT, seq INTEGER, event_json TEXT, event_zstd BLOB);
    CREATE TABLE session_transcript_active_events(session_id TEXT, event_seq INTEGER, active_position INTEGER);`);
  db.prepare("INSERT INTO session_nodes VALUES (?, ?, ?, NULL, ?)").run("agent:main:main", "s1", "Live label [message_id:truncated", 2000);
  db.prepare("INSERT INTO session_windows VALUES (?, ?, NULL, ?, ?, 'initial')").run("s-old", "agent:main:main", 1000, 1100);
  db.prepare("INSERT INTO session_windows VALUES (?, ?, NULL, ?, ?, 'reset')").run("s1", "agent:main:main", 2000, 2100);
  const insert = db.prepare("INSERT INTO transcript_events VALUES (?, ?, ?, ?)");
  const insertPlain = (sid, seq, value) => insert.run(sid, seq, JSON.stringify(value), null);
  insertPlain("s-old", 0, { type: "session", id: "s-old", cwd: "/project/old", timestamp: 1000 });
  insertPlain("s-old", 1, { type: "message", id: "m-old", timestamp: 1050, message: { role: "user", content: "Earlier window question\n[message_id:old-1]" } });
  insertPlain("s1", 0, { type: "session", id: "s1", cwd: "/project/live", timestamp: "2026-12-20T01:00:00.000Z" });
  insertPlain("s1", 1, { type: "message", id: "rewound", timestamp: 2010, message: { role: "user", content: "Question in rewound branch" } });
  const compressed = JSON.stringify({ type: "message", id: "live-q", timestamp: 2020, message: { role: "user", content: "Live question\n[message_id:m-1]" } });
  insert.run("s1", 2, null, zstdCompressSync(Buffer.from(compressed)));
  insertPlain("s1", 3, { type: "message", id: "a1", timestamp: 2030, message: { role: "assistant", model: "gpt-5.4", content: [{ type: "text", text: "Answer text" }] } });
  const longText = "long tool output ".repeat(400);
  insertPlain("s1", 4, { type: "message", id: "a2", timestamp: 2040, message: { role: "assistant", content: [{ type: "text", text: longText }] } });
  insert.run("s1", 5, null, null);
  insert.run("s1", 6, null, null);
  const active = db.prepare("INSERT INTO session_transcript_active_events VALUES ('s1', ?, ?)");
  for (const [pos, seq] of [0, 2, 3, 4, 5, 6].entries()) active.run(seq, pos);

  const legacy = (id) => JSON.stringify({ type: "session", id, cwd: "/legacy", timestamp: "2026-12-19T00:00:00Z" }) + "\n" +
    JSON.stringify({ type: "message", id: `${id}-m`, message: { role: "user", content: `JSONL ${id}` } }) + "\n";
  fs.writeFileSync(path.join(agentDir, "sessions", "s1.jsonl"), legacy("s1"));
  fs.writeFileSync(path.join(agentDir, "sessions", "legacy-1.jsonl"), legacy("legacy-1"));
  fs.writeFileSync(path.join(agentDir, "sessions", "s1.jsonl.deleted.999"), legacy("deleted-copy"));

  const opts = { app: "openclaw", home, env: {} };
  const listed = await sessions.listSessions(opts);
  const stored = listed.filter((row) => row.sessionId === "s1");
  assert.equal(stored.length, 1);
  assert.ok(stored[0].sourcePath.startsWith("sqlite:"));
  assert.equal(stored[0].title, "Live label");
  assert.equal(stored[0].projectDir, "/project/live");
  assert.ok(!listed.some((row) => row.sessionId === "deleted-copy"));
  assert.ok(listed.some((row) => row.sessionId === "legacy-1"));
  const oldWindow = listed.find((row) => row.sessionId === "s-old");
  assert.equal(oldWindow.title, "Earlier window question");

  const sourcePath = stored[0].sourcePath;
  const preview = await sessions.readSession({ ...opts, sourcePath, preview: true });
  assert.equal(preview.messages.some((m) => String(m.content).includes("Question in rewound branch")), false);
  const userMessage = preview.messages.find((m) => m.role === "user");
  assert.equal(userMessage.content, "Live question");
  const longMessage = preview.messages.find((m) => m.contentRef);
  assert.ok(longMessage);
  assert.ok(longMessage.content.length < longText.length);

  const blocks = await sessions.readSession({ ...opts, sourcePath, format: "blocks" });
  const coldEvents = blocks.messages.flatMap((m) => m.blocks || []).filter((b) => b.kind === "cold_storage");
  assert.equal(coldEvents.length, 1);

  const page = await sessions.readSessionContent({ ...opts, sourcePath, revision: longMessage ? preview.revision : null, ref: longMessage.contentRef.id });
  assert.equal(page.content, longText);

  // Legacy schema without an event_zstd column still lists its SQLite windows.
  const legacyDb = path.join(home, ".openclaw", "agents", "legacy", "agent", "openclaw-agent.sqlite");
  fs.mkdirSync(path.dirname(legacyDb), { recursive: true });
  const legacyDbHandle = new DatabaseSync(legacyDb);
  legacyDbHandle.exec("CREATE TABLE session_windows(session_id TEXT PRIMARY KEY, session_key TEXT, created_at INTEGER, updated_at INTEGER); CREATE TABLE transcript_events(session_id TEXT, seq INTEGER, event_json TEXT);");
  legacyDbHandle.prepare("INSERT INTO session_windows VALUES (?,?,?,?)").run("no-zstd", "agent:legacy:main", 1000, 2000);
  legacyDbHandle.prepare("INSERT INTO transcript_events VALUES (?,?,?)").run("no-zstd", 0, JSON.stringify({ type: "session", id: "no-zstd", cwd: "/proj/no-zstd", timestamp: 1000 }));
  legacyDbHandle.prepare("INSERT INTO transcript_events VALUES (?,?,?)").run("no-zstd", 1, JSON.stringify({ type: "message", id: "m-nz", message: { role: "user", content: "Stored without zstd column" } }));
  legacyDbHandle.close();
  const relisted = await sessions.listSessions(opts);
  const noZstdRow = relisted.find((row) => row.sessionId === "no-zstd");
  assert.ok(noZstdRow, "window in a store without event_zstd is listed");
  assert.ok(noZstdRow.sourcePath.startsWith("sqlite:"));
  assert.equal(noZstdRow.title, "Stored without zstd column");
  assert.equal(noZstdRow.projectDir, "/proj/no-zstd");
  assert.equal(relisted.filter((row) => row.sessionId === "s1").length, 1);
  const noZstdRead = await sessions.readSession({ ...opts, sourcePath: noZstdRow.sourcePath });
  assert.ok(noZstdRead.messages.some((m) => m.content === "Stored without zstd column"));

  const selected = await operations.selected({ ...opts, sessionId: "s1", sourcePath });
  assert.equal(selected.canDelete, false);
  assert.equal(selected.deleteReason, "native_openclaw");
  await assert.rejects(operations.previewDelete({ ...opts, sessionId: "s1", sourcePath, revision: selected.revision }), /native openclaw|Delete this session/i);
  const legacySelected = await operations.selected({ ...opts, sessionId: "legacy-1", sourcePath: path.join(agentDir, "sessions", "legacy-1.jsonl") });
  assert.equal(legacySelected.canDelete, true);

  const outsideDb = path.join(root, "outside.sqlite");
  fs.copyFileSync(dbPath, outsideDb);
  await assert.rejects(sessions.readSession({ ...opts, sourcePath: `sqlite:${outsideDb}#s1` }), /outside|root|Not a registered/i);

  insertPlain("s1", 7, { type: "message", id: "after", timestamp: 2050, message: { role: "assistant", content: "New append" } });
  await assert.rejects(sessions.readSessionContent({ ...opts, sourcePath, revision: preview.revision, ref: longMessage.contentRef.id }), /changed|reload/i);
});
