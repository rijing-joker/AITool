"use strict";
// EasyCLIProxyAPI 2a00436913c3 ACP account metadata (MIT). Native credentials
// belong to each CLI profile; the registry never copies the default login.
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const durable = require("../../../native-recovery-file"), { withFileLock } = require("../../../fs");
const { boundary } = require("../../../provider-switch/agy-account-store");
const fail = (code, status = 409) => Object.assign(new Error(code), { code, status });
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const rootOf = options => options.root || path.join(require("../../paths").proxyRoot, "antigravity-acp");
const fresh = () => ({ version: 1, generation: 0, enabled: false, executable: "", active: null, accounts: [], token: crypto.randomBytes(32).toString("hex") });
function validate(state) {
  const ids = new Set();
  if (state?.version !== 1 || Object.keys(state).some(key=>!["version","generation","enabled","executable","active","accounts","token"].includes(key)) || !Number.isSafeInteger(state.generation) || state.generation < 0 || typeof state.enabled !== "boolean" || typeof state.executable !== "string" || state.executable.length > 4096 || !/^[a-f0-9]{64}$/.test(state.token) || !Array.isArray(state.accounts) || state.accounts.length > 32 || state.accounts.some(row => {
    if (!row || Object.keys(row).some(key=>!["id","label","email","models","authenticated","nativeVersion"].includes(key)) || row.authenticated!==undefined && typeof row.authenticated!=="boolean" || row.nativeVersion!=null && (typeof row.nativeVersion!=="string" || row.nativeVersion.length>64)) return true;
    if (!/^[a-f0-9]{32}$/.test(row?.id || "") || ids.has(row.id) || typeof row.label !== "string" || !row.label.trim() || row.label.length > 80 || /[\x00-\x1f\x7f]/.test(row.label) || row.email != null && (typeof row.email !== "string" || row.email.length > 320) || !Array.isArray(row.models) || row.models.length > 512 || row.models.some(model => typeof model.id !== "string" || !model.id || model.id.length > 256 || /[\x00-\x1f\x7f]/.test(model.id) || typeof model.name !== "string" || model.name.length > 512)) return true;
    ids.add(row.id); return false;
  }) || state.active !== null && !ids.has(state.active)) throw fail("ACP_STATE_INVALID");
}
function createStore(options = {}) {
  const root = path.resolve(rootOf(options)), file = path.join(root, "state.json");
  let absent;
  async function load() {
    await boundary(file);
    let bytes; try { bytes = await durable.read(file, 1024 * 1024, { private: process.platform !== "win32" }); } catch (error) { if (error.code !== "ENOENT") throw fail("ACP_STATE_INVALID"); }
    let state; try { state = bytes ? JSON.parse(bytes) : (absent ||= fresh()); validate(state); } catch { throw fail("ACP_STATE_INVALID"); }
    const stat = bytes && await fs.lstat(file, { bigint: true });
    return { state: structuredClone(state), revision: hash(JSON.stringify([root, stat && [stat.dev,stat.ino,stat.mtimeNs,stat.ctimeNs].map(String), bytes ? hash(bytes) : "absent"])) };
  }
  async function prepare(directory) {
    if (process.platform === "win32") throw fail("ACP_PLATFORM_UNVERIFIED", 501);
    await boundary(path.join(directory, "placeholder")); await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    await boundary(path.join(directory, "placeholder"));
    await fs.chmod(directory, 0o700);
  }
  async function update(revision, action) {
    await prepare(root);
    return withFileLock(file, async () => {
      const snapshot = await load(); if (revision !== snapshot.revision) throw fail("ACP_STATE_CHANGED");
      const state = await action(snapshot.state); validate(state); await boundary(file);
      const bytes=JSON.stringify(state)+"\n";if(Buffer.byteLength(bytes)>1024*1024)throw fail("ACP_STATE_INVALID");
      await durable.write(file, bytes); return load();
    });
  }
  async function profile(id) {
    if (!/^[a-f0-9]{32}$/.test(id || "")) throw fail("ACP_ACCOUNT_NOT_FOUND");
    const directory = path.join(root, "accounts", id);
    await prepare(directory); await prepare(path.join(directory, ".gemini")); await prepare(path.join(directory, "workspace")); return directory;
  }
  const publicState = snapshot => ({ ...snapshot.state, token: undefined, revision: snapshot.revision });
  return { root, file, load, update, prepare, profile, publicState };
}
module.exports = { createStore, rootOf, fail, hash };
