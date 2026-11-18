"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), { Readable } = require("node:stream"), api = require("../src/lib/proxy/fixed-task-api");
const doc = { "config-version": 8, "api-keys": { codex: [{ name: "Native fixture", keys: [{ "api-key": "PRIVATE_KEY", auth_index: "PRIVATE_INDEX" }, { "api-key": "PRIVATE_DISABLED", auth_index: "disabled", weight: 0 }], models: [{ name: "native", alias: "alias" }] }] } };
async function request(route, { method = "GET", value, auth = true, options = {} } = {}) {
  const req = Readable.from([Buffer.from(value === undefined ? "" : JSON.stringify(value))]); req.method = method;
  let status, output; const res = { setHeader() {}, writeHead(value) { status = value; }, end(value) { output = JSON.parse(value); } };
  const handled = await api.handle(req, res, new URL("http://localhost/api/proxy/fixed-tasks" + route), { isAuthorizedLocalMutation: () => auth }, { service: {}, ...options }); return { handled, status, output };
}
test("all fixed-task reads/actions require local auth and inventory exports only native selection references", async () => {
  assert.equal((await request("/targets", { auth: false })).status, 403);
  const result = await request("/targets", { options: { getNative: async () => ({ ok: true, etag: '"current"', data: doc }) } });
  assert.equal(result.status, 200); assert.equal(result.output.groups[0].keys[0].enabled, true); assert.equal(result.output.groups[0].keys[1].enabled, false); assert.doesNotMatch(JSON.stringify(result), /PRIVATE_/);
});
test("prepare requires the selected native revision, queues explicit jobs and returns typed errors without upstream bodies", async () => {
  assert.equal((await request("/prepare", { method: "POST", value: { target: {} } })).status, 428);
  const conflict = await request("/prepare", { method: "POST", value: { target: { revision: '"old"' } }, options: { service: { prepare: async () => { throw Object.assign(new Error("PRIVATE_BODY"), { code: "FIXED_TASK_TARGET_CHANGED" }); } } } });
  assert.equal(conflict.status, 409); assert.equal(conflict.output.error, "FIXED_TASK_TARGET_CHANGED"); assert.doesNotMatch(JSON.stringify(conflict), /PRIVATE_/);
  const queued = await request("", { method: "POST", value: { previewId: "fixture" }, options: { service: { start: async value => ({ id: "fixture", phase: "queued", ...value }) } } }); assert.equal(queued.status, 202);
  assert.equal((await request("", { method: "DELETE" })).status, 405);
});
