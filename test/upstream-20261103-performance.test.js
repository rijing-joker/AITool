"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), http = require("node:http"), zlib = require("node:zlib");
const { sendJson } = require("../src/lib/json-response");

test("JSON compression obeys q=0, identity exclusions and HEAD", async t => {
  const body = { fixture: "bounded-data".repeat(2000) };
  const server = http.createServer((req, res) => sendJson(res, body, 200, req)); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const request = (encoding, method = "GET") => new Promise((resolve, reject) => { const req = http.request({ host: "127.0.0.1", port: server.address().port, headers: { "accept-encoding": encoding }, method }, res => { const chunks = []; res.on("data", chunk => chunks.push(chunk)); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) })); }); req.on("error", reject); req.end(); });
  const gz = await request("br;q=0, gzip;q=1, identity;q=0"); assert.equal(gz.headers["content-encoding"], "gzip"); assert.deepEqual(JSON.parse(zlib.gunzipSync(gz.bytes)), body); assert.ok(gz.bytes.length < JSON.stringify(body).length / 10);
  const plain = await request("br;q=0, gzip;q=0"); assert.equal(plain.headers["content-encoding"], undefined);
  assert.equal((await request("br;q=0, gzip;q=0, identity;q=0")).status, 406);
  assert.equal((await request("gzip", "HEAD")).bytes.length, 0);
});

test("response cache bounds JSON bytes and evicts least recently used entries", () => {
  const cache = require("../src/lib/bounded-response-cache").createResponseCache({ maxBytes: 64, maxEntries: 2 });
  cache.set("A", { id: "A" }); cache.set("B", { id: "B" }); cache.get("A"); cache.set("C", { id: "C" });
  assert.equal(cache.get("B"), null); assert.deepEqual(cache.get("A"), { id: "A" }); cache.set("huge", { value: "x".repeat(100) }); assert.equal(cache.get("huge"), null); assert.ok(cache.bytes <= 64);
});

test("HTTP liveness stays responsive while initialization performs synchronous work in its worker", async t => {
  const { Worker } = require("node:worker_threads"), { runInitialization } = require("../src/commands/serve-initialize");
  const home = await require("node:fs/promises").mkdtemp(require("node:path").join(require("node:os").tmpdir(), "aitool-startup-test-"));
  t.mock.method(require("node:os"), "homedir", () => home); t.after(() => require("node:fs/promises").rm(home, { recursive: true, force: true }));
  const state = { phase: "initializing" }, handler = require("../src/lib/local-api").createLocalApiHandler({ initialization: state });
  const server = http.createServer((req, res) => void handler(req, res, new URL(req.url, "http://localhost"))); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const work = runInitialization({}, { workerFactory: () => new Worker('const {parentPort}=require("node:worker_threads"); const end=Date.now()+600; while(Date.now()<end) {} parentPort.postMessage({ok:true,warnings:[]});', { eval: true }) });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/health`), data = await response.json(); assert.equal(data.initialization.phase, "initializing");
  const mutation = await fetch(`http://127.0.0.1:${server.address().port}/api/proxy/config`, { method: "PUT" }); assert.equal(mutation.status, 503);
  await work;
});

test("public status parsers retain unknown rather than inventing an operational state", () => {
  const deepseek = require("../src/lib/deepseek-status").parseDeepSeekStatusPage, opencode = require("../src/lib/opencode-status").parseOpenCodeStatusPayload;
  const html = changes => `<script>self.__next_f.push([1,${JSON.stringify(JSON.stringify({ active_changes: changes }))}])</script>`;
  assert.equal(deepseek(html([])).status.indicator, "none"); assert.equal(deepseek(html([{ status: "major_outage", title: "Fixture incident" }])).status.indicator, "critical");
  assert.throws(() => deepseek(html(null)), /array/); assert.throws(() => deepseek("malformed"), /RSC/); assert.throws(() => opencode({}), /status|payload/i);
});
