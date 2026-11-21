"use strict";
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const { constants } = require("node:fs"), { withFileLock } = require("../fs");
const fail = code => Object.assign(new Error(code === "AGY_ACCOUNT_PRIVATE_PATH" ? code + ": Antigravity account store path is redirected" : code), { code, status: 409 });
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
async function boundary(file) {
  let current = path.parse(file).root;
  for (const name of path.relative(current, file).split(path.sep)) {
    current = path.join(current, name);
    const stat = await fs.lstat(current).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    if (stat?.isSymbolicLink() || stat && (current === file ? !stat.isFile() : !stat.isDirectory())) throw fail("AGY_ACCOUNT_PRIVATE_PATH");
  }
}
function createStore({ root, current = async () => {}, validate, protect = async directory => fs.chmod(directory, 0o700) }) {
  if (!path.isAbsolute(root || "")) throw fail("AGY_ACCOUNT_SCOPE_CHANGED");
  const file = path.join(root, "agy-accounts.json"), metadata = new WeakMap();
  const scope = hash(root);
  async function snapshot() {
    await boundary(file);
    const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0)).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    let raw = null, identity = null;
    if (handle) try {
      const before = await handle.stat({ bigint: true });
      if (!before.isFile() || before.size > 4n * 1024n * 1024n) throw fail("AGY_ACCOUNT_STORE_INVALID");
      const bytes = Buffer.alloc(Number(before.size) + 1); let offset = 0;
      while (offset < bytes.length) { const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset); if (!bytesRead) break; offset += bytesRead; }
      const after = await handle.stat({ bigint: true }); await boundary(file); const live = await fs.lstat(file, { bigint: true });
      if (offset !== Number(before.size) || ["dev", "ino", "size", "mtimeNs", "ctimeNs"].some(key => before[key] !== after[key] || after[key] !== live[key])) throw fail("AGY_ACCOUNT_STORE_CHANGED");
      raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, offset)); identity = [after.dev, after.ino, after.mtimeNs, after.ctimeNs].map(String);
    } finally { await handle.close(); }
    return { raw, revision: hash(JSON.stringify([root, identity, raw])), scope };
  }
  async function load() {
    const record = await snapshot(); let state;
    try { state = record.raw === null ? { version: 1, accounts: {}, dismissed: [] } : JSON.parse(record.raw); validate(state); }
    catch { throw fail("AGY_ACCOUNT_STORE_INVALID"); }
    metadata.set(state, { ...record, serialized: JSON.stringify(state) }); return state;
  }
  function expected(state, options = {}) {
    const record = metadata.get(state); if (!record) throw fail("AGY_ACCOUNT_STORE_INVALID");
    if (options.scope !== undefined && options.scope !== scope) throw fail("AGY_ACCOUNT_SCOPE_CHANGED");
    if (options.revision !== undefined && options.revision !== record.revision) throw fail("AGY_ACCOUNT_STORE_CHANGED");
    return record;
  }
  async function save(state, guard = () => {}) {
    guard();
    validate(state); const record = expected(state), text = JSON.stringify(state) + "\n";
    if (Buffer.byteLength(text) > 4 * 1024 * 1024) throw fail("AGY_ACCOUNT_STORE_INVALID");
    await current(root); await boundary(file);
    if (JSON.stringify(state) === record.serialized) {
      if ((await snapshot()).revision !== record.revision) throw fail("AGY_ACCOUNT_STORE_CHANGED");
      return;
    }
    await fs.mkdir(root, { recursive: true, mode: 0o700 }); await boundary(file); await protect(root);
    return withFileLock(file, async () => {
      await current(root);
      if ((await snapshot()).revision !== record.revision) throw fail("AGY_ACCOUNT_STORE_CHANGED");
      const temporary = path.join(root, ".agy-accounts-" + crypto.randomUUID()); let handle;
      try {
        handle = await fs.open(temporary, "wx", 0o600); await handle.writeFile(text); await handle.sync(); await handle.close(); handle = null;
        guard(); await current(root); await boundary(file);
        if ((await snapshot()).revision !== record.revision) throw fail("AGY_ACCOUNT_STORE_CHANGED");
        guard(); await fs.rename(temporary, file); await require("../native-recovery-file").syncDirectory(root);
        const next = await snapshot(); if (next.raw !== text) throw fail("AGY_ACCOUNT_STORE_CHANGED");
        metadata.set(state, { ...next, serialized: JSON.stringify(state) });
      } finally { await handle?.close(); await fs.rm(temporary, { force: true }); }
    });
  }
  return { load, save, expected, snapshot, file, scope };
}
module.exports = { createStore, boundary, hash, fail };
