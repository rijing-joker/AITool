const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, execFile } = require("node:child_process");
const paths = require("./paths");
const config = require("./config");
const management = require("./management");

// Lifecycle manager for the CLIProxyAPI core binary. The core is an external
// process (like EasyCLIProxyAPI treats it): AiTool never links it, it spawns
// `cli-proxy-api -config <config.yaml>` detached and talks to it over
// HTTP (Management API) and the RESP usage socket on the same port.

function binaryExists() {
  return fs.existsSync(paths.binPath);
}

function readPid() {
  try {
    const pid = Number(fs.readFileSync(paths.pidPath, "utf8").trim());
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function writePid(pid) {
  fs.mkdirSync(paths.proxyRoot, { recursive: true });
  fs.writeFileSync(paths.pidPath, String(pid), { mode: 0o600 });
}

function clearPid() {
  try {
    fs.unlinkSync(paths.pidPath);
  } catch {}
}

function pidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    // signal 0 → existence probe; EPERM still means "alive".
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

// A recycled PID must never let us signal an unrelated process, so before
// killing (or adopting) a pid-file PID its identity is verified like the
// original does by executable path (EasyCLIProxyAPI core_runtime.rs). Our
// core always runs as `<binPath> -config <configPath>`, and matching the
// config path keeps hands off same-binary cores pointed at another config
// (e.g. a separate install on this machine).
async function managedCoreAlive(pid, { platform = process.platform, execFileImpl = execFile } = {}) {
  if (!pid || !pidAlive(pid)) return false;
  if (platform === "linux") {
    // NUL-delimited arguments preserve paths containing spaces and distinguish
    // config.yaml from config.yaml.bak. This also works without ps installed.
    try {
      const args = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
      return args[0] === paths.binPath
        && args.some((arg, index) => arg === "-config" && args[index + 1] === paths.configPath);
    } catch (error) {
      if ((error.code === "ENOENT" || error.code === "ESRCH") && !pidAlive(pid)) return false;
    }
  }
  const windows = platform === "win32";
  const result = await new Promise((resolve) => {
    const executable = windows ? "powershell.exe" : "ps";
    const args = windows
      ? ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'; Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}' | Select-Object ExecutablePath,CommandLine | ConvertTo-Json -Compress`]
      : ["-ww", "-p", String(pid), "-o", "command="];
    execFileImpl(executable, args, { timeout: 5_000, windowsHide: true }, (error, stdout) => resolve({ error, stdout }));
  });
  if (!windows && result.error?.code === 1) return false;
  if (result.error) throw new Error(`Cannot verify core process ${pid}: ${result.error.message}`);
  let command = String(result.stdout || "").trim();
  if (windows) {
    if (!command) return false;
    let info;
    try { info = JSON.parse(command); } catch {}
    if (!info?.ExecutablePath || !info?.CommandLine) throw new Error(`Cannot verify core process ${pid}`);
    if (info.ExecutablePath.toLowerCase() !== paths.binPath.toLowerCase()) return false;
    command = info.CommandLine.trim();
  }
  if (!command) throw new Error(`Cannot verify core process ${pid}`);
  // ps/Windows flatten arguments. Match the complete launch command, allowing
  // quotes around paths, never a substring from an editor or another config.
  return [paths.binPath, `"${paths.binPath}"`].some((binary) =>
    [paths.configPath, `"${paths.configPath}"`].some((configPath) =>
      command === `${binary} -config ${configPath}`));
}

let versionCache = null;

// Use the binary's read-only validator, including for custom local builds.
// Never bootstrap/reconcile the file being diagnosed or echo raw YAML errors.
async function checkConfig() {
  if (!binaryExists()) throw new Error("Proxy core not installed. Run aitool proxy install first.");
  return new Promise((resolve, reject) => {
    execFile(paths.binPath, ["-check-config", "-config", paths.configPath],
      { timeout: 10_000, maxBuffer: 1024 * 1024, windowsHide: true }, (error, stdout) => {
        if (error && (error.code !== 1 || error.killed)) {
          return reject(new Error("Core config check failed. Requires CLIProxyAPI 8.1.34 or newer."));
        }
        let report;
        try { report = JSON.parse(stdout); } catch {}
        if (report?.valid !== !error || !Array.isArray(report.errors) || !Array.isArray(report.warnings)
            || report.valid !== (report.errors.length === 0)) {
          return reject(new Error("Invalid config check response. Requires CLIProxyAPI 8.1.34 or newer."));
        }
        // Core errors may quote arbitrary config values. Surface stable diagnostic
        // identifiers only, omitting messages, source hashes, paths and key names.
        const id = value => typeof value === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(value) ? value : "unknown";
        const describe = item => ({ stage: id(item?.stage), code: id(item?.code) });
        resolve({ valid: report.valid, errors: report.errors.map(describe), warnings: report.warnings.map(describe) });
      });
  });
}

async function readBinaryVersion() {
  let stat;
  try {
    stat = fs.statSync(paths.binPath, { bigint: true });
  } catch {
    versionCache = null;
    return null;
  }
  const key = `${paths.binPath}:${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
  if (versionCache?.key === key && Date.now() < versionCache.expiresAt) return versionCache.promise;
  // Reprobe occasionally even when metadata is unchanged (coarse timestamp
  // filesystems can hide a same-size in-place replacement).
  const entry = { key, expiresAt: Date.now() + 5 * 60_000, promise: null };
  entry.promise = new Promise((resolve) => {
    // The core prints a "CLIProxyAPI Version: x.y.z" banner before flag
    // parsing, so even a rejected flag yields the version line.
    execFile(paths.binPath, ["-h"], { timeout: 5_000 }, (error, stdout) => {
      const match = String(stdout || "").match(/CLIProxyAPI Version:\s*([^\s,]+)/);
      // A failed/timed-out probe is transient. Coalesce it briefly, then retry.
      if (!match) entry.expiresAt = Date.now() + 1_000;
      resolve(match ? match[1] : null);
    });
  });
  versionCache = entry;
  return entry.promise;
}

async function installCore({ sourcePath } = {}) {
  config.ensureDirs();
  if (sourcePath) {
    fs.copyFileSync(sourcePath, paths.binPath);
    fs.chmodSync(paths.binPath, 0o755);
    return { installed: true, path: paths.binPath, source: "local-file" };
  }
  const downloader = path.resolve(__dirname, "../../../scripts/fetch-core.cjs");
  if (!fs.existsSync(downloader)) {
    throw new Error("fetch-core script missing; reinstall AiTool or set AITOOL_CORE_BIN");
  }
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [downloader], { stdio: "inherit" });
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`fetch-core exited ${code}`))));
    child.on("error", reject);
  });
  return { installed: true, path: paths.binPath, source: "download" };
}

// Build the core from a local CLIProxyAPI checkout (e.g. the user's fork with
// fixes not yet in an upstream release) and install that binary instead.
async function installFromRepo(repoPath) {
  const { execFile, execFileSync } = require("node:child_process");
  const repo = path.resolve(String(repoPath || ""));
  if (!fs.existsSync(path.join(repo, "cmd", "server", "main.go"))) {
    throw new Error(`not a CLIProxyAPI checkout: ${repo}`);
  }
  const out = path.join(os.tmpdir(), `aitool-core-${Date.now()}`);
  await new Promise((resolve, reject) => {
    execFile("go", ["build", "-o", out, "./cmd/server"], { cwd: repo, timeout: 300_000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`go build failed: ${stderr || error.message}`));
      else resolve();
    });
  });
  let version = "dev-local";
  try {
    const short = execFileSync("git", ["-C", repo, "rev-parse", "--short", "HEAD"]).toString().trim();
    version = `dev-local+${short}`;
  } catch {}
  config.ensureDirs();
  fs.copyFileSync(out, paths.binPath);
  fs.chmodSync(paths.binPath, 0o755);
  fs.writeFileSync(paths.coreVersionPath, `${version}\n`);
  try {
    fs.rmSync(out, { force: true });
  } catch {}
  return { installed: true, path: paths.binPath, source: `local-repo (${version})` };
}

// Core startup exits usually print one config/startup error before dying.
// Read only a bounded tail of the append-only log, keep the latest config
// diagnostic (with its YAML detail lines) or the last output line, and
// redact secret-looking values before the reason reaches an error or the UI.
const STARTUP_LOG_TAIL_BYTES = 32 * 1024;
const STARTUP_REASON_LIMIT = 1200;
function redactStartupDetail(text) {
  return text
    .replace(/`[^`\n]*(?:`|$)/g, "[…]")
    .replace(/\b(Bearer|Basic)(\s+)[^\s,;"']+/gi, "$1$2[redacted]")
    .replace(/(^|[\s"{,;])(["']?(?:password|passwd|secret|secret[-_]?key|api[-_]?key|access[-_]?token|refresh[-_]?token|token|authorization)["']?\s*[:=]\s*)(["']?)(?!(?:Bearer|Basic)\b)[^\s,;"'}\]]+/gi, "$1$2[redacted]")
    .replace(/\b(?:sk|ak|pk|rk|AIza|xai|ghp|gho)[-_A-Za-z0-9]{12,}\b/g, "[redacted]")
    .replace(/\b[A-Za-z0-9+=_-]{32,}\b/g, "[redacted]");
}
function startupFailureReason(logPath = paths.coreLogPath, before = null) {
  let fd;
  try {
    fd = fs.openSync(logPath, "r");
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size === 0) return null;
    // The daemon appends to a shared file. Ignore older launches, but
    // restart at byte zero if the log was truncated or rotated.
    const start = before && before.dev === stat.dev && before.ino === stat.ino && before.size <= stat.size
      ? before.size : 0;
    const length = Math.min(stat.size - start, STARTUP_LOG_TAIL_BYTES);
    if (!length) return null;
    const buffer = Buffer.alloc(length);
    const bytes = fs.readSync(fd, buffer, 0, length, stat.size - length);
    const lines = buffer.toString("utf8", 0, bytes).split(/\r?\n/);
    if (stat.size - length > start) lines.shift();
    let index = -1;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].includes("failed to load config:") || lines[i].includes("failed to parse config:")) { index = i; break; }
    }
    let detail;
    if (index >= 0) {
      const line = lines[index];
      const marker = line.includes("failed to load config:") ? "failed to load config:" : "failed to parse config:";
      const parts = [line.slice(line.indexOf(marker)).trim()];
      for (let i = index + 1; i < lines.length && parts.length <= 4; i++) {
        const next = lines[i].trim();
        if (!next.startsWith("line ")) break;
        parts.push(next);
      }
      detail = parts.join("\n");
    } else {
      for (let i = lines.length - 1; i >= 0; i--) if (lines[i].trim()) { detail = lines[i].trim(); break; }
    }
    if (!detail) return null;
    const redacted = redactStartupDetail(detail).trim();
    return redacted ? redacted.slice(0, STARTUP_REASON_LIMIT) : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
}

async function startCore() {
  config.ensureConfig();
  if (!binaryExists()) {
    const envBin = process.env.AITOOL_CORE_BIN;
    if (envBin && fs.existsSync(envBin)) {
      await installCore({ sourcePath: envBin });
    } else {
      await installCore();
    }
  }

  const existingPid = readPid();
  if (await managedCoreAlive(existingPid)) {
    return { started: false, alreadyRunning: true, pid: existingPid };
  }
  clearPid();

  const port = config.getServerPort();
  const probe = await management.ping();
  if (probe.reachable && !probe.authError) {
    // Something is already listening on the management port and accepts our
    // key — treat it as the running core rather than spawning a duplicate.
    return { started: false, alreadyRunning: true, pid: null, external: true };
  }
  if (probe.reachable && probe.authError) {
    // Our own stale instance (verified by command line) was started with an
    // older key — recycle it so the reconciled config takes effect. A foreign
    // core (no pid file, or a recycled PID we cannot identify) is not ours to
    // kill.
    const stalePid = readPid();
    if (await managedCoreAlive(stalePid)) {
      await stopImpl();
      await new Promise((resolve) => setTimeout(resolve, 500));
    } else {
      throw new Error(`Port ${port} is in use by a core we cannot authenticate (stale management key?)`);
    }
  }

  fs.mkdirSync(paths.logsDir, { recursive: true });
  const logFd = fs.openSync(paths.coreLogPath, "a");
  let child, logStart;
  try {
    logStart = fs.fstatSync(logFd);
    child = spawn(paths.binPath, ["-config", paths.configPath], {
      detached: true,
      stdio: ["ignore", logFd, logFd],
      env: { ...process.env, AITOOL_MANAGED: "1" },
    });
  } finally {
    fs.closeSync(logFd);
  }
  child.unref();
  writePid(child.pid);

  // Wait for the Management API to come up before declaring success.
  const deadline = Date.now() + 15_000;
  let lastError = null;
  while (Date.now() < deadline) {
    if (!pidAlive(child.pid)) {
      clearPid();
      const reason = startupFailureReason(paths.coreLogPath, logStart);
      throw new Error(reason ? `Core exited during startup — see ${paths.coreLogPath}: ${reason}` : `Core exited during startup — see ${paths.coreLogPath}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    const health = await management.ping();
    if (health.reachable && !health.authError) {
      return { started: true, pid: child.pid };
    }
    lastError = health.error || (health.authError ? "management auth rejected" : null);
  }
  throw new Error(`Core did not become healthy within 15s: ${lastError || "timeout"}`);
}

function stopBudgetMs(document = config.readConfig()) {
  const seconds = document?.server?.["shutdown-timeout"] ?? document?.["shutdown-timeout"] ?? 0;
  return 6000 + (Number.isSafeInteger(seconds) && seconds > 0 ? Math.min(seconds, 120) * 1000 : 0);
}
async function stopCore() {
  const pid = readPid();
  if (!(await managedCoreAlive(pid))) {
    // Nothing to stop, or the PID was recycled by a process that is not our
    // core — drop the stale pid file and never signal it.
    clearPid();
    return { stopped: false, running: false };
  }
  process.kill(pid, "SIGTERM");
  const deadline = Date.now() + stopBudgetMs();
  while (Date.now() < deadline) {
    if (!pidAlive(pid)) {
      clearPid();
      return { stopped: true, running: false };
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  try {
    process.kill(pid, "SIGKILL");
  } catch {}
  clearPid();
  return { stopped: true, running: false };
}

function warnOptionalUpstream(action, error, label = "OpenCode free upstream") {
  const message = `${label} ${action} warning: ${error?.message || error}`;
  console.warn(message);
  // Desktop launchers may not expose stderr; keep the same diagnostic log as
  // serve's proxy bootstrap warnings. Logging must not fail the core action.
  try {
    fs.mkdirSync(paths.logsDir, { recursive: true });
    fs.appendFileSync(path.join(paths.logsDir, "dashboard.log"), `${new Date().toISOString()} ${message}\n`);
  } catch {}
}

async function startImpl() {
  const result = await startCore();
  // An optional upstream must not prevent other providers or the caller's
  // usage bridge from starting. Core failures still propagate to the caller.
  try {
    const free = require("./opencode-free");
    await free.startEnabled();
    if ((await free.status()).enabled) await free.syncGroup();
  } catch (error) {
    warnOptionalUpstream("start", error);
  }
  try { await require("./extensions/runtime").startEnabled(); }
  catch (error) { warnOptionalUpstream("start", error, "Optional integrations"); }
  try { await require("./extensions/acp").service().startEnabled(); }
  catch (error) { warnOptionalUpstream("start", error, "Antigravity ACP"); }
  try { await require("./tls-proxy").startEnabled(); }
  catch (error) { warnOptionalUpstream("start", error, "TLS reverse proxy"); }
  // Command Code refuses proxied requests without a conversation id from
  // 2026-12-23. Upstreams that already exist get the core's session rule
  // here; later dashboard writes add it as they are saved.
  try { await require("../commandcode-session").reconcileCore(); }
  catch (error) { warnOptionalUpstream("start", error, "Command Code session rule"); }
  return result;
}

async function stopImpl() {
  try { await require("./extensions/acp").currentService()?.pause(); }
  catch (error) { warnOptionalUpstream("stop", error, "Antigravity ACP"); }
  require("./tls-proxy").disarm();
  try { await require("./tls-proxy").stop(); } catch (error) { warnOptionalUpstream("stop", error, "TLS reverse proxy"); }
  const result = await stopCore();
  try {
    await require("./opencode-free").stop();
  } catch (error) {
    // restart() must still reach start() if only the adapter failed to stop.
    warnOptionalUpstream("stop", error);
  }
  try { await require("./extensions/runtime").stop(); }
  catch (error) { warnOptionalUpstream("stop", error, "Optional integrations"); }
  return result;
}

async function status() {
  const binaryVersion = await readBinaryVersion();
  const pid = readPid();
  const running = await managedCoreAlive(pid);
  const probe = running ? await management.ping() : { reachable: false };
  const settings = config.readSettings();
  return {
    installed: binaryExists(),
    binary: binaryExists() ? paths.binPath : null,
    version: binaryVersion,
    running,
    pid: running ? pid : null,
    port: config.getServerPort(),
    host: config.getServerHost(),
    authDir: config.getAuthDir(),
    managementReachable: Boolean(probe.reachable) && !probe.authError,
    managementAuthError: Boolean(probe.authError),
    autoStart: settings.autoStart !== false,
    pidFile: paths.pidPath,
    logFile: paths.coreLogPath,
    lifecycle: lifecycleState,
    recovery: recovery.snapshot(),
  };
}

// easy parity (Kernel.tsx restart_core_process): one action that recycles the
// core. The usage bridge goes down with it and the caller brings it back once
// the start handshake succeeds.
let operation = Promise.resolve();
let manualGeneration = 0;
let lifecycleState = "idle";
const serial = (name, action) => {
  const next = operation.catch(() => {}).then(async () => {
    lifecycleState = name;
    try { return await action(); } finally { lifecycleState = "idle"; }
  });
  operation = next;
  return next;
};
const recovery = require("./recovery").createRecovery({
  check: async () => {
    if (lifecycleState !== "idle") return true;
    // External instances are never recovery targets.
    const pid = readPid();
    if (await managedCoreAlive(pid)) return true;
    return false;
  },
  recover: valid => serial("recovering", async () => {
    if (!valid()) return;
    await stopImpl();
    if (!valid()) return;
    await startImpl();
    if (valid()) require("./usage-bridge").startBridge();
  }),
});
function start() {
  const generation = ++manualGeneration;
  recovery.disarm();
  return serial("starting", async () => {
    const result = await startImpl();
    if (generation === manualGeneration && !result.external) recovery.arm();
    return result;
  });
}
function stop() { ++manualGeneration; recovery.disarm(); require("./tls-proxy").disarm(); return serial("stopping", stopImpl); }
function restart() {
  const generation = ++manualGeneration;
  recovery.disarm();
  require("./tls-proxy").disarm();
  return serial("restarting", async () => { await stopImpl(); const result = await startImpl(); if (generation === manualGeneration && !result.external) recovery.arm(); return result; });
}
let monitor;
function startRecoveryMonitor() {
  if (!monitor) { monitor = setInterval(() => recovery.tick().then(async () => { if (lifecycleState === "idle" && await managedCoreAlive(readPid())) await require("./tls-proxy").monitorTick(); }).catch(() => {}), 5000); monitor.unref(); }
  return () => { recovery.disarm(); require("./tls-proxy").disarm(); clearInterval(monitor); monitor = null; };
}

module.exports = {
  binaryExists,
  checkConfig,
  installCore,
  installFromRepo,
  start,
  stop,
  restart,
  status,
  startRecoveryMonitor,
  readPid,
  pidAlive,
  managedCoreAlive,
  readBinaryVersion,
  stopBudgetMs,
  startupFailureReason,
};
