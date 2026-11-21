"use strict";
// cc-switch 09678477ec19947f1ea67966a49271a1dddd308c agy_account/keychain (MIT).
// Production remains gated until native Windows verification is available.
const path = require("node:path");
const { spawn } = require("node:child_process");
const { track, stopAndWait, closeChildren } = require("./agy-native-process");
const LIMIT = 2560;
const activeChildren = new Set();
const fail = code => Object.assign(new Error(code), { code });
const object = value => value && typeof value === "object" && !Array.isArray(value);
function encode(credential) {
  if (!object(credential) || !object(credential.token)) throw fail("AGY_WINDOWS_FORMAT");
  let raw = JSON.stringify(credential);
  if (Buffer.byteLength(raw) <= LIMIT) return raw;
  const slim = structuredClone(credential), jwt = slim.id_token;
  delete slim.id_token;
  if (!Object.hasOwn(slim, "id_token_email") && typeof jwt === "string") {
    try {
      const claims = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url"));
      if (typeof claims.email === "string" && claims.email && claims.email.length <= 320 && !/[\x00-\x1f\x7f]/.test(claims.email)) slim.id_token_email = claims.email;
    } catch {}
  }
  raw = JSON.stringify(slim);
  if (Buffer.byteLength(raw) > LIMIT) throw fail("AGY_WINDOWS_CREDENTIAL_TOO_LARGE");
  return raw;
}
function decode(raw) {
  if (typeof raw !== "string" || !raw || Buffer.byteLength(raw) > LIMIT) throw fail("AGY_WINDOWS_FORMAT");
  let value; try { value = JSON.parse(raw); } catch { throw fail("AGY_WINDOWS_FORMAT"); }
  if (!object(value) || !object(value.token)) throw fail("AGY_WINDOWS_FORMAT");
  return value;
}
function runNative(value, { spawnImpl = spawn, systemRoot = process.env.SystemRoot, children = activeChildren, timeoutMs = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!["read", "write", "protect"].includes(value.operation) || value.operation === "write" && typeof value.value !== "string" || value.operation === "protect" && !path.win32.isAbsolute(value.directory || "") || Buffer.byteLength(JSON.stringify(value)) > 16384) { reject(fail("AGY_WINDOWS_FORMAT")); return; }
    if (!systemRoot || !path.win32.isAbsolute(systemRoot)) { reject(fail("AGY_WINDOWS_UNAVAILABLE")); return; }
    const binary = path.win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const child = spawnImpl(binary, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "agy-windows-credentials.ps1")], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    track(child, children);
    let bytes = 0, chunks = [], done = false, failure;
    const finish = (error, result) => { if (done) return; done = true; clearTimeout(timer); error ? reject(error) : resolve(result); };
    const abort = error => { if (done || failure) return; failure = error; chunks = []; clearTimeout(timer); void stopAndWait(child); };
    const timer = setTimeout(() => abort(fail("AGY_WINDOWS_TIMEOUT")), timeoutMs);
    child.once("error", () => abort(fail("AGY_WINDOWS_UNAVAILABLE")));
    child.stdout.on("data", data => { if (failure) return; bytes += data.length; if (bytes > 16384) abort(fail("AGY_WINDOWS_FORMAT")); else chunks.push(data); });
    child.once("close", code => {
      if (failure) { finish(failure); return; }
      let result; try { result = JSON.parse(Buffer.concat(chunks).toString("utf8").replace(/^\uFEFF/, "")); } catch {}
      if (code !== 0 || result?.ok !== true) { finish(fail(["AGY_WINDOWS_CONFLICT", "AGY_WINDOWS_BUSY", "AGY_WINDOWS_WRITE_UNCERTAIN"].includes(result?.error) ? result.error : "AGY_WINDOWS_NATIVE_FAILED")); return; }
      if (value.operation === "read") {
        if (result.value === null) { finish(null, null); return; }
        if (typeof result.value !== "string") { finish(fail("AGY_WINDOWS_FORMAT")); return; }
        try { decode(result.value); finish(null, result.value); } catch (error) { finish(error); }
      } else finish(null);
    });
    child.stdin.on("error", () => {}); child.stdin.end(JSON.stringify(value) + "\n");
  });
}
function createAdapter({ platform = process.platform, verifiedNative = false, runner } = {}) {
  const children = new Set(), execute = runner || (value => runNative(value, { children }));
  const supported = platform === "win32" && verifiedNative === true;
  const guard = () => { if (!supported) throw fail("AGY_WINDOWS_UNVERIFIED"); };
  return { supported, encode, read: async () => { guard(); return execute({ operation: "read" }); }, write: async raw => { guard(); decode(raw); return execute({ operation: "write", value: raw }); }, replace: async (expected, raw) => { guard(); decode(raw); if (expected !== null) decode(expected); return execute({ operation: "write", expected, value: raw }); }, protect: async directory => { if (platform !== "win32") throw fail("AGY_WINDOWS_UNAVAILABLE"); return execute({ operation: "protect", directory }); }, close: () => closeChildren(children) };
}
module.exports = { encode, decode, createAdapter, runNative, LIMIT };
