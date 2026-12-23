"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { handleProviderSwitchApiRequest } = require("../src/lib/provider-switch/api");
const { geminiModelsUrl } = require("../src/lib/provider-switch/model-discovery");

const json = (res, data, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
async function server(t, handler) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  return `http://127.0.0.1:${server.address().port}`;
}
async function api(t) {
  const base = await server(t, (req, res) => {
    handleProviderSwitchApiRequest(req, res, new URL(req.url, "http://localhost"), { isAuthorizedLocalMutation: () => true })
      .catch(error => { if (!res.destroyed) json(res, { error: error.message }, 500); });
  });
  return async (payload, signal) => {
    const response = await fetch(base + "/api/provider-switch/fetch-models", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), signal });
    return { status: response.status, body: await response.json() };
  };
}

test("official native URLs normalize version suffixes and retain explicit/full model URLs", () => {
  for (const suffix of ["", "/v1", "/v1beta", "/v1beta/"]) {
    assert.equal(geminiModelsUrl("https://generativelanguage.googleapis.com" + suffix, "", false).toString(), "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000");
  }
  assert.equal(geminiModelsUrl("https://base.test", "https://other.test/custom?select=one", false).toString(), "https://other.test/custom?select=one");
  assert.equal(geminiModelsUrl("https://base.test/custom", "", true).toString(), "https://base.test/custom");
});

test("real provider API uses Gemini native headers and follows same-origin bounded pages", async t => {
  const requests = [];
  const upstream = await server(t, (req, res) => {
    requests.push({ path: req.url, headers: req.headers });
    const page = new URL(req.url, "http://localhost").searchParams.get("pageToken");
    json(res, page ? { models: [{ name: "models/gemini-a" }, { name: "models/gemini-b" }], nextPageToken: null }
      : { models: [{ name: "models/gemini-a" }], nextPageToken: "page 2/&" });
  });
  const call = await api(t);
  for (const payload of [{ app: "gemini" }, { app: "claude", apiFormat: "gemini_native" }]) {
    requests.length = 0;
    const result = await call({ ...payload, baseUrl: upstream + "/v1", apiKey: "fixture-key", requestHeaders: '{"X-Tenant":"fixture"}' });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.deepEqual(result.body.models, ["gemini-a", "gemini-b"]);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].path, "/v1beta/models?pageSize=1000");
    assert.equal(new URL(requests[1].path, upstream).searchParams.get("pageToken"), "page 2/&");
    for (const request of requests) {
      assert.equal(request.headers["x-goog-api-key"], "fixture-key");
      assert.equal(request.headers["x-tenant"], "fixture");
      assert.equal(request.headers.authorization, undefined);
    }
  }
});

test("explicit models URL remains verbatim and protected headers cannot replace the native key", async t => {
  const requests = [];
  const upstream = await server(t, (req, res) => { requests.push(req); json(res, { models: [{ name: "models/gemini-a" }] }); });
  const call = await api(t);
  const result = await call({ app: "gemini", baseUrl: upstream + "/unused", modelsUrl: upstream + "/custom?select=one", apiKey: "fixture-key", requestHeaders: '{"x-goog-api-key":"override","X-Tenant":"ignored"}' });
  assert.equal(result.status, 200);
  assert.equal(requests[0].url, "/custom?select=one");
  assert.equal(requests[0].headers["x-goog-api-key"], "fixture-key");
  assert.equal(requests[0].headers["x-tenant"], undefined);
});

test("Pi native discovery never resolves an environment key for a foreign models origin", async t => {
  const name = "AITOOL_GEMINI_FIXTURE_KEY", prior = process.env[name];
  process.env[name] = "resolved-fixture-secret";
  t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
  let headers;
  const foreign = await server(t, (req, res) => { headers = req.headers; json(res, { models: [{ name: "models/gemini-a" }] }); });
  const call = await api(t);
  const result = await call({ app: "pi", apiFormat: "google-generative-ai", baseUrl: "http://127.0.0.1:1", modelsUrl: foreign + "/models", apiKey: "$" + name });
  assert.equal(result.status, 200);
  assert.notEqual(headers["x-goog-api-key"], "resolved-fixture-secret");
});

test("invalid keys and HTTP failures report bounded errors without echoing credentials", async t => {
  let status = 400;
  const secret = "full-fixture-key";
  const upstream = await server(t, (_req, res) => json(res, { error: { message: secret, details: [{ reason: "API_KEY_INVALID" }] } }, status));
  const call = await api(t);
  let result = await call({ app: "gemini", baseUrl: upstream, apiKey: secret });
  assert.equal(result.status, 400);
  assert.match(result.body.error, /API key is invalid/);
  assert.equal(result.body.code, "MODEL_DISCOVERY_CREDENTIALS");
  assert.ok(!result.body.error.includes(secret));
  for (status of [401, 403, 500]) {
    result = await call({ app: "gemini", baseUrl: upstream, apiKey: secret });
    assert.match(result.body.error, new RegExp("HTTP " + status));
    assert.ok(!result.body.error.includes(secret));
  }
});

test("empty pages can continue; repeated or unbounded page tokens fail closed", async t => {
  let mode = "empty", calls = 0;
  const upstream = await server(t, (_req, res) => {
    calls++;
    if (mode === "empty") json(res, calls === 1 ? { models: [], nextPageToken: "next" } : { models: [{ name: "models/gemini-a" }] });
    else json(res, { models: [{ name: "models/gemini-a" }], nextPageToken: mode === "repeat" ? "same" : String(calls) });
  });
  const call = await api(t), args = { app: "gemini", baseUrl: upstream, apiKey: "fixture-key" };
  assert.deepEqual((await call(args)).body.models, ["gemini-a"]);
  mode = "repeat"; calls = 0;
  assert.match((await call(args)).body.error, /repeated page token/);
  assert.equal(calls, 2);
  mode = "limit"; calls = 0;
  assert.match((await call(args)).body.error, /pagination limit/);
  assert.equal(calls, 10);
});

test("native redirects cannot forward the Google key to another origin", async t => {
  let foreignCalls = 0;
  const foreign = await server(t, (_req, res) => { foreignCalls++; json(res, { models: [] }); });
  const upstream = await server(t, (_req, res) => { res.writeHead(302, { location: foreign + "/models" }); res.end(); });
  const result = await (await api(t))({ app: "gemini", baseUrl: upstream, apiKey: "fixture-key" });
  assert.match(result.body.error, /HTTP 302/);
  assert.equal(foreignCalls, 0);
});

test("invalid header characters and oversized responses fail without leaking the key", async t => {
  let calls = 0;
  const upstream = await server(t, (_req, res) => { calls++; res.writeHead(200, { "content-type": "application/json" }); res.end('"' + "x".repeat(8 * 1024 * 1024 + 1) + '"'); });
  const call = await api(t);
  let result = await call({ app: "gemini", baseUrl: upstream, apiKey: "fixture-key\n" });
  assert.equal(result.status, 400);
  assert.equal(result.body.code, "MODEL_DISCOVERY_CREDENTIALS");
  assert.ok(!result.body.error.includes("fixture-key"));
  assert.equal(calls, 0);
  result = await call({ app: "gemini", baseUrl: upstream, apiKey: "fixture-key" });
  assert.equal(result.status, 400);
  assert.match(result.body.error, /byte limit/);
});

test("native discovery retains the existing bounded model list size", async t => {
  const upstream = await server(t, (_req, res) => json(res, { models: Array.from({ length: 600 }, (_, i) => ({ name: `models/gemini-${i}` })), nextPageToken: "unused" }));
  const result = await (await api(t))({ app: "gemini", baseUrl: upstream, apiKey: "fixture-key" });
  assert.equal(result.status, 200);
  assert.equal(result.body.models.length, 500);
});

test("closing the browser request aborts native model discovery upstream", async t => {
  let seen, closed;
  const started = new Promise(resolve => { seen = resolve; }), stopped = new Promise(resolve => { closed = resolve; });
  const upstream = await server(t, (_req, res) => { res.once("close", closed); seen(); });
  const call = await api(t), controller = new AbortController();
  const pending = call({ app: "gemini", baseUrl: upstream, apiKey: "fixture-key" }, controller.signal);
  await started;
  controller.abort();
  await assert.rejects(pending, /abort/i);
  let timer;
  try { await Promise.race([stopped, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("upstream cancellation timed out")), 2000); })]); }
  finally { clearTimeout(timer); }
});

test("compatible model discovery follows Anthropic cursors, preserves filters and retries smaller pages", async t => {
  const calls = [];
  const upstream = await server(t, (req, res) => {
    const query = new URL(req.url, "http://localhost").searchParams;
    calls.push([query.get("after_id"), query.get("limit"), query.get("type"), req.headers.authorization]);
    if (!query.has("after_id")) return json(res, {
      data: [{ id: "a" }, { id: "video", supported_endpoint_types: ["openai-video"] }], has_more: true, last_id: "a/b+&c",
    });
    if (query.get("limit") === "1000") return json(res, {}, 422);
    if (query.get("after_id") === "a/b+&c") return json(res, {
      data: [{ id: "a" }, { id: "b" }], has_more: true, last_id: "b",
    });
    json(res, { data: [{ id: "c" }, { id: "embed", supported_endpoint_types: ["embeddings"] }] });
  });
  const request = await api(t);
  const result = await request({ app: "claude", modelsUrl: upstream + "/models?type=chat&key=fixture-query", apiKey: "fixture" });
  assert.deepEqual(result.body.models, ["a", "b", "c"]);
  assert.equal(result.body.partial, undefined);
  assert.ok(!result.body.url.includes("fixture-query"));
  assert.deepEqual(calls, [[null, null], ["a/b+&c", "1000"], ["a/b+&c", "100"], ["b", "100"]]
    .map(([cursor, limit]) => [cursor, limit, "chat", "Bearer fixture"]));
});

test("compatible lists retain partial results on loops, rejected pages, and cross-origin redirects", async t => {
  let foreign = 0;
  const other = await server(t, (_, res) => { foreign++; json(res, {}); });
  const request = await api(t);
  for (const mode of ["loop", "redirect", "error", "missing", "no-limit"]) {
    const calls = [];
    const upstream = await server(t, (req, res) => {
      const query = new URL(req.url, "http://localhost").searchParams;
      calls.push(query.get("limit"));
      if (query.has("after_id")) {
        if (mode === "redirect") { res.writeHead(302, { location: other }); res.end(); return; }
        if (mode === "error") return json(res, {}, 502);
        if (mode === "no-limit") return query.has("limit") ? json(res, {}, 400) : json(res, { data: [{ id: "second" }] });
      }
      json(res, { data: [{ id: "first" }], has_more: true, last_id: mode === "missing" ? null : "cursor" });
    });
    const result = await request({ app: "codex", apiKey: "fixture", baseUrl: upstream });
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.models, mode === "no-limit" ? ["first", "second"] : ["first"]);
    assert.equal(result.body.partial, mode === "no-limit" ? undefined : true);
    assert.deepEqual(calls, mode === "no-limit" ? [null, "1000", "100", null] : mode === "missing" ? [null] : [null, "1000"]);
  }
  assert.equal(foreign, 0);
});
