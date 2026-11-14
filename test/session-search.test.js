"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path");
const { createManager, visibleText } = require("../src/lib/session-search");
async function wait(manager) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const value = await manager.status();
    if (!value.running) { assert.equal(value.error, undefined); return value; }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error("Index did not finish");
}
test("local FTS searches Chinese/code text, rejects stale sources and deletes its index on opt-out", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-fts-"));
  const manager = createManager({ home, env: { HOME: home } });
  try {
    assert.equal((await manager.status()).enabled, false);
    assert.deepEqual(await fs.readdir(home), []);
    const dir = path.join(home, ".claude/projects/fixture"); await fs.mkdir(dir, { recursive: true });
    const source = path.join(dir, "session-fixture.jsonl"), cwd = home;
    const user = text => ({ type: "user", sessionId: "session-fixture", cwd, timestamp: "2026-11-06T10:00:00Z", message: { role: "user", content: text } });
    await fs.writeFile(source, JSON.stringify(user("研究编程工具 refreshToken_error")) + "\n");
    await manager.configure(true, (await manager.status()).revision); await wait(manager);
    assert.equal((await manager.search("编程工具", ["claude"])).hits.length, 1);
    assert.equal((await manager.search("工具", ["claude"])).hits.length, 1);
    const result = await manager.search("refreshtoken_error", ["claude"]);
    assert.equal(result.hits[0].sourcePath, source);
    assert.ok(result.hits[0].snippet.includes("refreshToken_error"));
    assert.equal((await manager.search("编程工具", ["codex"])).hits.length, 0);
    await fs.appendFile(source, JSON.stringify(user("新增命中测试")) + "\n");
    assert.equal((await manager.search("编程工具", ["claude"])).hits.length, 0, "changed revisions cannot yield stale snippets");
    await manager.refresh(); await wait(manager);
    assert.equal((await manager.search("新增命中", ["claude"])).hits.length, 1);
    await assert.rejects(manager.configure(false, "stale-revision"), /changed/);
    await manager.configure(false, (await manager.status()).revision);
    assert.deepEqual((await manager.search("编程工具")).hits, []);
    await assert.rejects(fs.access(path.join(home, ".aitool/session-search/session-index.db")));
    await assert.rejects(manager.refresh(), /disabled/);
  } finally { await manager.cancel(); await fs.rm(home, { recursive: true, force: true }); }
});
test("indexing excludes injected content, thinking and tools while retaining long message tails", () => {
  assert.equal(visibleText({ role: "tool", content: "private tool result" }), "");
  assert.equal(visibleText({ role: "user", injected: true, content: "instructions" }), "");
  assert.equal(visibleText({ role: "assistant", content: "visible", thinking: "private", toolCalls: [{ input: "private" }] }), "visible");
  assert.equal(visibleText({ role: "user", content: "x".repeat(20001) }).length, 20001);
});

test("concurrent refreshes and cancellation leave no index worker alive after opt-out", async () => {
  const threads = require("node:worker_threads"), OriginalWorker = threads.Worker, workers = [];
  const modulePath = require.resolve("../src/lib/session-search"), cachedModule = require.cache[modulePath];
  threads.Worker = class extends OriginalWorker {
    constructor(...args) { super(...args); workers.push(this); }
  };
  delete require.cache[modulePath];
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-fts-lifecycle-"));
  const manager = require("../src/lib/session-search").createManager({ home, env: { HOME: home } });
  try {
    const dir = path.join(home, ".claude/projects/fixture");
    await fs.mkdir(dir, { recursive: true });
    for (let i = 0; i < 40; i++) await fs.writeFile(path.join(dir, `session-${i}.jsonl`), JSON.stringify({
      type: "user", sessionId: `session-${i}`, cwd: home, timestamp: "2026-11-06T10:00:00Z",
      message: { role: "user", content: "synthetic indexed body ".repeat(900) },
    }) + "\n");
    await manager.configure(true, (await manager.status()).revision);
    await wait(manager);
    const before = workers.length;
    await Promise.all([manager.refresh(), manager.refresh()]);
    assert.equal(workers.length - before, 1, "overlapping refreshes must share the running indexer");
    await manager.configure(false, (await manager.status()).revision);
    assert.ok(workers.every(worker => worker.threadId === -1), "opt-out must await every index worker's exit");
    const index = path.join(home, ".aitool/session-search/session-index.db");
    for (const suffix of ["", "-wal", "-shm", "-journal"]) await assert.rejects(fs.access(index + suffix));

    await manager.configure(true, (await manager.status()).revision);
    await manager.cancel();
    await Promise.all([manager.refresh(), manager.cancel()]);
    assert.equal((await manager.status()).running, false, "cancel must also stop a pending refresh start");
    assert.ok(workers.every(worker => worker.threadId === -1));
    await manager.configure(false, (await manager.status()).revision);
    await assert.rejects(manager.refresh(), /disabled/);
  } finally {
    await manager.cancel();
    await Promise.all(workers.map(worker => worker.terminate()));
    threads.Worker = OriginalWorker;
    require.cache[modulePath] = cachedModule;
    await fs.rm(home, { recursive: true, force: true });
  }
});

test("opt-out invalidates query snippets even if search is re-enabled before revalidation completes", async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-fts-query-generation-"));
  const manager = createManager({ home, env: { HOME: home } });
  let release;
  try {
    const dir = path.join(home, ".claude/projects/fixture"); await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "session-fixture.jsonl"), JSON.stringify({
      type: "user", sessionId: "session-fixture", cwd: home, timestamp: "2026-11-06T10:00:00Z",
      message: { role: "user", content: "private searchable text" },
    }) + "\n");
    await manager.configure(true, (await manager.status()).revision); await wait(manager);
    const sessions = require("../src/lib/sessions"), originalRevision = sessions.sessionRevision;
    let enter;
    const entered = new Promise(resolve => { enter = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    t.mock.method(sessions, "sessionRevision", async options => { enter(); await gate; return originalRevision(options); });
    const searching = manager.search("private", ["claude"]);
    await entered;
    await manager.configure(false, (await manager.status()).revision);
    await manager.configure(true, (await manager.status()).revision);
    release();
    assert.deepEqual((await searching).hits, [], "a pre-opt-out query must never return its old snippets");
    await manager.configure(false, (await manager.status()).revision);
  } finally { release?.(); await manager.cancel(); await fs.rm(home, { recursive: true, force: true }); }
});
