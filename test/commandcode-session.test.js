"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const session = require("../src/lib/commandcode-session");
const { probe } = require("../src/lib/proxy/provider-health");
const fixedCore = require("../src/lib/proxy/fixed-task-core");

const COMMAND_CODE_URL = "https://api.commandcode.ai/provider/v1/chat/completions";

test("Command Code URLs are recognised by host, not by path or lookalike names", () => {
  assert.equal(session.isCommandCodeUrl("https://api.commandcode.ai/provider/v1"), true);
  assert.equal(session.isCommandCodeUrl("http://api.commandcode.ai/v1/messages"), true);
  assert.equal(session.isCommandCodeUrl("https://API.CommandCode.AI/v1"), true);
  assert.equal(session.isCommandCodeUrl("https://sub.api.commandcode.ai/v1"), true);
  assert.equal(session.isCommandCodeUrl("https://commandcode.ai/v1"), false);
  assert.equal(session.isCommandCodeUrl("https://api.commandcode.ai.evil.test/v1"), false);
  assert.equal(session.isCommandCodeUrl("ftp://api.commandcode.ai/v1"), false);
  assert.equal(session.isCommandCodeUrl("not a url"), false);
  assert.equal(session.isCommandCodeUrl(null), false);
});

test("session ids accept 1-256 printable ASCII and reject unset or literal values", () => {
  assert.equal(session.validSessionId("a"), true);
  assert.equal(session.validSessionId("x".repeat(256)), true);
  assert.equal(session.validSessionId("x".repeat(257)), false);
  assert.equal(session.validSessionId(""), false);
  assert.equal(session.validSessionId("null"), false);
  assert.equal(session.validSessionId(" undefined "), false);
  assert.equal(session.validSessionId("line\nbreak"), false);
  assert.equal(session.validSessionId("non-ascii-é"), false);
  assert.equal(session.validSessionId(42), false);
  assert.equal(session.validSessionId(null), false);
  assert.throws(() => session.withSessionHeader({}, "bad\nid"), /printable ASCII/);
  const id = session.newSessionId();
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.notEqual(id, session.newSessionId());
  assert.deepEqual(session.withSessionHeader({ "x-a": "1" }, id), { "x-a": "1", [session.HEADER]: id });
});

test("header detection is case-insensitive and reads underscores as the same name", () => {
  assert.equal(session.headerValue({ "commandcode-session-id": "a" }), "a");
  assert.equal(session.headerValue({ CommandCode_Session_Id: "b" }), "b");
  assert.equal(session.headerValue({ "x-other": "c" }), null);
  assert.equal(session.headerValue(null), null);
  assert.equal(session.headerValue(["CommandCode-Session-Id"]), null);
});

test("group rules land where each family keeps headers and never replace an operator value", () => {
  const group = { "base-url": "https://api.commandcode.ai/provider", keys: [{ "api-key": "k1" }, { "api-key": "k2", headers: { "x-keep": "1" } }] };
  assert.equal(session.groupWithRule("claude", { ...group, "base-url": "https://example.test/v1" }), null);
  const claude = session.groupWithRule("claude", group);
  assert.deepEqual(claude.keys.map(key => key.headers), [{ [session.HEADER]: session.CORE_RULE }, { "x-keep": "1", [session.HEADER]: session.CORE_RULE }]);
  assert.equal(group.keys[0].headers, undefined);
  // openai-compatibility keys carry no headers; the group does.
  const compat = session.groupWithRule("openai-compatibility", { "base-url": "https://api.commandcode.ai/provider", headers: { "x-a": "1" }, keys: [{ "api-key": "k" }] });
  assert.deepEqual(compat.headers, { "x-a": "1", [session.HEADER]: session.CORE_RULE });
  assert.equal(compat.keys[0].headers, undefined);
  // A key that already names the header keeps it; when every key has one nothing changes.
  const own = session.groupWithRule("claude", { ...group, keys: [{ "api-key": "k", headers: { commandcode_session_id: "operator" } }] });
  assert.equal(own, null);
  const mixed = session.groupWithRule("claude", { ...group, keys: [{ "api-key": "k", headers: { commandcode_session_id: "operator" } }, { "api-key": "k2" }] });
  assert.equal(mixed.keys[0].headers.commandcode_session_id, "operator");
  assert.equal(mixed.keys[1].headers[session.HEADER], session.CORE_RULE);
  assert.equal(session.groupWithRule("claude", { "base-url": "https://api.commandcode.ai/provider" }), null);
});

test("withGroupRules handles a whole family or a single group and reports what changed", () => {
  const groups = [{ "base-url": "https://api.commandcode.ai/provider", keys: [{ "api-key": "k" }] }, { "base-url": "https://other.test/v1", keys: [{ "api-key": "k" }] }];
  const result = session.withGroupRules("claude", groups);
  assert.equal(result.changed, 1);
  assert.equal(result.value[0].keys[0].headers[session.HEADER], session.CORE_RULE);
  assert.equal(result.value[1], groups[1]);
  const single = session.withGroupRules("openai-compatibility", { "base-url": "https://api.commandcode.ai/provider" });
  assert.equal(single.changed, 1);
  assert.equal(single.value.headers[session.HEADER], session.CORE_RULE);
  const otherGroups = [{ "base-url": "https://other.test/v1" }];
  const untouched = session.withGroupRules("claude", otherGroups);
  assert.equal(untouched.changed, 0);
  assert.equal(untouched.value, otherGroups);
});

test("the dynamic rule is gated on cores that expand it", () => {
  assert.equal(session.coreSupportsRule("8.1.8"), true);
  assert.equal(session.coreSupportsRule("v8.1.18"), true);
  assert.equal(session.coreSupportsRule("8.2.0"), true);
  assert.equal(session.coreSupportsRule("9.0.0"), true);
  assert.equal(session.coreSupportsRule("8.1.7"), false);
  assert.equal(session.coreSupportsRule("8.0.47"), false);
  assert.equal(session.coreSupportsRule("7.9.9"), false);
  assert.equal(session.coreSupportsRule(""), false);
  assert.equal(session.coreSupportsRule(null), false);
  assert.equal(session.coreSupportsRule("unknown"), false);
});

test("reconcileCore writes the rule only for supported cores and only when it changes something", async () => {
  const calls = [];
  const families = {
    "openai-compatibility": { ok: false, status: 404, data: { error: "not_found" }, etag: null },
    claude: { ok: true, status: 200, etag: '"rev-1"', data: [{ "base-url": "https://api.commandcode.ai/provider", keys: [{ "api-key": "k" }] }] },
    codex: { ok: true, status: 200, etag: '"rev-2"', data: [{ "base-url": "https://api.commandcode.ai/provider", keys: [{ "api-key": "k", headers: { "CommandCode-Session-Id": "mine" } }] }] },
  };
  const request = async (method, route, options) => {
    calls.push({ method, route, options });
    const family = route.split("/").pop();
    return { ...families[family], serverVersion: "8.1.18" };
  };
  const result = await session.reconcileCore({ request });
  assert.deepEqual(result, { supported: true, changed: 1 });
  const writes = calls.filter(call => call.method === "PUT");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].route, "/v8/management/config/api-keys/claude");
  assert.equal(writes[0].options.ifMatch, '"rev-1"');
  assert.equal(writes[0].options.body[0].keys[0].headers[session.HEADER], session.CORE_RULE);

  const oldCalls = [];
  const old = await session.reconcileCore({ request: async (...args) => { oldCalls.push(args); return { ...families.claude, serverVersion: "8.1.7" }; } });
  assert.deepEqual(old, { supported: false, changed: 0 });
  assert.equal(oldCalls.every(args => args[0] === "GET"), true);

  const missingEtag = await session.reconcileCore({ request: async () => ({ ...families.claude, etag: null, serverVersion: "8.1.18" }) });
  assert.deepEqual(missingEtag, { supported: true, changed: 0 });
});

test("static session ids replace the dynamic rule in isolated fixed-task configs", () => {
  const doc = {
    "config-version": 8,
    "api-keys": {
      claude: [{
        name: "cc", "base-url": "https://api.commandcode.ai/provider", models: [{ alias: "m", name: "m" }],
        headers: { "CommandCode-Session-Id": session.CORE_RULE },
        keys: [{ "api-key": "k", auth_index: "native-1", headers: { "x-keep": "1", "CommandCode-Session-Id": session.CORE_RULE } }],
      }],
      "openai-compatibility": [{
        name: "cc-compat", "base-url": "https://api.commandcode.ai/provider", models: [{ alias: "m", name: "m" }],
        headers: { "CommandCode-Session-Id": session.CORE_RULE }, keys: [{ "api-key": "k", auth_index: "native-2" }],
      }],
    },
  };
  const claude = fixedCore.isolatedConfig(doc, { section: "claude", groupIndex: 0, keyIndex: 0, model: "m" },
    { port: 1, managementKey: "m", clientKey: "c", directory: "/tmp/x", sessionId: "job-session" });
  assert.deepEqual(claude.config["api-keys"].claude[0].keys[0].headers, { "x-keep": "1", [session.HEADER]: "job-session" });
  assert.equal(claude.config["api-keys"].claude[0].headers, undefined);
  const compat = fixedCore.isolatedConfig(doc, { section: "openai-compatibility", groupIndex: 0, keyIndex: 0, model: "m" },
    { port: 1, managementKey: "m", clientKey: "c", directory: "/tmp/x", sessionId: "job-session" });
  assert.deepEqual(compat.config["api-keys"]["openai-compatibility"][0].headers, { [session.HEADER]: "job-session" });
  // Without a job session (or for another host) the group is cloned untouched.
  const plain = fixedCore.isolatedConfig(doc, { section: "claude", groupIndex: 0, keyIndex: 0, model: "m" },
    { port: 1, managementKey: "m", clientKey: "c", directory: "/tmp/x" });
  assert.equal(plain.config["api-keys"].claude[0].keys[0].headers["CommandCode-Session-Id"], session.CORE_RULE);
  const other = fixedCore.isolatedConfig({ ...doc, "api-keys": { claude: [{ ...doc["api-keys"].claude[0], "base-url": "https://other.test/v1" }] } },
    { section: "claude", groupIndex: 0, keyIndex: 0, model: "m" }, { port: 1, managementKey: "m", clientKey: "c", directory: "/tmp/x", sessionId: "job-session" });
  assert.equal(other.config["api-keys"].claude[0].keys[0].headers["CommandCode-Session-Id"], session.CORE_RULE);
});

test("session_id_required is recognised on both provider error envelopes", () => {
  assert.equal(session.isSessionRequired(400, { error: { type: "invalid_request_error", code: "session_id_required" } }), true);
  assert.equal(session.isSessionRequired(400, JSON.stringify({ type: "error", error: { type: "invalid_request_error", code: "session_id_required" } })), true);
  assert.equal(session.isSessionRequired(400, { error: { type: "invalid_request_error", message: "Missing session_id_required header" } }), true);
  assert.equal(session.isSessionRequired(401, { error: { code: "session_id_required" } }), true);
  assert.equal(session.isSessionRequired(400, { error: { code: "invalid_request_error", message: "bad model" } }), false);
  assert.equal(session.isSessionRequired(400, "not json"), false);
  assert.equal(session.isSessionRequired(500, null), false);
});

test("fixed-task streams map a session_id_required refusal to its own error code", async () => {
  const refusal = new Response(JSON.stringify({ error: { type: "invalid_request_error", code: "session_id_required" } }),
    { status: 400, headers: { "content-type": "application/json" } });
  await assert.rejects(fixedCore.readChat(refusal), error => error.message === "FIXED_TASK_SESSION_ID_REQUIRED" && error.status === 400);
  const other = new Response(JSON.stringify({ error: { type: "invalid_request_error", code: "model_not_found" } }),
    { status: 400, headers: { "content-type": "application/json" } });
  await assert.rejects(fixedCore.readChat(other), error => error.message === "FIXED_TASK_HTTP_ERROR" && error.status === 400);
});

test("direct Command Code health probes carry a fresh session id unless one is supplied", async t => {
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    seen.push({ url: String(url), headers: init.headers });
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "ok" } }] })}\n\n`, { headers: { "content-type": "text/event-stream" } });
  });
  await probe({ url: COMMAND_CODE_URL, protocol: "openai-chat", data: "{}" });
  await probe({ url: COMMAND_CODE_URL, protocol: "openai-chat", data: "{}", header: { commandcode_session_id: "operator-id" } });
  await probe({ url: "https://api.example.com/v1/chat/completions", protocol: "openai-chat", data: "{}" });
  assert.match(seen[0].headers[session.HEADER], /^[0-9a-f-]{36}$/);
  assert.equal(seen[1].headers[session.HEADER], undefined);
  assert.equal(seen[1].headers.commandcode_session_id, "operator-id");
  assert.equal(seen[2].headers[session.HEADER], undefined);
});

test("a direct Command Code probe names the session_id_required refusal", async t => {
  let refusal = true;
  t.mock.method(globalThis, "fetch", async () => new Response(refusal
    ? JSON.stringify({ error: { type: "invalid_request_error", code: "session_id_required" } }) : "{}",
  { status: 400, headers: { "content-type": "application/json" } }));
  await assert.rejects(probe({ url: COMMAND_CODE_URL, protocol: "openai-chat", data: "{}" }), /session_id_required/);
  refusal = false;
  await assert.rejects(probe({ url: COMMAND_CODE_URL, protocol: "openai-chat", data: "{}" }), /Upstream returned HTTP 400/);
});

test("management-request adds the session rule on Command Code saves only for supported cores", async t => {
  const config = require("../src/lib/proxy/config");
  const management = require("../src/lib/proxy/management");
  const { handleProxyApiRequest } = require("../src/lib/proxy/api");
  let coreVersion = "8.1.18";
  const calls = [];
  const core = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url, "http://127.0.0.1");
    calls.push({ method: req.method, path: url.pathname, body: body.length ? JSON.parse(body.toString()) : null });
    const reply = (status, value) => {
      res.writeHead(status, { "Content-Type": "application/json", "X-CPA-VERSION": coreVersion });
      res.end(JSON.stringify(value));
    };
    if (req.headers.authorization !== "Bearer management-fixture") return reply(401, { error: "unauthorized" });
    if (url.pathname === "/v8/management/server/server-id") return reply(200, { "server-id": "fixture" });
    if (req.method === "PUT" && url.pathname === "/v8/management/config/api-keys/claude") return reply(200, { status: "ok" });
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
  const save = async () => {
    const response = await fetch(`http://127.0.0.1:${api.address().port}/api/proxy/management-request`, {
      method: "POST", headers: { "x-fixture": "yes", "Content-Type": "application/json" },
      body: JSON.stringify({ request: { method: "PUT", path: "/config/api-keys/claude", ifMatch: '"rev-1"',
        body: [{ "base-url": "https://api.commandcode.ai/provider", keys: [{ "api-key": "k" }] }] } }),
    });
    return response.json();
  };

  const saved = await save();
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const put = calls.filter(call => call.method === "PUT").at(-1);
  assert.equal(put.path, "/v8/management/config/api-keys/claude");
  assert.equal(put.body[0].keys[0].headers[session.HEADER], session.CORE_RULE);
  assert.equal(management.runningServerVersion(), "8.1.18");

  // A core too old to expand the rule answers with its real version; the
  // next save must leave the group untouched instead of writing a literal.
  coreVersion = "8.0.47";
  await management.request("GET", "/v8/management/server/server-id");
  const oldSaved = await save();
  assert.equal(oldSaved.ok, true);
  const oldPut = calls.filter(call => call.method === "PUT").at(-1);
  assert.equal(oldPut.body[0].keys[0].headers, undefined);
  assert.equal(management.runningServerVersion(), "8.0.47");
});
