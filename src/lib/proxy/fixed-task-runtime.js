"use strict";
// One private core process per model invocation. This process has one native
// group/key and one inference request, so its native executions belong to this
// invocation even when the core generates its own request identifiers.
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os"), http = require("node:http"), crypto = require("node:crypto"), { spawn } = require("node:child_process"), YAML = require("yaml");
const { isolatedConfig, readChat, select } = require("./fixed-task-core"), { subscribe } = require("./fixed-task-usage"), { sha256Hex } = require("./usage-record");
const children = new Set();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function stop(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise(resolve => child.once("exit", resolve)); child.kill("SIGTERM");
  await Promise.race([exited, pause(1500)]);
  if (child.exitCode === null && child.signalCode === null) { child.kill("SIGKILL"); await Promise.race([exited, pause(1000)]); }
  if (child.exitCode === null && child.signalCode === null) throw new Error("FIXED_TASK_CORE_STOP_FAILED");
}
async function freePort() {
  const reservation = http.createServer(); await new Promise((resolve, reject) => { reservation.once("error", reject); reservation.listen(0, "127.0.0.1", resolve); });
  const port = reservation.address().port; await new Promise(resolve => reservation.close(resolve)); return port;
}
async function runCall({ document, target, binary, body, signal, onUsage = () => {}, sessionId = null }) {
  signal?.throwIfAborted();
  if (typeof binary !== "string" || !path.isAbsolute(binary)) throw new Error("FIXED_TASK_CORE_REQUIRED");
  const stat = await fs.stat(binary); if (!stat.isFile()) throw new Error("FIXED_TASK_CORE_REQUIRED");
  const selected = select(document, target);
  if (!selected.nativeIndex) throw new Error("FIXED_TASK_NATIVE_IDENTITY_REQUIRED");
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-fixed-call-")), records = [];
  let child, subscription, result, failure;
  try {
    const port = await freePort(), managementKey = crypto.randomBytes(24).toString("hex"), clientKey = crypto.randomBytes(24).toString("hex");
    const authDirectory = path.join(directory, "auths"); await fs.mkdir(authDirectory, { mode: 0o700 });
    const isolated = isolatedConfig(document, target, { port, managementKey, clientKey, directory: authDirectory, sessionId });
    const file = path.join(directory, "config.yaml"); await fs.writeFile(file, YAML.stringify(isolated.config), { mode: 0o600 });
    child = spawn(binary, ["-config", file, "-local-model"], { cwd: directory, stdio: "ignore", windowsHide: true }); children.add(child);
    let spawnFailure; child.once("error", error => { spawnFailure = error; });
    const base = `http://127.0.0.1:${port}`;
    const request = (route, options = {}) => fetch(base + route, { ...options, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(1000)]) : AbortSignal.timeout(1000) });
    let ready = false;
    for (let i = 0; i < 100; i++) {
      signal?.throwIfAborted(); if (spawnFailure) throw new Error("FIXED_TASK_CORE_START_FAILED");
      if (child.exitCode !== null || child.signalCode !== null) throw new Error("FIXED_TASK_CORE_START_FAILED");
      try { if ((await request("/v1/models", { headers: { authorization: `Bearer ${clientKey}` } })).ok) { ready = true; break; } } catch { signal?.throwIfAborted(); }
      await pause(50);
    }
    if (!ready) throw new Error("FIXED_TASK_CORE_START_TIMEOUT");
    const nativeResponse = await request("/v8/management/config", { headers: { authorization: `Bearer ${managementKey}` } });
    if (!nativeResponse.ok) throw new Error("FIXED_TASK_CORE_CONFIG_UNAVAILABLE");
    const native = await nativeResponse.json(), groups = native["api-keys"]?.[target.section];
    if (!Array.isArray(groups) || groups.length !== 1 || groups[0].keys?.length !== 1 || groups[0].keys[0].auth_index !== selected.nativeIndex) throw new Error("FIXED_TASK_NATIVE_IDENTITY_MISMATCH");
    const startup = new AbortController(), cancelStartup = () => startup.abort(signal.reason);
    if (signal?.aborted) cancelStartup(); else signal?.addEventListener("abort", cancelStartup, { once: true });
    try { subscription = await subscribe({ port, token: managementKey, onRecord: row => { records.push(row); }, signal: startup.signal }); }
    finally { signal?.removeEventListener("abort", cancelStartup); }
    const started = process.hrtime.bigint(); let ttftMs = null;
    const elapsed = () => Number(process.hrtime.bigint() - started) / 1e6;
    try {
      const response = await fetch(base + "/v1/chat/completions", { method: "POST", headers: { authorization: `Bearer ${clientKey}`, "content-type": "application/json" }, body: JSON.stringify({ ...body, model: isolated.routeModel }), signal });
      const reply = await readChat(response, { signal, onFirst: () => { ttftMs = elapsed(); } });
      result = { reply, ttftMs, latencyMs: elapsed() };
    } catch (error) { failure = error; }
    // The private core has exactly one invocation. Collect its native receipt
    // before closing, including a cancellation/error receipt when emitted.
    for (let i = 0; i < 20 && records.length === 0; i++) await pause(25);
    const sourceHash = sha256Hex(selected.key["api-key"].trim());
    const identityVerified = records.length > 0 && records.every(row => row.auth_index === selected.nativeIndex && row.source_hash === sourceHash);
    for (const record of records) onUsage(record);
    if (failure) { failure.nativeRecords = records; failure.identityVerified = identityVerified; throw failure; }
    return { ...result, nativeRecords: records, identityVerified };
  } finally {
    subscription?.close();
    await stop(child);
    if (child) children.delete(child);
    // Retain a private recovery directory if the started core cannot be stopped;
    // deleting its config while it is alive would make ownership unverifiable.
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) await fs.rm(directory, { recursive: true, force: true });
  }
}
async function stopAll() { await Promise.allSettled([...children].map(stop)); }
module.exports = { runCall, stopAll };
