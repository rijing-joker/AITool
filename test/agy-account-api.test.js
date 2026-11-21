"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), http = require("node:http");
const api = require("../src/lib/provider-switch/agy-account-api");
test("account API protects metadata and demands scoped/native confirmations before every write", async t => {
  const revision = "a".repeat(64), scope = "b".repeat(64), nativeRevision = "c".repeat(64); let reads = 0, writes = 0, quotaCalls = 0;
  const accounts = {
    status: async () => { reads++; return { revision, scope, nativeRevision, accounts: [] }; },
    inventory: async () => ({ revision, scope, accounts: [] }),
    switchAccount: async (id, options) => { writes++; assert.equal(id, "fixture"); assert.deepEqual(options, { revision, scope, nativeRevision }); return { currentAccountId: id }; },
    quota: async (_id, options) => { quotaCalls++; assert.equal(options.scope, scope); assert.ok(options.signal); return { groups: [] }; },
  };
  const server = http.createServer(async (req, res) => api.handle(req, res, new URL(req.url, "http://127.0.0.1"), {
    isAuthorizedLocalMutation: request => request.headers["x-fixture-auth"] === "authorized",
    readJsonBody: async request => { let raw = ""; for await (const bytes of request) raw += bytes; return JSON.parse(raw); },
  }, accounts));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const origin = "http://127.0.0.1:" + server.address().port + "/api/provider-switch/agy/accounts";
  let response = await fetch(origin); assert.equal(response.status, 401); assert.equal(response.headers.get("cache-control"), "no-store"); assert.equal(reads, 0);
  response = await fetch(origin, { headers: { "x-fixture-auth": "authorized" } }); assert.equal(response.status, 200); assert.equal(reads, 1);
  response = await fetch(origin + "/switch", { method: "POST", headers: { "x-fixture-auth": "authorized", "content-type": "application/json" }, body: JSON.stringify({ id: "fixture", home: "/outside" }) });
  assert.equal(response.status, 409); assert.equal(writes, 0);
  response = await fetch(origin + "/switch", { method: "POST", headers: { "x-fixture-auth": "authorized", "content-type": "application/json" }, body: JSON.stringify({ id: "fixture", revision, scope, nativeRevision, home: "/outside", credential: "not accepted" }) });
  assert.equal(response.status, 200); assert.equal(writes, 1); assert.equal(JSON.stringify(await response.json()).includes("not accepted"), false);
  response = await fetch(origin + "/quota?id=fixture", { headers: { "x-fixture-auth": "authorized" } }); assert.equal(response.status, 409); assert.equal(quotaCalls, 0);
  response = await fetch(origin + "/quota?" + new URLSearchParams({ id: "fixture", revision, scope }), { headers: { "x-fixture-auth": "authorized" } });
  assert.equal(response.status, 200); assert.equal(quotaCalls, 1); assert.ok((await response.json()).inventory); assert.equal(reads, 1, "quota completion reads only local inventory");
});
