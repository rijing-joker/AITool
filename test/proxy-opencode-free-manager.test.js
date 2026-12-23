const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const paths = require("../src/lib/proxy/paths");
const config = require("../src/lib/proxy/config");
const management = require("../src/lib/proxy/management");
const free = require("../src/lib/proxy/opencode-free");
const bridge = require("../src/lib/proxy/usage-bridge");
const manager = require("../src/lib/proxy/manager");
const { handleProxyApiRequest } = require("../src/lib/proxy/api");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aitool-free-manager-"));
  const previous = { binPath: paths.binPath, pidPath: paths.pidPath, logsDir: paths.logsDir };
  Object.assign(paths, { binPath: process.execPath, pidPath: path.join(root, "missing.pid"), logsDir: root });
  t.after(() => {
    Object.assign(paths, previous);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const warnings = [];
  t.mock.method(console, "warn", (message) => warnings.push(message));
  t.mock.method(config, "ensureConfig", () => {});
  t.mock.method(config, "getServerPort", () => 8318);
  // A healthy, authenticated core already listening can be adopted without
  // spawning a real binary or accessing the user's proxy configuration.
  t.mock.method(management, "ping", async () => ({ reachable: true }));
  t.mock.method(free, "startEnabled", async () => {});
  t.mock.method(free, "status", async () => ({ enabled: true }));
  t.mock.method(free, "syncGroup", async () => {});
  t.mock.method(free, "stop", async () => {});
  t.mock.method(bridge, "startBridge", () => {});
  t.mock.method(bridge, "stopBridge", () => {});
  t.mock.method(bridge, "bridgeStatus", () => ({ running: true }));
  return { root, warnings };
}

async function lifecycle(action) {
  const response = {};
  await handleProxyApiRequest({ method: "POST" }, {
    writeHead(status) { response.status = status; },
    end(body) { response.body = JSON.parse(body); },
  }, new URL(`http://localhost/api/proxy/${action}`), { isAuthorizedLocalMutation: () => true });
  return response;
}

for (const [method, error] of [
  ["startEnabled", "opencode_free_start_failed"],
  ["status", "opencode_free_state_unreadable"],
  ["syncGroup", "opencode_free_group_save_failed"],
]) {
  test(`proxy start and usage bridge survive adapter ${method} failure`, async (t) => {
    const { root, warnings } = fixture(t);
    free[method].mock.mockImplementation(async () => { throw new Error(error); });
    const response = await lifecycle("start");
    assert.equal(response.status, 200);
    assert.equal(response.body.result.alreadyRunning, true);
    assert.equal(management.ping.mock.callCount(), 1);
    assert.equal(bridge.startBridge.mock.callCount(), 1);
    assert.deepEqual(warnings, [`OpenCode free upstream start warning: ${error}`]);
    assert.ok(fs.readFileSync(path.join(root, "dashboard.log"), "utf8").includes(error));
    if (method !== "syncGroup") assert.equal(free.syncGroup.mock.callCount(), 0);
  });
}

test("successful core startup restores the enabled adapter and its group", async (t) => {
  const { warnings } = fixture(t);
  free.startEnabled.mock.mockImplementation(async () => {
    assert.equal(management.ping.mock.callCount(), 1, "core is healthy before restoring the adapter");
  });
  assert.equal((await lifecycle("start")).status, 200);
  assert.equal(free.syncGroup.mock.callCount(), 1);
  assert.equal(bridge.startBridge.mock.callCount(), 1);
  assert.deepEqual(warnings, []);
});

test("core startup errors remain failures and do not launch the adapter", async (t) => {
  const { warnings } = fixture(t);
  config.ensureConfig.mock.mockImplementation(() => { throw new Error("core config unavailable"); });
  const response = await lifecycle("start");
  assert.equal(response.status, 500);
  assert.equal(response.body.error, "core config unavailable");
  assert.equal(free.startEnabled.mock.callCount(), 0);
  assert.equal(bridge.startBridge.mock.callCount(), 0);
  assert.deepEqual(warnings, []);
});

test("adapter shutdown errors do not prevent a core restart", async (t) => {
  const { warnings } = fixture(t);
  free.stop.mock.mockImplementation(async () => { throw new Error("opencode_free_stop_failed"); });
  assert.equal((await lifecycle("restart")).status, 200);
  assert.equal(free.startEnabled.mock.callCount(), 1);
  assert.equal(free.syncGroup.mock.callCount(), 1);
  assert.equal(bridge.startBridge.mock.callCount(), 1);
  assert.deepEqual(warnings, ["OpenCode free upstream stop warning: opencode_free_stop_failed"]);
});

test("startup failure reasons read a bounded log tail, keep the newest config error and redact secrets", (t) => {
  const { root } = fixture(t), previous = paths.coreLogPath;
  paths.coreLogPath = path.join(root, "core.log");
  t.after(() => { paths.coreLogPath = previous; });
  fs.writeFileSync(paths.coreLogPath, [
    "[error] [main.go:598] failed to load config: earlier attempt",
    "[error] [main.go:598] failed to load config: yaml: unmarshal errors:",
    "  line 4: cannot unmarshal !!str `private-value` into int",
    "unrelated trailing output",
  ].join("\n"));
  let reason = manager.startupFailureReason();
  assert.equal(reason, "failed to load config: yaml: unmarshal errors:\nline 4: cannot unmarshal !!str […] into int");
  assert.ok(!reason.includes("private-value"));
  fs.writeFileSync(paths.coreLogPath, "secret-key: topsecret0123456789abcdef api-key=anothersecret0123456789abcdef\n");
  reason = manager.startupFailureReason();
  assert.ok(!reason.includes("topsecret") && !reason.includes("anothersecret"));
  assert.match(reason, /secret-key: \[redacted\]/);
  fs.writeFileSync(paths.coreLogPath, '{"secret-key":"jsonsecret0123456789abcdef", "models": []}\n');
  reason = manager.startupFailureReason();
  assert.ok(!reason.includes("jsonsecret") && reason.includes("[redacted]"));
  fs.writeFileSync(paths.coreLogPath, "[error] request failed: Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghijklmnopqrstuvwxyz0123456789\n");
  reason = manager.startupFailureReason();
  assert.match(reason, /Bearer \[redacted\]/);
  assert.ok(!reason.includes("eyJhbGciOiJIUzI1NiJ9"));
  fs.writeFileSync(paths.coreLogPath, "failed to load config: " + "word ".repeat(400) + "\n");
  assert.equal(manager.startupFailureReason().length, 1200);
  // A failure older than the 32 KiB tail is not surfaced.
  fs.writeFileSync(paths.coreLogPath, "failed to load config: very old failure\n" + "x\n".repeat(20000) + "still running\n");
  assert.equal(manager.startupFailureReason(), "still running");
});

test("startup diagnostics only read the new tail and handle empty, truncated and rotated logs", (t) => {
  const { root } = fixture(t), file = path.join(root, "core.log");
  fs.writeFileSync(file, "failed to parse config: old attempt without newline");
  const before = fs.statSync(file);
  assert.equal(manager.startupFailureReason(file, before), null);
  fs.appendFileSync(file, "listen: address already in use\n");
  assert.equal(manager.startupFailureReason(file, before), "listen: address already in use");
  fs.writeFileSync(file, "short new failure\n");
  assert.equal(manager.startupFailureReason(file, before), "short new failure");
  fs.renameSync(file, file + ".old");
  const fresh = "failed to load config: current attempt after rotation with a different file identity";
  fs.writeFileSync(file, fresh);
  assert.equal(manager.startupFailureReason(file, before), fresh);
});

test("a new process exit cannot pick up the previous attempt's config error", { skip: process.platform === "win32" }, async (t) => {
  const { root } = fixture(t), previous = paths.coreLogPath;
  paths.binPath = path.join(root, "fake-core.cjs");
  paths.coreLogPath = path.join(root, "core.log");
  t.after(() => { paths.coreLogPath = previous; });
  fs.writeFileSync(paths.coreLogPath, "failed to load config: stale\n");
  fs.writeFileSync(paths.binPath, "#!/usr/bin/env node\nconsole.error('listen: address already in use');\nprocess.exit(1);\n", { mode: 0o755 });
  management.ping.mock.mockImplementation(async () => ({ reachable: false }));
  await assert.rejects(manager.start(), error => /address already in use/.test(error.message) && !/stale/.test(error.message));
});

test("core startup exit surfaces the core config reason and does not launch optional integrations", { skip: process.platform === "win32" }, async (t) => {
  const { root, warnings } = fixture(t), previous = paths.coreLogPath;
  paths.binPath = path.join(root, "fake-core.cjs");
  paths.coreLogPath = path.join(root, "core.log");
  t.after(() => { paths.coreLogPath = previous; });
  fs.writeFileSync(paths.binPath, [
    "#!/usr/bin/env node",
    "console.error('[error] [main.go:598] failed to load config: yaml: unmarshal errors:');",
    "console.error('  line 18: cannot unmarshal !!str `private-value` into int');",
    "process.exit(1);",
  ].join("\n") + "\n");
  fs.chmodSync(paths.binPath, 0o755);
  management.ping.mock.mockImplementation(async () => ({ reachable: false }));
  await assert.rejects(manager.start(), (error) => {
    assert.match(error.message, /^Core exited during startup — see /);
    assert.match(error.message, /failed to load config: yaml: unmarshal errors:\nline 18: cannot unmarshal !!str \[…\] into int/);
    assert.ok(!error.message.includes("private-value"));
    return true;
  });
  assert.equal(free.startEnabled.mock.callCount(), 0);
  assert.equal(bridge.startBridge.mock.callCount(), 0);
  assert.equal(fs.existsSync(paths.pidPath), false);
  assert.deepEqual(warnings, []);
});
