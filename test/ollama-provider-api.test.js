"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), http = require("node:http");
const { handle } = require("../src/lib/provider-switch/ollama-provider-api"), quota = require("../src/lib/provider-switch/quota"), paths = require("../src/lib/provider-switch/paths");
const row = key => ({ id: "fixture", settingsConfig: { env: { ANTHROPIC_BASE_URL: "https://ollama.com", ANTHROPIC_AUTH_TOKEN: key } } });
test("provider Ollama queries require explicit authenticated revision and use the selected row key", async t => {
  let current = row("row-fixture-key"), calls = 0, resolve;
  const providers = { isSupportedApp: app => app === "claude", getProvider: async () => current };
  const server = http.createServer((req, res) => handle(req, res, new URL(req.url, "http://localhost"), { isAuthorizedLocalMutation: request => request.headers["x-local-auth"] === "fixture" }, { store: providers, currentRoot: paths.providerSwitchRoot, fetchImpl: async (url, options) => { calls++; assert.equal(url, "https://ollama.com/api/balance"); assert.equal(options.headers.authorization, "Bearer row-fixture-key"); if (resolve) await new Promise(done => { resolve = done; }); return Response.json({ included: { balance_usd: 0, allowance_usd: 100 } }); } }));
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  t.after(async () => { server.closeAllConnections(); await new Promise(done => server.close(done)); quota.clearQuotaCache(); });
  const url = "http://127.0.0.1:" + server.address().port + "/api/provider-switch/ollama-quota";
  const request = (value, auth = true) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(auth ? { "x-local-auth": "fixture" } : {}) }, body: JSON.stringify(value) });
  const expected = { app: "claude", id: "fixture", revision: quota.providerRevision("claude", current) };
  assert.equal((await request(expected, false)).status, 403); assert.equal(calls, 0);
  assert.equal((await request({ ...expected, revision: "0".repeat(64) })).status, 409); assert.equal(calls, 0);
  const implicit = await quota.queryProviderQuota({ app: "claude", provider: current, fetchImpl: async () => { calls++; } }); assert.equal(implicit.errorCode, "CLOUD_PLAN_OPT_IN"); assert.equal(calls, 0);
  const response = await request(expected), result = await response.json(); assert.equal(response.headers.get("cache-control"), "no-store"); assert.equal(result.quota.tiers[0].used_percent, 100); assert.equal(calls, 1);
  resolve = () => {};
  const pending = request(expected); while (calls < 2) await new Promise(done => setTimeout(done, 1));
  current = row("outside-fixture-key"); resolve(); const conflict = await pending; assert.equal(conflict.status, 409); assert.equal((await conflict.json()).error, "CLOUD_PLAN_STORE_CHANGED");
});
test("provider matching excludes local Ollama, similar hosts, and unauthorized cloud origins", () => {
  for (const baseUrl of ["http://localhost:11434", "http://ollama.com", "https://ollama.com.evil.test", "https://relay.test/ollama.com", "https://foo.ollama.com", "https://ollama.com:8443", "https://key@ollama.com"]) assert.equal(quota.detectQuotaProvider(baseUrl, "claude"), null);
  assert.equal(quota.detectQuotaProvider("https://OLLAMA.com/v1", "codex").id, "ollama_cloud");
});
