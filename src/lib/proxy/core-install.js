// Background "获取 / 更新" task for the CLIProxyAPI core binary — the HTTP
// port of EasyCLIProxyAPI's VersionManagementPage install flow (its Rust
// install_core_version + CoreInstallTask). One task at a time; the snapshot is
// polled by the dashboard at GET /api/proxy/install while the progress dialog
// is open. Flow mirrors the GUI: resolve the latest release (GitCode mirror
// first), download/verify/extract while the proxy runs, then stop it briefly,
// install and restart. Keep the old installation until startup succeeds.

const paths = require("./paths");

function isAbort(error) {
  return error?.name === "AbortError" || error?.code === "ABORT_ERR";
}

function createCoreInstallService({ manager, bridge, fetchCoreModule }) {
  let task = null;
  let controller = null;

  const snapshot = () => (task ? { ...task, result: task.result ? { ...task.result } : null } : null);

  function applyProgress(event = {}) {
    if (!task) return;
    if (event.phase !== undefined) task.phase = event.phase;
    if (event.source !== undefined) task.source = event.source;
    if (event.message !== undefined) task.message = event.message;
    if (event.downloaded !== undefined) task.downloaded = event.downloaded;
    if (event.total !== undefined) task.total = event.total;
    if (task.phase === "complete") task.percent = 100;
    else if (task.total) task.percent = Math.min(100, (task.downloaded / task.total) * 100);
    else task.percent = null;
  }

  async function coreRunning() {
    // Identity-verified: a recycled PID holding the pid file must not pause
    // installs (or count as "running") when our core is actually down.
    return manager.managedCoreAlive(manager.readPid());
  }

  // The task stays active until the proxy is usable again. A restart failure
  // must leave the dialog open with an error, rather than a success toast.
  async function restartCoreAfterInstall(terminalPhase) {
    applyProgress({ phase: "restarting" });
    try {
      await manager.start();
      bridge.startBridge();
      applyProgress({ phase: terminalPhase });
      return true;
    } catch (error) {
      const message = `automatic core restart failed: ${error?.message || error}`;
      task.error = task.error ? `${task.error}; ${message}` : message;
      applyProgress({ phase: "failed" });
      return false;
    }
  }

  async function run(signal, force) {
    let stoppedForInstall = false;
    let previousInstallation = null;
    let staged = null;
    try {
      await coreRunning();
      const release = await fetchCoreModule.resolveRelease({ signal });
      signal.throwIfAborted();
      // Same or newer installed version skips the install; an unparseable
      // one (local build) still installs on request — never a silent
      // downgrade.
      const comparison = !force && manager.binaryExists()
        ? fetchCoreModule.compareCoreVersions(release.version, fetchCoreModule.installedVersion())
        : null;
      if (comparison !== null && comparison <= 0) {
        task.result = { skipped: true, version: release.version, path: paths.binPath, source: "already-installed" };
        applyProgress({ phase: "complete" });
      } else {
        staged = await fetchCoreModule.stageCoreRelease(release, { signal, onProgress: applyProgress });
        signal.throwIfAborted();
        const wasRunning = await coreRunning();
        signal.throwIfAborted();
        // Cancellation is safe during staging. Once replacement starts, finish
        // or roll back before allowing another lifecycle operation.
        task.cancellable = false;
        if (wasRunning) {
          applyProgress({ phase: "stopping" });
          // Keep collecting the final requests while the core drains. Never
          // replace a binary while stop failed; restore service on failure.
          stoppedForInstall = true;
          await manager.stop();
          if (await coreRunning()) throw new Error("failed to stop the running core");
          bridge.stopBridge();
        }
        previousInstallation = fetchCoreModule.backupInstallation?.();
        const result = await fetchCoreModule.installStagedCore(staged, { signal });
        task.result = result;
        applyProgress({ phase: "complete" });
        if (stoppedForInstall && !await restartCoreAfterInstall("complete") && previousInstallation) {
          await manager.stop();
          if (await coreRunning()) throw new Error("cannot roll back while the new core is running");
          await previousInstallation.restore();
          await restartCoreAfterInstall("failed");
        }
      }
    } catch (error) {
      const terminalPhase = isAbort(error) ? "canceled" : "failed";
      if (isAbort(error)) {
        applyProgress({ phase: "canceled", message: "download canceled" });
      } else {
        applyProgress({ phase: "failed" });
        task.error = error?.message || String(error);
      }
      // The core was stopped to make way for the install — bring it back
      // whatever the outcome (install failure, cancel), or the proxy dies
      // silently.
      if (previousInstallation) {
        try {
          if (await coreRunning()) {
            await manager.stop();
            if (await coreRunning()) throw new Error("cannot restore while the core is running");
          }
          await previousInstallation.restore();
        }
        catch (restoreError) {
          previousInstallation.preserve?.();
          task.error = `${task.error || terminalPhase}; restore failed: ${restoreError.message}`;
        }
      }
      if (stoppedForInstall) await restartCoreAfterInstall(terminalPhase);
    } finally {
      try { staged?.cleanup(); }
      catch (error) { task.error = `${task.error || ""}; staging cleanup failed: ${error.message}`; }
      try { previousInstallation?.cleanup(); }
      catch (error) { task.error = `${task.error || ""}; backup cleanup failed: ${error.message}`; }
      task.running = false;
      task.cancellable = false;
      task.finishedAt = new Date().toISOString();
      controller = null;
    }
  }

  return {
    snapshot,

    // Starts the install task and returns immediately with its snapshot.
    startInstall({ force = false } = {}) {
      if (task?.running) {
        const error = new Error("the core is already performing another operation");
        error.statusCode = 409;
        throw error;
      }
      controller = new AbortController();
      const signal = controller.signal;
      task = {
        running: true,
        cancellable: true,
        phase: "checking",
        source: null,
        downloaded: 0,
        total: null,
        percent: null,
        message: null,
        error: null,
        result: null,
        startedAt: new Date().toISOString(),
        finishedAt: null,
      };
      void run(signal, force).catch(() => {}); // run() handles its own failures
      return snapshot();
    },

    cancelInstall() {
      if (task?.running && task.cancellable && controller) controller.abort();
      return snapshot();
    },
  };
}

let defaultInstance = null;

// The api.js-mounted singleton; built lazily so requiring this module never
// pulls the fetch-core script (or its network calls) at load time.
function getInstance() {
  if (!defaultInstance) {
    defaultInstance = createCoreInstallService({
      manager: require("./manager"),
      bridge: require("./usage-bridge"),
      fetchCoreModule: require("../../../scripts/fetch-core.cjs"),
    });
  }
  return defaultInstance;
}

module.exports = { createCoreInstallService, getInstance };
