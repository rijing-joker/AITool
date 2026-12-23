"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const config = require("../src/lib/proxy/config");
const management = require("../src/lib/proxy/management");
const { handleProxyApiRequest } = require("../src/lib/proxy/api");

// The core retires its built-in /v0/management namespace on 2027-01-01. The
// fake core below answers /v8/management routes only, so a credential call
// that still targets v0 fails instead of passing against a retired route.
async function fixture(t) {
  const calls = [];
  const serviceAccount = JSON.stringify({ type: "service_account", project_id: "fixture-project", client_email: "sa@fixture-project.iam.gserviceaccount.com" });
  const core = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url, "http://127.0.0.1");
    calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body, headers: req.headers });
    const reply = (status, value) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (url.pathname.startsWith("/v0/management")) return reply(404, { error: "not_found" });
    assert.equal(req.headers.authorization, "Bearer management-fixture");
    if (req.method === "GET" && url.pathname === "/v8/management/config") return reply(200, { port: 8318 });
    if (req.method === "GET" && url.pathname === "/v8/management/credentials") return reply(200, { files: [{ name: "vertex-fixture-project.json", type: "vertex" }] });
    if (req.method === "POST" && url.pathname === "/v8/management/credentials") {
      assert.match(req.headers["content-type"], /^multipart\/form-data; boundary=/);
      return reply(200, { status: "ok" });
    }
    if (req.method === "DELETE" && url.pathname === "/v8/management/credentials") return reply(200, { status: "ok" });
    if (req.method === "POST" && url.pathname === "/v8/management/credentials/refresh") {
      const input = JSON.parse(body.toString());
      if (!input.name && input.all !== true) return reply(400, { error: "name or all=true is required" });
      return reply(200, { ok: true, results: [] });
    }
    if (req.method === "POST" && url.pathname === "/v8/management/oauth/import" && url.searchParams.get("provider") === "vertex") {
      return reply(200, {
        status: "ok",
        "auth-file": "/auth/vertex-fixture-project.json",
        project_id: "fixture-project",
        email: "sa@fixture-project.iam.gserviceaccount.com",
        location: "europe-west1",
      });
    }
    return reply(404, { error: "not_found" });
  });
  await new Promise(resolve => core.listen(0, "127.0.0.1", resolve));
  const original = { getServerPort: config.getServerPort, getManagementKey: config.getManagementKey };
  config.getServerPort = () => core.address().port;
  config.getManagementKey = () => "management-fixture";
  const api = http.createServer((req, res) => handleProxyApiRequest(req, res, new URL(req.url, "http://localhost"), {
    isAuthorizedLocalMutation: () => req.headers["x-fixture"] === "yes",
  }));
  await new Promise(resolve => api.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    Object.assign(config, original);
    await Promise.all([api, core].map(server => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); })));
  });
  const request = async (path, method = "GET", body) => {
    const response = await fetch(`http://127.0.0.1:${api.address().port}/api/proxy/${path}`, {
      method,
      headers: { "x-fixture": "yes", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };
  return { calls, request, serviceAccount };
}

test("management ping and credential routes use /v8/management only", async t => {
  const { calls, request, serviceAccount } = await fixture(t);

  assert.deepEqual(await management.ping(), { reachable: true });
  assert.equal(calls.at(-1).path, "/v8/management/config");

  const list = await request("auth-files");
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.files.map(file => file.name), ["vertex-fixture-project.json"]);
  // The core never had a credential-status listing; the field stays null.
  assert.equal(list.body.statuses, null);
  assert.equal(calls.at(-1).path, "/v8/management/credentials");

  const upload = await request("auth-files", "POST", { name: "shared.json", content: '{"type":"gemini-cli"}' });
  assert.equal(upload.body.ok, true);
  assert.equal(calls.at(-1).path, "/v8/management/credentials");
  assert.match(calls.at(-1).body.toString(), /name="files"; filename="shared\.json"/);

  const remove = await request("auth-files?name=vertex-fixture-project.json", "DELETE");
  assert.equal(remove.body.ok, true);
  assert.equal(calls.at(-1).method, "DELETE");
  assert.equal(calls.at(-1).path, "/v8/management/credentials");
  assert.deepEqual(calls.at(-1).query, { name: "vertex-fixture-project.json" });

  const refresh = await request("auth-files/refresh", "POST", {});
  assert.equal(refresh.body.ok, true);
  assert.equal(calls.at(-1).method, "POST");
  assert.equal(calls.at(-1).path, "/v8/management/credentials/refresh");
  assert.deepEqual(JSON.parse(calls.at(-1).body.toString()), { all: true });

  assert.equal(calls.some(call => call.path.startsWith("/v0/management")), false);
});

test("Vertex service-account import reaches the v8 provider-dispatched import route", async t => {
  const { calls, request, serviceAccount } = await fixture(t);
  const result = await request("auth-files/vertex-import", "POST", { name: "service-account.json", content: serviceAccount, location: "europe-west1" });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, {
    ok: true,
    result: {
      projectId: "fixture-project",
      email: "sa@fixture-project.iam.gserviceaccount.com",
      location: "europe-west1",
      authFile: "/auth/vertex-fixture-project.json",
    },
  });
  assert.equal(calls.length, 1);
  // v0 registered /vertex/import alone; this route exists on /v8/management.
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].path, "/v8/management/oauth/import");
  assert.deepEqual(calls[0].query, { provider: "vertex" });
  const form = calls[0].body.toString();
  assert.match(form, /name="file"; filename="service-account\.json"/);
  assert.match(form, /name="location"\r\n\r\neurope-west1/);
  assert.ok(form.includes(serviceAccount));
});
