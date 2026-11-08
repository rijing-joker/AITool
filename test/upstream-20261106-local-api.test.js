"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const { EventEmitter } = require("node:events");
test("Cursor and search mutations require the actual local API authorization", async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-1106-api-"));
  t.mock.method(os, "homedir", () => home);
  const { createLocalApiHandler } = require("../src/lib/local-api");
  const handler = createLocalApiHandler({ queuePath: path.join(home, ".tokentracker/tracker/queue.jsonl") });
  const call = async (pathname, method = "GET", body, headers = {}) => {
    const req = new EventEmitter(); req.method = method; req.headers = headers;
    const res = { statusCode: 200, headers: {}, setHeader(key, value) { this.headers[key] = value; }, writeHead(code, fields) { this.statusCode = code; Object.assign(this.headers, fields); }, end(value) { this.body = value; } };
    if (body) process.nextTick(() => { req.emit("data", Buffer.from(JSON.stringify(body))); req.emit("end"); });
    await handler(req, res, new URL(pathname, "http://127.0.0.1"));
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };
  try {
    assert.equal((await call("/functions/tokentracker-cursor-connection", "POST", { action: "start" })).status, 401);
    assert.equal((await call("/api/cli-sessions/search/status", "PUT", { enabled: true })).status, 401);
    await assert.rejects(fs.access(path.join(home, ".aitool/session-search")));
    const auth = (await call("/api/local-auth")).body.token;
    const headers = { "x-tokentracker-local-auth": auth, origin: "http://127.0.0.1" };
    const started = await call("/functions/tokentracker-cursor-connection", "POST", { action: "start" }, headers);
    assert.equal(started.status, 200);
    assert.equal(new URL(started.body.authUrl).origin, "https://cursor.com");
    assert.equal(started.body.verifier, undefined);
    await call("/functions/tokentracker-cursor-connection", "POST", { action: "cancel", attemptId: started.body.attemptId }, headers);
    const status = (await call("/api/cli-sessions/search/status")).body;
    assert.equal(status.enabled, false);
    assert.deepEqual((await call("/api/cli-sessions/search?q=private")).body.hits, []);
    assert.equal((await call("/api/cli-sessions/search/status", "PUT", { enabled: false, revision: "stale" }, headers)).status, 409);
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});
