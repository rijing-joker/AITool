"use strict";
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto"), { fork, execFile } = require("node:child_process");
const { withFileLock, writeFileAtomic } = require("../fs"), { select } = require("./fixed-task-core"), protocol = require("./fixed-task-protocol"), { sha256Hex } = require("./usage-record");
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const safeError = code => Object.assign(new Error(code), { code });
const pick = (value, keys) => Object.fromEntries(keys.filter(key => value?.[key] !== undefined).map(key => [key, value[key]]));
const CALL_FIELDS = ["callId", "taskId", "task", "repeat", "turn", "startedAt", "finishedAt", "requestedModel", "responseModel", "attribution", "outputTokens", "ttftMs", "latencyMs", "decodeTps", "timingSource", "usageKnown", "failed", "canceled", "error", "httpStatus", "finishReason", "costUsd", "costStatus"];
function storedState(value) {
  const job = pick(value, ["version", "id", "ownerPid", "ownerInstance", "phase", "createdAt", "startedAt", "finishedAt", "coreVersion", "protocolVersion", "repeats", "timeoutMs", "maxCalls", "completedCalls", "error"]);
  job.target = pick(value.target, ["section", "groupIndex", "keyIndex", "model"]); job.source = pick(value.source, ["label", "hash", "reference"]);
  job.calls = value.calls.map(call => ({ ...pick(call, CALL_FIELDS), nativeExecutions: (Array.isArray(call.nativeExecutions) ? call.nativeExecutions : []).slice(0, 32).map(row => pick(row, ["executionId", "requestId", "sourceHash", "provider", "failed", "canceled", "failureStatus"])) }));
  job.results = value.results.map(row => pick(row, ["taskId", "task", "repeat", "status", "toolMatched", "answerMatched", "reason"]));
  if (value.activeCall) job.activeCall = pick(value.activeCall, ["callId", "taskId", "startedAt"]);
  return job;
}
function createService(options = {}) {
  const root = options.root || path.join(require("./paths").proxyRoot, "fixed-tasks"), instance = crypto.randomUUID();
  const previews = new Map(), queued = [], jobs = new Map(); let pumping = null, closed = false, active = null, retry = null, preparing = 0;
  const writes = new Map();
  const getNative = options.getNative || (async () => require("./management").request("GET", "/v8/management/config", { timeoutMs: 5000 }));
  const binary = () => options.binary || process.env.AITOOL_CORE_BIN || require("./paths").binPath;
  const version = options.getVersion || (() => new Promise(resolve => execFile(binary(), ["-h"], { timeout: 5000, maxBuffer: 64 * 1024, windowsHide: true }, (_error, stdout) => resolve(String(stdout || "").match(/CLIProxyAPI Version:\s*(\d+\.\d+\.\d+)/)?.[1] || null))));
  const file = id => { if (!UUID.test(id)) throw safeError("FIXED_TASK_INVALID_ID"); return path.join(root, id + ".json"); };
  async function write(job) {
    const { id } = job;
    const body = JSON.stringify(job) + "\n";
    const previous = writes.get(id) || Promise.resolve();
    const pending = previous.catch(() => {}).then(async () => {
      await fs.mkdir(root, { recursive: true, mode: 0o700 });
      await writeFileAtomic(file(id), body, { mode: 0o600 });
    });
    writes.set(id, pending);
    try { await pending; }
    finally { if (writes.get(id) === pending) writes.delete(id); }
  }
  async function read(id) {
    const target = file(id); let stat; try { stat = await fs.lstat(target); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256 * 1024) throw safeError("FIXED_TASK_STATE_UNAVAILABLE");
    const job = JSON.parse(await fs.readFile(target, "utf8"));
    if (job.id !== id || job.version !== 1 || !Number.isSafeInteger(job.ownerPid) || job.ownerPid <= 0 || !Number.isFinite(Date.parse(job.createdAt)) || !Array.isArray(job.calls) || job.calls.length > 18 || !Array.isArray(job.results) || job.results.length > 12) throw safeError("FIXED_TASK_STATE_UNAVAILABLE"); return storedState(job);
  }
  async function scan() {
    let names; try { names = (await fs.readdir(root)).filter(name => UUID.test(name.slice(0, -5)) && name.endsWith(".json")); } catch (error) { if (error.code === "ENOENT") return []; throw error; }
    if (names.length > 128) throw safeError("FIXED_TASK_HISTORY_LIMIT");
    const rows = [];
    for (const name of names) {
      const job = await read(name.slice(0, -5)); if (!job) continue;
      if (["queued", "running"].includes(job.phase) && job.ownerPid !== process.pid) {
        let alive = true; try { process.kill(job.ownerPid, 0); } catch (error) { alive = error.code !== "ESRCH"; }
        if (!alive) { job.phase = "interrupted"; job.finishedAt = new Date().toISOString(); job.error = "FIXED_TASK_SERVER_RESTARTED"; await write(job); }
      }
      const { ownerPid, ownerInstance, ...publicJob } = job; rows.push(publicJob);
    }
    return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async function list() { return (await scan()).slice(0, 24); }
  async function prepare(target) {
    if (closed) throw safeError("FIXED_TASK_SERVICE_CLOSED");
    for (const [id, value] of previews) if (value.expiresAt <= Date.now()) previews.delete(id);
    if (previews.size + preparing >= 8) throw safeError("FIXED_TASK_PREVIEW_LIMIT");
    preparing++;
    try {
    const native = await getNative(); if (!native.ok || !/^"[^"\r\n]+"$/.test(native.etag || "")) throw safeError("PROXY_CONFIG_REVISION_REQUIRED");
    if (target?.revision !== undefined && target.revision !== native.etag) throw safeError("FIXED_TASK_TARGET_CHANGED");
    target = { section: target?.section, groupIndex: target?.groupIndex, keyIndex: target?.keyIndex, model: target?.model };
    const selected = select(native.data, target), coreVersion = await version();
    if (!coreVersion || coreVersion.split(".").map(Number).reduce((valid, value, index) => valid === 0 ? Math.sign(value - [8, 0, 76][index]) : valid, 0) < 0) throw safeError("FIXED_TASK_CORE_UPDATE_REQUIRED");
    if (!selected.nativeIndex) throw safeError("FIXED_TASK_NATIVE_IDENTITY_REQUIRED");
    const id = crypto.randomUUID(), expiresAt = Date.now() + 300000, sourceHash = sha256Hex(selected.key["api-key"].trim());
    const identity = sha256Hex(JSON.stringify([target, selected.group, selected.key]));
    const summary = { id, expiresAt, target: { section: target.section, groupIndex: target.groupIndex, keyIndex: target.keyIndex, model: target.model }, coreVersion,
      source: { label: String(selected.group.name || target.section).slice(0, 512), hash: sourceHash, reference: sha256Hex(selected.nativeIndex).slice(0, 8) },
      ...protocol.summary(), isolated: true, maxRepeats: 3, maxTimeoutMs: 60000, costKnown: false };
    if (closed) throw safeError("FIXED_TASK_SERVICE_CLOSED");
    previews.set(id, { summary, identity, etag: native.etag, expiresAt }); return summary;
    } finally { preparing--; }
  }
  async function start({ previewId, repeats = 1, timeoutMs = 15000 }) {
    if (closed) throw safeError("FIXED_TASK_SERVICE_CLOSED");
    const preview = previews.get(previewId);
    if (!preview || preview.expiresAt <= Date.now()) throw safeError("FIXED_TASK_PREVIEW_EXPIRED");
    if (preview.inUse) throw safeError("FIXED_TASK_PREVIEW_USED");
    if (!Number.isInteger(repeats) || repeats < 1 || repeats > 3 || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) throw safeError("FIXED_TASK_INVALID_OPTIONS");
    preview.inUse = true;
    let job;
    try { await fs.mkdir(root, { recursive: true, mode: 0o700 });
    job = await withFileLock(path.join(root, "inventory"), async () => {
      const rows = await scan(); if (rows.filter(row => ["queued", "running"].includes(row.phase)).length >= 4) throw safeError("FIXED_TASK_QUEUE_FULL");
      if (closed) throw safeError("FIXED_TASK_SERVICE_CLOSED");
      const id = crypto.randomUUID(), state = { version: 1, id, ownerPid: process.pid, ownerInstance: instance, phase: "queued", createdAt: new Date().toISOString(), startedAt: null, finishedAt: null,
        target: preview.summary.target, source: preview.summary.source, coreVersion: preview.summary.coreVersion, protocolVersion: protocol.VERSION, repeats, timeoutMs,
        maxCalls: protocol.summary().max_calls_per_repeat * repeats, completedCalls: 0, calls: [], results: [], error: null };
      await write(state);
      // Retain 20 completed histories in addition to current queued/running jobs.
      for (const old of rows.filter(row => !["queued", "running"].includes(row.phase)).slice(20)) await fs.rm(file(old.id), { force: true });
      return state;
    }); } catch (error) { preview.inUse = false; throw error; }
    previews.delete(previewId);
    if (closed) { job.phase = "canceled"; job.finishedAt = new Date().toISOString(); await write(job); return publicState(job); }
    jobs.set(job.id, job); queued.push({ job, preview }); void pump(); return publicState(job);
  }
  const publicState = job => { const { ownerPid, ownerInstance, ...state } = job; return structuredClone(state); };
  async function execute(item) {
    const { job, preview } = item;
    if (job.phase !== "queued" || closed) return;
    const native = await getNative(), selected = native.ok ? select(native.data, job.target) : null;
    if (closed || job.phase !== "queued") return;
    if (!selected || native.etag !== preview.etag || sha256Hex(JSON.stringify([job.target, selected.group, selected.key])) !== preview.identity) throw safeError("FIXED_TASK_TARGET_CHANGED");
    job.phase = "running"; job.startedAt = new Date().toISOString(); await write(job);
    if (job.phase !== "running") return;
    if (closed) { job.phase = "canceled"; job.finishedAt = new Date().toISOString(); await write(job); return; }
    const child = (options.fork || fork)(path.join(__dirname, "fixed-task-worker.js"), [], { stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true });
    let pending = Promise.resolve(), completed = false; const nativeRows = new Map();
    active = { id: job.id, child, done: null };
    active.done = new Promise(resolve => {
      child.on("message", message => {
        pending = pending.then(async () => {
          if (message.event === "usage") {
            const row = require("./fixed-task-usage").sanitize(message.record); if (!row) return;
            const rows = nativeRows.get(message.callId) || []; if (rows.some(value => value.execution_id === row.execution_id)) return; rows.push(row); nativeRows.set(message.callId, rows);
            (options.onUsage || (value => require("./usage-bridge").handleUsagePayload(JSON.stringify(value))))({ ...row, fixed_task_id: job.id, fixed_task_call_id: message.callId });
          } else if (message.event === "call-start") { job.activeCall = { callId: message.callId, taskId: message.taskId, startedAt: message.startedAt }; }
          else if (message.event === "call-done") {
            const rows = nativeRows.get(message.fact.callId) || [];
            const snapshot = await (options.getPricing || (() => require("./pricing").getPricingSnapshot(options.pricingPath || require("./paths").pricingPath)))();
            const estimates = rows.map(row => require("./request-cost").estimateRecordCost(snapshot.models, row, { revision: snapshot.revision ?? snapshot.fetchedAt, fetchedAt: snapshot.fetchedAt }));
            const known = estimates.length > 0 && estimates.every(value => value.costUsd !== null);
            job.calls.push({ ...message.fact, costUsd: known ? estimates.reduce((sum, value) => sum + value.costUsd, 0) : null, costStatus: known ? "estimated" : "unknown" });
            job.completedCalls = message.completed; delete job.activeCall;
          } else if (message.event === "task-done") job.results.push(message.result);
          else if (message.event === "done" || message.event === "fatal") { completed = true; job.phase = message.event === "fatal" || job.error ? "failed" : message.canceled ? "canceled" : "completed"; job.finishedAt = new Date().toISOString(); job.error ||= message.error || null; delete job.activeCall; }
          await write(job);
        }).catch(() => { job.error = "FIXED_TASK_STATE_WRITE_FAILED"; if (child.connected) child.send({ event: "cancel" }, () => {}); });
      });
      child.once("error", () => { job.error = "FIXED_TASK_WORKER_FAILED"; });
      child.once("exit", () => { pending.finally(async () => { if (!completed) { job.phase = closed ? "canceled" : "interrupted"; job.finishedAt = new Date().toISOString(); job.error ||= "FIXED_TASK_WORKER_INTERRUPTED"; await write(job).catch(() => {}); } if (active?.child === child) active = null; resolve(); }); });
    });
    child.send({ event: "start", spec: { document: native.data, target: job.target, binary: binary(), repeats: job.repeats, timeoutMs: job.timeoutMs } }); await active.done;
  }
  async function pump() {
    if (pumping || closed) return;
    pumping = (async () => {
      while (queued.length && !closed) {
        const item = queued[0];
        try { await withFileLock(path.join(root, "active"), () => execute(item), { timeoutMs: 250, retryMs: 25 }); }
        catch (error) {
          if (closed) break;
          if (item.job.phase !== "canceled") {
            if (error.message.startsWith("Timed out waiting to update file:")) { retry = setTimeout(() => { retry = null; void pump(); }, 1000); retry.unref?.(); break; }
            item.job.phase = "failed"; item.job.error = error.code === "FIXED_TASK_TARGET_CHANGED" ? error.code : "FIXED_TASK_START_FAILED"; item.job.finishedAt = new Date().toISOString(); await write(item.job);
          }
        }
        queued.shift(); jobs.delete(item.job.id);
      }
    })().finally(() => { pumping = null; }); return pumping;
  }
  async function cancel(id) {
    const job = jobs.get(id);
    if (!job) { const saved = await read(id); if (!saved) throw safeError("FIXED_TASK_NOT_FOUND"); if (["queued", "running"].includes(saved.phase)) throw safeError("FIXED_TASK_OTHER_SERVER"); return publicState(saved); }
    if (!["queued", "running"].includes(job.phase)) return publicState(job);
    if (active?.id === id && active.child.connected) active.child.send({ event: "cancel" });
    else { job.phase = "canceled"; job.finishedAt = new Date().toISOString(); await write(job); }
    return publicState(job);
  }
  async function close() {
    closed = true; clearTimeout(retry); previews.clear();
    for (const item of queued) if (item.job.phase === "queued") { item.job.phase = "canceled"; item.job.finishedAt = new Date().toISOString(); await write(item.job); }
    if (active?.child.connected) active.child.send({ event: "cancel" });
    const current = active; if (current) { await Promise.race([current.done, new Promise(resolve => { const timer = setTimeout(resolve, 8000); timer.unref?.(); })]); if (current.child.connected) current.child.disconnect(); }
    if (pumping && !active) await pumping;
  }
  return { prepare, start, list, async get(id) { const job = await read(id); if (!job) throw safeError("FIXED_TASK_NOT_FOUND"); return publicState(job); }, cancel, close, isClosed: () => closed };
}
let service; const getService = () => service ||= createService();
module.exports = { createService, getService, currentService: () => service };
