const assert = require("node:assert/strict");
const { test } = require("node:test");
const { handleProxyApiRequest } = require("../src/lib/proxy/api");
const bridge = require("../src/lib/proxy/usage-bridge");
const manager = require("../src/lib/proxy/manager");

// Keep collecting usage until the old core finishes draining. Restart keeps
// the bridge enabled so it reconnects, including when core startup fails.

async function postLifecycle(action = "restart") {
  const response = { status: null, body: null };
  await handleProxyApiRequest({ method: "POST" }, {
    writeHead(status) { response.status = status; },
    end(body) { response.body = JSON.parse(body); },
  }, new URL(`http://localhost/api/proxy/${action}`), { isAuthorizedLocalMutation: () => true });
  return response;
}

test("a failed core restart still brings the usage bridge back", async (t) => {
  const calls = [];
  t.mock.method(bridge, "stopBridge", () => calls.push("stop"));
  t.mock.method(bridge, "startBridge", () => calls.push("start"));
  t.mock.method(manager, "restart", async () => {
    calls.push("restart");
    throw new Error("Core did not become healthy within 15s");
  });
  const response = await postLifecycle();
  assert.equal(response.status, 500);
  assert.equal(response.body.ok, false);
  assert.match(response.body.error, /did not become healthy/);
  assert.deepEqual(calls, ["restart", "start"]);
});

test("a successful restart leaves the bridge running in the response", async (t) => {
  const calls = [];
  t.mock.method(bridge, "stopBridge", () => calls.push("stop"));
  t.mock.method(bridge, "startBridge", () => calls.push("start"));
  t.mock.method(manager, "restart", async () => {
    calls.push("restart");
    return { stopped: true, running: true };
  });
  const response = await postLifecycle();
  assert.equal(response.status, 200);
  assert.equal(response.body.ok, true);
  assert.deepEqual(response.body.result, { stopped: true, running: true });
  assert.deepEqual(calls, ["restart", "start"]);
});

for (const action of ["stop", "restart"]) {
  test(`${action} collects in-flight usage until core drain completes`, async (t) => {
    let enabled = true, release, started;
    const draining = new Promise(resolve => { started = resolve; });
    const finish = new Promise(resolve => { release = resolve; });
    t.after(() => release());
    const recorded = [];
    t.mock.method(bridge, "stopBridge", () => { enabled = false; });
    t.mock.method(bridge, "startBridge", () => { enabled = true; });
    t.mock.method(bridge, "bridgeStatus", () => ({ running: enabled }));
    t.mock.method(manager, action, async () => {
      started();
      await finish;
      if (enabled) recorded.push({ id: "drained-request", totalTokens: 12 });
      return { stopped: true, running: action === "restart" };
    });
    const pending = postLifecycle(action);
    await draining;
    assert.equal(enabled, true, "bridge must stay active during core shutdown");
    release();
    const response = await pending;
    assert.equal(response.status, 200);
    assert.deepEqual(recorded, [{ id: "drained-request", totalTokens: 12 }]);
    assert.equal(enabled, action === "restart");
  });
}

test("a failed stop keeps the bridge collecting from the surviving core", async (t) => {
  t.mock.method(bridge, "stopBridge", () => {});
  t.mock.method(manager, "stop", async () => { throw new Error("stop failed"); });
  const response = await postLifecycle("stop");
  assert.equal(response.status, 500);
  assert.equal(bridge.stopBridge.mock.callCount(), 0);
});
