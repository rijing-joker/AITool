"use strict";
// Initialization can scan/copy large histories. Run it off the HTTP event loop
// while using the same existing file locks, opt-in upload gates and repairs.
const path = require("node:path"), fs = require("node:fs");
async function initialize({ trackerDir, binDir, sync }) {
  const warnings = [];
  try { const accounts = require("../lib/provider-switch/claude-accounts").manager(); if (fs.existsSync(path.join(accounts.runtime.root, "switch-journal.json"))) await accounts.recover(); }
  catch { warnings.push("Claude account switch needs recovery. Open Provider Switch → Claude accounts."); }
  if (!fs.existsSync(path.join(trackerDir, "cursors.json"))) {
    process.stdout.write("First time? Setting up Token Tracker...\n\n");
    await require("./init").cmdInit(["--yes"]);
    if (!fs.existsSync(path.join(trackerDir, "cursors.json"))) throw new Error("Initial tracker setup did not complete");
  }
  try {
    const init = require("./init");
    await init.installLocalTrackerApp({ appDir: path.join(trackerDir, "app") });
    const repair = await init.repairRuntimeIntegrations({ trackerDir, binDir, safeMode: true });
    for (const warning of repair?.warnings || []) warnings.push(`Runtime integration repair warning (${warning.integration}): ${warning.error}`);
  } catch (error) { warnings.push(`Runtime refresh warning: ${error.message}`); }
  require("../lib/proxy/usage-bridge").repairUsageHistory();
  if (sync) { process.stdout.write("Syncing local data...\n"); await require("./sync").cmdSync(["--auto"]); process.stdout.write("Sync done.\n"); }
  return { warnings };
}
async function runInitialization(data, { workerFactory = (file, options) => new (require("node:worker_threads").Worker)(file, options) } = {}) {
  return new Promise((resolve, reject) => {
    const worker = workerFactory(__filename, { workerData: data });
    let result;
    worker.on("message", value => { result = value; });
    worker.on("error", reject);
    worker.on("exit", code => { if (code !== 0 || !result?.ok) reject(new Error(result?.error || `Initialization exited with ${code}`)); else resolve(result); });
  });
}
const { isMainThread, parentPort, workerData } = require("node:worker_threads");
if (!isMainThread && workerData?.trackerDir) initialize(workerData).then(value => parentPort.postMessage({ ok: true, ...value }), error => parentPort.postMessage({ ok: false, error: error.message }));
module.exports = { initialize, runInitialization };
