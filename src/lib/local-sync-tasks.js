"use strict";
const crypto = require("node:crypto");

// HTTP callers may stop waiting without ending the scan holding sync.lock.
// Only explicit cancellation, account revocation or server shutdown abort it.
function createLocalSyncTasks({ run, now = Date.now, maxTasks = 24 } = {}) {
  const tasks = new Map();
  function prune() {
    for (const [id, task] of tasks) {
      if (task.phase !== "running" && (tasks.size >= maxTasks || now() - task.finishedAt > 600000)) tasks.delete(id);
    }
  }
  function start(env, options, scope) {
    prune();
    const key = crypto.createHash("sha256").update(JSON.stringify([env, options, scope])).digest("hex");
    for (const task of tasks.values()) if (task.phase === "running" && task.key === key) return task;
    if ([...tasks.values()].filter(task => task.phase === "running").length >= 4) {
      throw Object.assign(new Error("Local sync is busy; wait for the running scan"), { code: "SYNC_BUSY", status: 503 });
    }
    const task = { id: crypto.randomUUID(), key, phase: "running", startedAt: now(), scope,
      cloud: Boolean(env.TOKENTRACKER_DEVICE_TOKEN), controller: new AbortController() };
    tasks.set(task.id, task);
    task.done = Promise.resolve().then(() => run({ ...env, TOKENTRACKER_LOCAL_SYNC_ATTEMPT_ID: task.id }, { ...options, signal: task.controller.signal })).then(result => {
      if (task.controller.signal.aborted) throw Object.assign(new Error("Local sync canceled"), { code: "LOCAL_SYNC_CANCELED", status: 409 });
      task.phase = "complete"; task.result = result; return result;
    }).catch(error => { task.phase = task.controller.signal.aborted ? "canceled" : "failed"; task.error = error; throw error;
    }).finally(() => { task.finishedAt = now(); });
    // A caller timing out must not leave a later rejection unobserved.
    task.done.catch(() => {});
    return task;
  }
  function status(id) {
    prune();
    const task = tasks.get(id);
    if (!task) return null;
    return { id, phase: task.phase, running: task.phase === "running", startedAt: task.startedAt,
      finishedAt: task.finishedAt ?? null, ok: !["failed", "canceled"].includes(task.phase),
      code: task.phase === "failed" ? task.error?.code || "SYNC_FAILED" : task.phase === "canceled" ? "LOCAL_SYNC_CANCELED" : task.result?.code ?? null,
      ...(["failed", "canceled"].includes(task.phase) ? { error: task.phase === "canceled" ? "Local sync canceled" : "Local sync did not complete" } : {}) };
  }
  function cancel(id) {
    const task = tasks.get(id);
    if (!task) return null;
    task.controller.abort(); return status(id);
  }
  function revokeCloud() { for (const task of tasks.values()) if (task.cloud && task.phase === "running") task.controller.abort(); }
  async function close() { for (const task of tasks.values()) if (task.phase === "running") task.controller.abort(); await Promise.allSettled([...tasks.values()].map(task => task.done)); }
  async function wait(task, waitMs = 120000) {
    let timer;
    try { return await Promise.race([task.done.then(result => ({ running: false, result })),
      new Promise(resolve => { timer = setTimeout(() => resolve({ running: true, taskId: task.id }), waitMs); })]);
    } finally { clearTimeout(timer); }
  }
  return { start, status, cancel, revokeCloud, close, wait };
}
module.exports = { createLocalSyncTasks };
