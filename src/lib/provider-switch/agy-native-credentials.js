"use strict";
// Platform-specific native encoding remains independent of the saved store.
const { execFile, spawn } = require("node:child_process");
const windows = require("./agy-windows-credentials");
const { track, stopAndWait, closeChildren } = require("./agy-native-process");
const fail = code => Object.assign(new Error(code), { code });
const encodeMac = value => "go-keyring-base64:" + Buffer.from(JSON.stringify(value)).toString("base64");
function decode(raw) {
  if (typeof raw !== "string" || !raw || Buffer.byteLength(raw) > 65536) throw fail("AGY_NATIVE_FORMAT");
  try {
    const value = JSON.parse(raw.startsWith("go-keyring-base64:") ? Buffer.from(raw.slice(18), "base64").toString("utf8") : raw);
    if (!value || typeof value !== "object" || Array.isArray(value) || !value.token || typeof value.token !== "object" || Array.isArray(value.token)) throw fail("AGY_NATIVE_FORMAT");
    return value;
  } catch { throw fail("AGY_NATIVE_FORMAT"); }
}
function macBackend({ exec = execFile, spawnImpl = spawn, timeoutMs = 10000 } = {}) {
  const children = new Set();
  return {
    read: () => new Promise((resolve, reject) => { const child = exec("/usr/bin/security", ["find-generic-password", "-s", "gemini", "-a", "antigravity", "-w"], { timeout: 10000, maxBuffer: 65536 }, (error, stdout) => error?.code === 44 ? resolve(null) : error ? reject(fail("AGY_NATIVE_READ")) : resolve(stdout.trimEnd())); track(child, children); }),
    write: raw => new Promise((resolve, reject) => {
      const line = `add-generic-password -U -s gemini -a antigravity -w "${raw}"\n`;
      if (!/^[\w+/:=-]+$/.test(raw) || line.length > 4000) return reject(fail("AGY_NATIVE_CREDENTIAL_TOO_LARGE"));
      const child = spawnImpl("/usr/bin/security", ["-i"], { stdio: ["pipe", "ignore", "pipe"] });
      track(child, children);
      let diagnostic = false, done = false, failure;
      const finish = error => { if (done) return; done = true; clearTimeout(timer); error ? reject(error) : resolve(); };
      const abort = error => { if (done || failure) return; failure = error; clearTimeout(timer); void stopAndWait(child); };
      const timer = setTimeout(() => abort(fail("AGY_NATIVE_TIMEOUT")), timeoutMs);
      child.stderr.on("data", () => { diagnostic = true; });
      child.once("error", () => abort(fail("AGY_NATIVE_WRITE")));
      child.once("close", code => finish(failure || (code || diagnostic ? fail("AGY_NATIVE_WRITE") : null)));
      child.stdin.on("error", () => {}); child.stdin.end(line);
    }),
    close: () => closeChildren(children),
  };
}
function createAdapter({ platform = process.platform, verifiedWindows = false, windowsRunner, macOptions } = {}) {
  if (platform === "win32") {
    const adapter = windows.createAdapter({ platform, verifiedNative: verifiedWindows, ...(windowsRunner ? { runner: windowsRunner } : {}) });
    return { ...adapter, decode: windows.decode, platform, backend: "windows-credential-manager", loginSupported: adapter.supported, reason: adapter.supported ? null : "AGY_WINDOWS_UNVERIFIED" };
  }
  if (platform === "darwin") return { ...macBackend(macOptions), platform, backend: "macos-keychain", supported: true, loginSupported: true, encode: encodeMac, decode, reason: null };
  const unsupported = async () => { throw fail("AGY_NATIVE_UNSUPPORTED"); };
  return { platform, backend: null, supported: false, loginSupported: false, reason: "AGY_NATIVE_UNSUPPORTED", encode: encodeMac, decode, read: unsupported, write: unsupported };
}
module.exports = { createAdapter, macBackend, encodeMac, decode };
