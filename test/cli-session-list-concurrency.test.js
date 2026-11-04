"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { listSessions } = require("../src/lib/sessions");

async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-session-list-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  return home;
}

async function writeSession(home, id, title) {
  const project = path.join(home, ".claude", "projects", "project");
  await fs.mkdir(project, { recursive: true });
  const file = path.join(project, `${id}.jsonl`);
  await fs.writeFile(file, JSON.stringify({
    sessionId: id, cwd: "/project", type: "user",
    message: { role: "user", content: title },
  }) + "\n");
  return file;
}

test("concurrent session lists share a scan, isolate results, and refresh on the next request", async (t) => {
  const home = await fixture(t);
  await writeSession(home, "first", "First question");
  const root = path.join(home, ".claude", "projects");
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  const readdir = fs.readdir;
  let scans = 0;
  t.mock.method(fs, "readdir", async (...args) => {
    if (args[0] === root) { scans += 1; await gate; }
    return readdir(...args);
  });
  const requests = Array.from({ length: 4 }, () => listSessions({ app: "claude", home }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(scans, 1, "same-home callers must not duplicate the directory scan");
  release();
  const lists = await Promise.all(requests);
  assert.equal(lists[0].length, 1);
  lists[0][0].title = "Caller annotation";
  assert.equal(lists[1][0].title, "First question", "caller-owned results must not alias");

  await writeSession(home, "second", "Second question");
  const fresh = await listSessions({ app: "claude", home });
  assert.equal(fresh.length, 2);
  assert.equal(scans, 2, "a completed scan must not hide newly created sessions");
});

test("an in-flight session scan never shares another home's history", async (t) => {
  const home = await fixture(t);
  const otherHome = await fixture(t);
  await writeSession(home, "same-id", "First user's question");
  await writeSession(otherHome, "same-id", "Second user's question");
  const [first, second] = await Promise.all([
    listSessions({ app: "claude", home }),
    listSessions({ app: "claude", env: { HOME: otherHome } }),
  ]);
  assert.equal(first[0].title, "First user's question");
  assert.equal(second[0].title, "Second user's question");
});

test("a completed session scan revalidates a cached file replaced by an escaping symlink", async (t) => {
  const home = await fixture(t);
  const file = await writeSession(home, "cached", "Allowed question");
  assert.equal((await listSessions({ app: "claude", home }))[0].title, "Allowed question");
  const outside = path.join(home, "outside.jsonl");
  await fs.writeFile(outside, JSON.stringify({ sessionId: "outside", type: "user", message: { role: "user", content: "Outside question" } }));
  await fs.unlink(file);
  await fs.symlink(outside, file);
  assert.deepEqual(await listSessions({ app: "claude", home }), []);
});
