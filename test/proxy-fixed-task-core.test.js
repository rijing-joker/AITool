"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), core = require("../src/lib/proxy/fixed-task-core");
const doc = { "config-version": 8, "api-keys": { "openai-compatibility": [{ name: "original", prefix: "native", "base-url": "https://fixture.invalid/v1", headers: { "x-fixed": "original" }, keys: [{ "api-key": "unused-key" }, { "api-key": "selected-key", auth_index: "native-index", "proxy-url": "direct", "connection-pool": { enabled: true } }], models: [{ name: "native-model", alias: "public-model" }] }] }, requests: { "proxy-url": "http://fixture-proxy.invalid:8080" }, payload: { default: [] }, plugins: { unsafe: true }, oauth: { "auth-dir": "USER_AUTH_DIRECTORY" } };
const target = { section: "openai-compatibility", groupIndex: 0, keyIndex: 1, model: "public-model" };
test("isolation preserves the exact selected native key, endpoint, model mapping and proxy while removing other credentials and plugins", () => {
  const result = core.isolatedConfig(doc, target, { port: 12345, managementKey: "private", clientKey: "test-client", directory: "PRIVATE_TEST_AUTH_DIRECTORY" });
  assert.equal(result.routeModel, "native/public-model"); assert.equal(result.nativeIndex, "native-index"); const group = result.config["api-keys"][target.section][0];
  assert.equal(group.name, "original"); assert.equal(group.keys.length, 1); assert.equal(group.keys[0]["api-key"], "selected-key"); assert.equal(group.keys[0]["proxy-url"], "direct"); assert.equal(group["base-url"], doc["api-keys"][target.section][0]["base-url"]);
  assert.deepEqual(group.models, doc["api-keys"][target.section][0].models); assert.equal(result.config.requests["proxy-url"], doc.requests["proxy-url"]); assert.equal(result.config.oauth["auth-dir"], "PRIVATE_TEST_AUTH_DIRECTORY");
  assert.doesNotMatch(JSON.stringify(result.config), /unused-key|USER_AUTH_DIRECTORY|unsafe|native-index/); assert.equal(doc["api-keys"][target.section][0].keys.length, 2);
  for (const changes of [{ keyIndex: 99 }, { groupIndex: -1 }, { model: "unknown-model" }, { section: "other" }]) assert.throws(() => core.select(doc, { ...target, ...changes }));
});
function response(events) { return new Response(events.map(value => typeof value === "string" ? value : `data: ${JSON.stringify(value)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } }); }
test("complete measured streams reconstruct split tools, retain response model observations and reject truncated/conflicting output", async () => {
  const chunk = (delta, finish_reason = null, model = "reported") => ({ model, choices: [{ index: 0, delta, finish_reason }] }); let first = 0;
  const result = await core.readChat(response([chunk({ tool_calls: [{ index: 0, id: "call-one", type: "function", function: { name: "sum_numbers", arguments: '{"numbers":' } }] }), chunk({ tool_calls: [{ index: 0, function: { arguments: '[17,25]}' } }] }), chunk({}, "tool_calls"), "data: [DONE]\n\n"]), { onFirst: () => first++ });
  assert.equal(result.calls[0].function.arguments, '{"numbers":[17,25]}'); assert.equal(first, 1); assert.equal(result.model, "reported");
  await assert.rejects(core.readChat(response([chunk({ content: "partial" })])), /TRUNCATED/);
  await assert.rejects(core.readChat(response([chunk({ content: "first" }), chunk({}, "stop", "other")])), /MODEL_CONFLICT/);
  await assert.rejects(core.readChat(response([chunk({ content: "oversized" }, "stop")]), { maxBytes: 10 }), /RESPONSE_LIMIT/);
  await assert.rejects(core.readChat(new Response("{}", { headers: { "content-type": "application/json" } })), /STREAM_REQUIRED/);
});
