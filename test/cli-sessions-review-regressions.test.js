"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const sessions = require("../src/lib/sessions");
const operations = require("../src/lib/session-operations");
const { readImage } = require("../src/lib/session-images");
const { imageBlock, MAX_IMAGE_BYTES } = require("../src/lib/session-blocks");

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9ZkAAAAASUVORK5CYII=";
async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-session-fix-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const write = async (relative, value) => {
    const file = path.join(home, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, Array.isArray(value)
      ? value.map(row => JSON.stringify(row)).join("\n") + "\n" : value);
    return file;
  };
  return { home, env: { HOME: home }, write };
}
const nativeSession = id => [
  { type: "session", id, version: 2 },
  { type: "message", id: "question", message: { role: "user", content: "Question" } },
];
async function confirmed(items) {
  return Promise.all(items.map(async item => ({
    ...item, revision: (await operations.previewDelete(item)).revision,
  })));
}

test("OMP deletion rejects changes anywhere in owned artifacts until confirmed again", async t => {
  for (const change of ["append-child", "add-child", "remove-child", "change-backup", "add-artifacts"]) {
    await t.test(change, async t => {
      const { home, env, write } = await fixture(t);
      const sourcePath = await write(".omp/agent/sessions/p/main.jsonl", nativeSession("main"));
      const relative = ".omp/agent/sessions/p/main/nested/child.jsonl";
      let child;
      if (change !== "add-artifacts") child = await write(relative, nativeSession("child"));
      if (change === "change-backup") await write(".omp/agent/sessions/p/main.jsonl.bak", "original");
      const item = { app: "omp", home, env, sourcePath, sessionId: "main" };
      const [preview] = await confirmed([item]);
      if (change === "append-child") await fs.appendFile(child, "new subagent work\n");
      if (change === "add-child") await write(".omp/agent/sessions/p/main/new.jsonl", nativeSession("new"));
      if (change === "remove-child") await fs.unlink(child);
      if (change === "change-backup") await fs.appendFile(sourcePath + ".bak", "new backup");
      if (change === "add-artifacts") child = await write(relative, nativeSession("child"));
      await assert.rejects(operations.deleteSession(preview), error => error.status === 409);
      await fs.access(sourcePath);
      if (change !== "remove-child") await fs.access(child);
      const [fresh] = await confirmed([item]);
      await operations.deleteSession(fresh);
      await assert.rejects(fs.access(sourcePath));
      await assert.rejects(fs.access(sourcePath.replace(/\.jsonl$/, "")));
    });
  }
});

test("batch database deletion removes all confirmed rows and preserves unselected history", async t => {
  for (const wal of [false, true]) {
    await t.test(wal ? "WAL with a native connection" : "ordinary SQLite", async t => {
      const { home, write } = await fixture(t);
      const file = await write(".hermes/state.db", "");
      const db = new DatabaseSync(file);
      if (wal) db.exec("PRAGMA journal_mode=WAL");
      db.exec("CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,started_at INTEGER); CREATE TABLE messages(id INTEGER PRIMARY KEY,session_id TEXT REFERENCES sessions(id),role TEXT,content TEXT); INSERT INTO sessions VALUES('a','A',1),('b','B',1),('keep','Keep',1); INSERT INTO messages VALUES(1,'a','user','A'),(2,'b','user','B'),(3,'keep','user','Keep')");
      if (!wal) db.close();
      try {
        const items = await confirmed(["a", "b"].map(sessionId => ({
          app: "hermes", home, sessionId, sourcePath: `sqlite:${file}#${sessionId}`,
        })));
        const outcomes = await operations.deleteSessions(items);
        assert.deepEqual(outcomes.map(row => row.ok), [true, true]);
        const check = wal ? db : new DatabaseSync(file, { readOnly: true });
        try {
          assert.deepEqual(check.prepare("SELECT id FROM sessions").all().map(row => row.id), ["keep"]);
          assert.deepEqual(check.prepare("SELECT content FROM messages").all().map(row => row.content), ["Keep"]);
        } finally { if (!wal) check.close(); }
      } finally { if (wal) db.close(); }
    });
  }
});

test("batch deletion still rejects native database writes after the preview", async t => {
  const { home, write } = await fixture(t);
  const file = await write(".hermes/state.db", "");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,started_at INTEGER); INSERT INTO sessions VALUES('a','A',1),('b','B',1)");
  db.close();
  const items = await confirmed(["a", "b"].map(sessionId => ({
    app: "hermes", home, sessionId, sourcePath: `sqlite:${file}#${sessionId}`,
  })));
  const writer = new DatabaseSync(file);
  writer.exec("UPDATE sessions SET title='Native edit' WHERE id='b'");
  writer.close();
  const outcomes = await operations.deleteSessions(items);
  assert.ok(outcomes.every(row => !row.ok && row.status === 409));
  const check = new DatabaseSync(file, { readOnly: true });
  try { assert.equal(check.prepare("SELECT count(*) AS n FROM sessions").get().n, 2); }
  finally { check.close(); }
});

test("OpenCode batches delete v2 and retained v1 sessions in the same database", async t => {
  const { home, write } = await fixture(t);
  const file = await write(".local/share/opencode/opencode.db", "");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE session_v2(id TEXT PRIMARY KEY,title TEXT,directory TEXT,time_created INTEGER,time_updated INTEGER); INSERT INTO session_v2 VALUES('v2','V2','/p',100,300),('keep-v2','Keep V2','/p',100,300); CREATE TABLE session(id TEXT PRIMARY KEY,title TEXT,time_created INTEGER,time_updated INTEGER); INSERT INTO session VALUES('v1','V1',100,250),('keep-v1','Keep V1',100,250); CREATE TABLE kv(key TEXT,time_created INTEGER,time_updated INTEGER); INSERT INTO kv VALUES('migration.v1-v2',100,100); CREATE TABLE session_message(id TEXT PRIMARY KEY,session_id TEXT,type TEXT,data TEXT); INSERT INTO session_message VALUES('q2','v2','user','{}'),('keep2','keep-v2','user','{}'); CREATE TABLE message(id TEXT PRIMARY KEY,session_id TEXT,data TEXT); INSERT INTO message VALUES('q1','v1','{}'),('keep1','keep-v1','{}')");
  db.close();
  const items = await confirmed(["v2", "v1"].map(sessionId => ({
    app: "opencode", home, sessionId, sourcePath: `sqlite:${file}#${sessionId}`,
  })));
  assert.deepEqual((await operations.deleteSessions(items)).map(row => row.ok), [true, true]);
  const check = new DatabaseSync(file, { readOnly: true });
  try {
    assert.deepEqual(check.prepare("SELECT id FROM session_v2").all().map(row => row.id), ["keep-v2"]);
    assert.deepEqual(check.prepare("SELECT id FROM session").all().map(row => row.id), ["keep-v1"]);
    assert.deepEqual(check.prepare("SELECT id FROM session_message").all().map(row => row.id), ["keep2"]);
    assert.deepEqual(check.prepare("SELECT id FROM message").all().map(row => row.id), ["keep1"]);
  } finally { check.close(); }
});

test("a failed native database deletion rolls back the entire shared batch", async t => {
  const { home, write } = await fixture(t);
  const file = await write(".local/share/opencode/opencode.db", "");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE session(id TEXT PRIMARY KEY,title TEXT,time_created INTEGER,time_updated INTEGER,parent_id TEXT); INSERT INTO session VALUES('a','A',1,1,NULL),('parent','Parent',1,1,NULL),('child','Child',1,1,'parent')");
  db.close();
  const items = await confirmed(["a", "parent"].map(sessionId => ({
    app: "opencode", home, sessionId, sourcePath: `sqlite:${file}#${sessionId}`,
  })));
  const outcomes = await operations.deleteSessions(items);
  assert.ok(outcomes.every(row => !row.ok && /child sessions/.test(row.error)));
  const check = new DatabaseSync(file, { readOnly: true });
  try { assert.equal(check.prepare("SELECT count(*) AS n FROM session").get().n, 3); }
  finally { check.close(); }
});

test("OpenClaw batch deletion updates its shared index once and preserves other sessions", async t => {
  const { home, write } = await fixture(t);
  const items = [];
  for (const sessionId of ["a", "b", "keep"]) {
    const sourcePath = await write(`.openclaw/agents/main/sessions/${sessionId}.jsonl`, nativeSession(sessionId));
    items.push({ app: "openclaw", home, sessionId, sourcePath });
  }
  const index = await write(".openclaw/agents/main/sessions/sessions.json", JSON.stringify({
    a: { sessionId: "a" }, b: { sessionId: "b" }, keep: { sessionId: "keep", displayName: "Preserve" },
  }));
  const stale = await confirmed(items.slice(0, 2));
  const nativeEdit = JSON.parse(await fs.readFile(index, "utf8"));
  nativeEdit.keep.displayName = "Native rename";
  await fs.writeFile(index, JSON.stringify(nativeEdit));
  assert.ok((await operations.deleteSessions(stale)).every(row => !row.ok && row.status === 409));
  await fs.access(items[0].sourcePath);
  await fs.access(items[1].sourcePath);
  const outcomes = await operations.deleteSessions(await confirmed(items.slice(0, 2)));
  assert.deepEqual(outcomes.map(row => row.ok), [true, true]);
  assert.deepEqual(JSON.parse(await fs.readFile(index, "utf8")), { keep: { sessionId: "keep", displayName: "Native rename" } });
  await assert.rejects(fs.access(items[0].sourcePath));
  await assert.rejects(fs.access(items[1].sourcePath));
  await fs.access(items[2].sourcePath);
});

test("batch deletion API authenticates, strips path overrides and preserves success after index cleanup fails", async t => {
  const api = require("../src/lib/cli-sessions-api");
  let received, reads = 0, reply;
  const forgotten = [];
  t.mock.method(operations, "deleteSessions", async items => {
    received = items;
    return items.map(item => ({ ...item, ok: true }));
  });
  const items = ["a", "b"].map(sessionId => ({ app: "hermes", sessionId,
    sourcePath: `/fixture/${sessionId}`, revision: "confirmed", home: "/outside", env: { HOME: "/outside" } }));
  const context = {
    json: (_res, body, status) => { reply = { body, status }; },
    isAuthorizedLocalMutation: () => false,
    readJsonBody: async () => { reads++; return { items }; },
    sessionSearch: { forget: async (app, sourcePath) => {
      forgotten.push([app, sourcePath]);
      if (sourcePath === "/fixture/a") throw new Error("Index cleanup failed");
    } },
  };
  const req = { method: "POST" }, url = new URL("http://localhost/api/cli-sessions/delete");
  await api.handle(req, {}, url, context);
  assert.equal(reply.status, 401);
  assert.equal(reads, 0);
  context.isAuthorizedLocalMutation = () => true;
  await api.handle(req, {}, url, context);
  assert.deepEqual(received, items.map(({ home: _home, env: _env, ...item }) => item));
  assert.deepEqual(forgotten, [["hermes", "/fixture/a"], ["hermes", "/fixture/b"]]);
  assert.deepEqual(reply.body.outcomes.map(row => row.ok), [true, true]);
  assert.deepEqual(reply.body.outcomes.map(row => row.indexCleanupFailed), [true, undefined]);
});

test("Pi-format images round-trip through lazy references in Pi, OMP and OpenClaw", async t => {
  for (const app of ["pi", "omp", "openclaw"]) {
    await t.test(app, async t => {
      const { home, write } = await fixture(t);
      const relative = app === "openclaw" ? ".openclaw/agents/main/sessions/image.jsonl"
        : `.${app}/agent/sessions/p/image.jsonl`;
      const sourcePath = await write(relative, [
        { type: "session", id: "image", version: 2 },
        { type: "message", id: "question", message: { role: "user", content: [{ type: "image", data: PNG, mimeType: "image/png" }] } },
      ]);
      const session = await sessions.readSession({ app, home, sourcePath, format: "blocks", preview: true });
      const image = session.messages[0].blocks[0].image;
      assert.equal(image.oversized, undefined);
      assert.equal(image.dataUrl, undefined);
      assert.ok(image.imageRef);
      const result = await readImage({ app, home, sourcePath, revision: session.revision, ref: image.imageRef.id });
      assert.equal(result.mediaType, "image/png");
      assert.deepEqual(result.bytes, Buffer.from(PNG, "base64"));
    });
  }
  const oversized = imageBlock({ type: "image", mimeType: "image/png", data: "A".repeat(Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 104) });
  assert.equal(oversized.image.oversized, true);
});
