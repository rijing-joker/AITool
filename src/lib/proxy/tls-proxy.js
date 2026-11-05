"use strict";
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { withFileLock, writeFileAtomic } = require("../fs");
const { privateDirectory, privateFile } = require("../provider-switch/agy-fs");
const root = options => options.root || path.join(require("./paths").proxyRoot, "tls");
const read = async (file, fallback) => { try { await privateFile(file); return JSON.parse(await fs.readFile(file, "utf8")); } catch (error) { if (error.code === "ENOENT") return fallback; throw error; } };
const ensureRoot = options => privateDirectory(root(options), path.parse(root(options)).root);
const revision = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
async function settings(options = {}) { return read(path.join(root(options), "settings.json"), { enabled: false, host: "127.0.0.1", port: 8443, certPath: "", keyPath: "", allowRemote: false }); }
async function certificate(config) {
  const load = async file => {
    if (!path.isAbsolute(file)) throw new Error("Use an absolute certificate/key path");
    const handle = await fs.open(file, "r");
    try {
      const stat = await handle.stat({ bigint: true });
      if (!stat.isFile() || stat.size > 1048576n) throw new Error("Invalid certificate/key file");
      const buffer = Buffer.alloc(1048577);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await handle.read(buffer, length, buffer.length - length, null);
        if (!bytesRead) break;
        length += bytesRead;
      }
      const after = await handle.stat({ bigint: true });
      if (length > 1048576 || ["size", "mtimeNs", "ctimeNs"].some(key => stat[key] !== after[key])) throw new Error("Certificate/key changed while reading");
      return buffer.subarray(0, length);
    } finally { await handle.close(); }
  };
  const [cert, key] = await Promise.all([load(config.certPath), load(config.keyPath)]);
  const x509 = new crypto.X509Certificate(cert), now = Date.now();
  if (Date.parse(x509.validFrom) > now || Date.parse(x509.validTo) <= now) throw new Error("TLS certificate is not currently valid");
  require("node:tls").createSecureContext({ cert, key, minVersion: "TLSv1.2" });
  return { cert, key, expiresAt: x509.validTo, subject: x509.subject };
}
async function validate(config, options = {}) {
  if (typeof config.enabled !== "boolean") throw new Error("TLS enabled must be boolean");
  if (!config.enabled) return;
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535 || typeof config.host !== "string" || !require("node:net").isIP(config.host)) throw new Error("TLS requires an IP bind address and port 1–65535");
  if (!["127.0.0.1", "::1"].includes(config.host) && config.allowRemote !== true) throw new Error("Enable remote access explicitly before binding TLS outside loopback");
  const corePort = options.corePort || require("./config").getServerPort(); if (config.port === corePort) throw new Error("TLS listener must use a different port from the core");
  const native = options.native || require("./config").readConfig();
  if (native?.server?.tls?.enable || native?.server?.tls?.enabled) throw new Error("Disable native core TLS before enabling the TLS reverse proxy");
  await certificate(config);
}
async function control(route, options = {}) {
  const runtime = await read(path.join(root(options), "runtime.json"), null), config = await settings(options);
  if (!runtime?.controlPort || !config.token) return null;
  try { const result = await require("./extensions/http").json(`http://127.0.0.1:${runtime.controlPort}${route}`, { method: route === "/shutdown" ? "POST" : "GET", headers: { authorization: `Bearer ${config.token}` }, timeout: 1500 }); return result.pid === runtime.pid ? result : null; } catch { return null; }
}
async function startEnabled(options = {}) {
  const valid = options.isValid || (() => true);
  await ensureRoot(options);
  await withFileLock(path.join(root(options), "lifecycle"), async () => {
    if (!valid()) return;
    let config = await settings(options); if (!config.enabled) return;
    if (await control("/health", options)) return;
    await validate(config, options);
    if (!config.token) { config = { ...config, token: crypto.randomBytes(32).toString("hex") }; await writeFileAtomic(path.join(root(options), "settings.json"), JSON.stringify(config), { mode: 0o600 }); }
    if (!valid()) return;
    const child = spawn(process.execPath, [path.join(__dirname, "tls-runtime.js")], { detached: true, stdio: "ignore", windowsHide: true, env: { ...process.env, AITOOL_TLS_ROOT: root(options), AITOOL_TLS_CORE_PORT: String(options.corePort || require("./config").getServerPort()) } });
    let exited = false; child.on("error", () => { exited = true; }); child.on("exit", () => { exited = true; }); child.unref();
    for (let i = 0; i < 60 && !exited; i++) { await new Promise(resolve => setTimeout(resolve, 100)); if (!valid()) { child.kill(); return; } const health = await control("/health", options); if (health?.pid === child.pid) return; }
    child.kill(); throw new Error("TLS reverse proxy could not start");
  });
  if (!options.root && options.armRecovery !== false && valid() && (await settings()).enabled) recovery.arm();
}
async function stop(options = {}) {
  if (!options.root) recovery.disarm();
  await ensureRoot(options);
  return withFileLock(path.join(root(options), "lifecycle"), async () => { const response = await control("/shutdown", options); for (let i = 0; response && i < 40; i++) { if (!await control("/health", options)) return; await new Promise(resolve => setTimeout(resolve, 100)); } if (response) throw new Error("TLS reverse proxy did not stop"); });
}
async function status(options = {}) { const config = await settings(options), health = await control("/health", options); const { token, ...publicConfig } = config; return { ...publicConfig, revision: revision(config), running: Boolean(health), restartRequired: Boolean(health && health.revision !== revision(config)), expiresAt: health?.expiresAt || null, recovery: options.root ? undefined : recovery.snapshot() }; }
async function configure(input, expectedRevision, options = {}) {
  const file = path.join(root(options), "settings.json"); await ensureRoot(options);
  await withFileLock(file, async () => { const before = await settings(options); if (expectedRevision !== revision(before)) throw Object.assign(new Error("TLS settings changed; reload before saving"), { statusCode: 409 }); const clean = Object.fromEntries(["enabled", "host", "port", "certPath", "keyPath", "allowRemote"].map(key => [key, input[key] ?? before[key]])); await validate(clean, options); await writeFileAtomic(file, JSON.stringify({ ...before, ...clean }), { mode: 0o600 }); });
  // stop() cancels recovery only after the new settings have been committed.
  // A stale revision, invalid certificate or failed write leaves it untouched.
  await stop(options); await startEnabled(options); return status(options);
}
function createTlsRecovery(options = {}, policy = {}) { return require("./recovery").createRecovery({ ...policy, check: async () => !(await settings(options)).enabled || Boolean(await control("/health", options)), recover: valid => startEnabled({ ...options, isValid: valid, armRecovery: false }) }); }
const recovery = createTlsRecovery();
async function monitorTick() { await recovery.tick(); }
function disarm() { recovery.disarm(); }
module.exports = { monitorTick, disarm, recovery, createTlsRecovery, root, settings, certificate, validate, status, configure, startEnabled, stop, revision, control };
