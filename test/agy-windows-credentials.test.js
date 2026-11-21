"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict");
const { EventEmitter } = require("node:events"), { PassThrough } = require("node:stream");
const windows = require("../src/lib/provider-switch/agy-windows-credentials");
test("Windows credentials preserve native bare JSON and slim only an oversized ID token within UTF-8 limits", () => {
  const credential = { token: { access_token: "fixture-access", refresh_token: "fixture-refresh", expiry: "2099-01-01T00:00:00Z" }, auth_method: "consumer", writer_id: "native-fixture" };
  assert.deepEqual(windows.decode(windows.encode(credential)), credential); assert.equal(windows.encode(credential).startsWith("go-keyring-base64:"), false);
  const idToken = "h." + Buffer.from(JSON.stringify({ sub: "fixture-user", email: "fixture@example.test", padding: "x".repeat(3000) })).toString("base64url") + ".s";
  const slim = windows.decode(windows.encode({ ...credential, id_token: idToken })); assert.equal(slim.id_token, undefined); assert.equal(slim.id_token_email, "fixture@example.test"); assert.deepEqual(slim.token, credential.token);
  assert.throws(() => windows.encode({ token: { refresh_token: "令".repeat(1000) } }), { code: "AGY_WINDOWS_CREDENTIAL_TOO_LARGE" });
  assert.throws(() => windows.decode("go-keyring-base64:fixture"), { code: "AGY_WINDOWS_FORMAT" });
});
test("unverified platforms never invoke the native credential backend", async () => {
  let calls = 0; const runner = async () => { calls++; };
  for (const platform of ["linux", "darwin", "win32"]) { const adapter = windows.createAdapter({ platform, runner }); assert.equal(adapter.supported, false); await assert.rejects(adapter.read(), { code: "AGY_WINDOWS_UNVERIFIED" }); }
  assert.equal(calls, 0);
});
test("Windows native bridge receives credentials through stdin and discards native diagnostic bodies", async () => {
  const raw = windows.encode({ token: { access_token: "fixture-private-access", refresh_token: "fixture-private-refresh" } });
  let input, args;
  const spawnImpl = (binary, argv, options) => {
    assert.match(binary, /System32\\WindowsPowerShell/); args = argv; assert.deepEqual(options.stdio, ["pipe", "pipe", "ignore"]);
    const child = new EventEmitter(); child.stdout = new PassThrough(); child.stdin = new PassThrough(); child.kill = () => {};
    child.stdin.on("data", data => { input = JSON.parse(String(data)); }); child.stdin.on("finish", () => { child.stdout.write(JSON.stringify({ ok: true })); child.emit("close", 0); }); return child;
  };
  await windows.runNative({ operation: "write", value: raw }, { systemRoot: "C:\\Windows", spawnImpl }); assert.equal(input.value, raw); assert.equal(args.join(" ").includes("fixture-private"), false);
  const adapter = windows.createAdapter({ platform: "win32", verifiedNative: true, runner: async () => null }); assert.equal(await adapter.read(), null);
});
