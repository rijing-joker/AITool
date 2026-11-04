"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const zlib = require("node:zlib");

test("local API completes compressed responses before the server falls through", async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-api-compression-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  t.mock.method(os, "homedir", () => home);
  const previousHome = process.env.HOME;
  process.env.HOME = home;
  t.after(() => {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
  });
  const project = path.join(home, ".claude", "projects", "project");
  await fs.mkdir(project, { recursive: true });
  for (let i = 0; i < 10; i++) {
    await fs.writeFile(path.join(project, `fixture-${i}.jsonl`), JSON.stringify({
      sessionId: `fixture-${i}`, cwd: "/project", type: "user",
      message: { role: "user", content: "Fixture question ".repeat(300) },
    }) + "\n");
  }

  const handler = require("../src/lib/local-api").createLocalApiHandler({ queuePath: path.join(home, "queue.jsonl") });
  const handledResponses = [], errors = [];
  const server = http.createServer(async (req, res) => {
    try {
      const handled = await handler(req, res, new URL(req.url, "http://localhost"));
      handledResponses.push({ handled, ended: res.writableEnded });
      if (!handled) { res.writeHead(404); res.end("fallback"); }
    } catch (error) {
      errors.push(error);
      res.destroy(error);
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = (route, encoding) => new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port: server.address().port, path: route,
      headers: { "accept-encoding": encoding } }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => {
        let bytes = Buffer.concat(chunks);
        if (res.headers["content-encoding"] === "gzip") bytes = zlib.gunzipSync(bytes);
        if (res.headers["content-encoding"] === "br") bytes = zlib.brotliDecompressSync(bytes);
        resolve({ status: res.statusCode, headers: res.headers, body: bytes.toString() });
      });
    });
    req.on("error", reject);
  });
  const routes = [
    "/api/cli-sessions",
    "/api/cli-sessions/list?app=claude",
    `/api/cli-sessions/read?app=claude&path=${encodeURIComponent(path.join(project, "fixture-0.jsonl"))}`,
  ];
  for (const route of routes) {
    const plain = await request(route, "identity");
    assert.equal(plain.status, 200);
    const expected = JSON.parse(plain.body);
    for (const encoding of ["gzip", "br"]) {
      const compressed = await request(route, `${encoding}, identity;q=0`);
      assert.equal(compressed.status, 200, route);
      assert.equal(compressed.headers["content-encoding"], encoding);
      assert.deepEqual(JSON.parse(compressed.body), expected);
    }
  }
  const invalid = await request("/api/cli-sessions/list?app=invalid", "gzip, identity;q=0");
  assert.equal(invalid.status, 400);
  assert.equal(JSON.parse(invalid.body).ok, false);
  assert.equal((await request("/api/health", "identity;q=0, gzip;q=0, br;q=0")).status, 406);
  assert.ok(handledResponses.every(response => response.handled && response.ended));
  const unknown = await request("/api/unknown-fixture", "gzip");
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body, "fallback");
  assert.equal(handledResponses.at(-1).handled, false);
  assert.deepEqual(errors, []);
});
