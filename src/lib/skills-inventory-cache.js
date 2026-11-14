"use strict";
const { Worker } = require("node:worker_threads");
const crypto = require("node:crypto");
const path = require("node:path");
let cache, pending, generation = 0;
let environment = "";
let pendingGeneration;
function invalidate() { cache = null; generation++; }
async function read({ force = false } = {}) {
  const key = crypto.createHash("sha256").update(JSON.stringify(process.env)).digest("hex");
  if (key !== environment) { environment = key; invalidate(); }
  if (!force && cache && Date.now() - cache.scannedAt < 5000) return { ...cache, cached: true };
  if (pending) {
    const started = pendingGeneration, result = await pending;
    return started === generation ? result : read({ force: true });
  }
  const current = generation;
  pendingGeneration = current;
  pending = new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "skills-inventory-worker.js"));
    const timeout = setTimeout(() => { void worker.terminate(); reject(new Error("Skill inventory scan timed out; refresh to retry")); }, 30000);
    worker.once("message", result => {
      clearTimeout(timeout);
      if (result.error) { reject(new Error(result.error)); return; }
      const snapshot = { ...result, scannedAt: Date.now(), revision: crypto.createHash("sha256").update(JSON.stringify(result)).digest("hex") };
      if (generation === current) cache = snapshot;
      resolve(snapshot);
    });
    worker.once("error", error => { clearTimeout(timeout); reject(error); });
    worker.once("exit", code => { if (code) { clearTimeout(timeout); reject(new Error("Skill inventory worker stopped")); } });
  }).finally(() => { pending = null; });
  const result = await pending;
  return current === generation ? result : read({ force: true });
}
module.exports = { read, invalidate };
