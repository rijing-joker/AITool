"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict");
const { EventEmitter } = require("node:events"), { PassThrough } = require("node:stream");
const { setTimeout: delay } = require("node:timers/promises");
const { runNative } = require("../src/lib/provider-switch/agy-windows-credentials");
const { macBackend, encodeMac } = require("../src/lib/provider-switch/agy-native-credentials");
const { closeChildren } = require("../src/lib/provider-switch/agy-native-process");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { track, stopAndWait } = require("../src/lib/provider-switch/agy-native-process");
function helper() {
  const child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.signals = []; child.kill = signal => { child.signals.push(signal || "SIGTERM"); return true; };
  return child;
}
test("Windows timeout retains the operation and shutdown ownership until the helper closes", async t => {
  const child = helper(), children = new Set(); t.after(() => child.emit("close", 1));
  let settled = false, shutdown = false;
  const request = runNative({ operation: "write", value: '{"token":{}}' }, { spawnImpl: () => child, systemRoot: "C:\\Windows", children, timeoutMs: 10 });
  const rejected = assert.rejects(request, { code: "AGY_WINDOWS_TIMEOUT" }).then(() => { settled = true; });
  await delay(25); assert.equal(settled, false); assert.equal(children.size, 1); assert.deepEqual(child.signals, ["SIGTERM"]);
  const closed = closeChildren(children).then(() => { shutdown = true; });
  await delay(10); assert.equal(shutdown, false);
  // A late success body cannot clear an uncertain write before process exit.
  child.stdout.write('{"ok":true}'); assert.equal(settled, false);
  child.emit("close", 0); await Promise.all([rejected, closed]);
  assert.equal(children.size, 0); assert.equal(shutdown, true);
});
test("Windows output overflow remains bounded and waits for helper exit before rejecting", async t => {
  const child = helper(); t.after(() => child.emit("close", 1)); let settled = false;
  const rejected = assert.rejects(runNative({ operation: "read" }, { spawnImpl: () => child, systemRoot: "C:\\Windows" }), { code: "AGY_WINDOWS_FORMAT" }).then(() => { settled = true; });
  child.stdout.write(Buffer.alloc(16385)); child.stdout.write(Buffer.alloc(16385));
  await delay(10); assert.equal(settled, false); assert.equal(child.signals.length, 1);
  child.emit("close", 1); await rejected;
});
test("macOS write timeout and manager shutdown wait for an acknowledged helper exit", async t => {
  const child = helper(); t.after(() => child.emit("close", 1));
  const backend = macBackend({ spawnImpl: () => child, timeoutMs: 10 }); let settled = false, shutdown = false;
  const rejected = assert.rejects(backend.write(encodeMac({ token: { access_token: "fixture" } })), { code: "AGY_NATIVE_TIMEOUT" }).then(() => { settled = true; });
  await delay(25); assert.equal(settled, false); assert.deepEqual(child.signals, ["SIGTERM"]);
  const closed = backend.close().then(() => { shutdown = true; }); await delay(10); assert.equal(shutdown, false);
  child.emit("close", 0); await Promise.all([rejected, closed]); assert.equal(shutdown, true);
});
test("host helper escalation waits for close and leaves no owned PID", async t => {
  const child = spawn(process.execPath, ["-e", 'process.on("SIGTERM",()=>{});setInterval(()=>{},1000);process.stdout.write("ready");'], { stdio: ["ignore", "pipe", "ignore"] });
  const children = new Set(); track(child, children); t.after(() => stopAndWait(child));
  await once(child.stdout, "data");
  await stopAndWait(child);
  assert.equal(child.signalCode, "SIGKILL"); assert.equal(children.size, 0);
  assert.throws(() => process.kill(child.pid, 0), { code: "ESRCH" });
});
