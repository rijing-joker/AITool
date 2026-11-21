"use strict";
const fs = require("node:fs/promises"), path = require("node:path");
const { withFileLock } = require("../fs"), durable = require("../native-recovery-file");
const { boundary, hash, fail } = require("./agy-account-store");
const stamp = raw => hash(raw === null ? "absent" : "native:" + raw);
function createSwitcher({ root, nativeRoot = path.join(root, "agy-native-switch"), login, registry, capture, identity, fingerprint, refreshDigest, current = async () => {}, protect = async directory => fs.chmod(directory, 0o700), fault }) {
  const journalFile = path.join(nativeRoot, "switch-journal.json"), lockFile = path.join(nativeRoot, "switch"), scope = registry.scope;
  async function prepareDirectory() {
    await current(root); await boundary(journalFile);
    await fs.mkdir(nativeRoot, { recursive: true, mode: 0o700 }); await boundary(journalFile); await protect(nativeRoot);
  }
  async function readJournal() {
    await boundary(journalFile);
    let bytes; try { bytes = await durable.read(journalFile, 256 * 1024, { private: process.platform !== "win32" }); } catch (error) { if (error.code === "ENOENT") return null; throw fail("AGY_ACCOUNT_RECOVERY_INVALID"); }
    let row; try { row = JSON.parse(bytes); } catch { throw fail("AGY_ACCOUNT_RECOVERY_INVALID"); }
    if (row?.version !== 1 || typeof row.scope !== "string" || !/^[a-f0-9]{64}$/.test(row.scope) || typeof row.accountId !== "string" || !row.accountId || row.accountId.length > 256 || !["prepared", "written", "complete"].includes(row.phase) || row.before !== null && typeof row.before !== "string" || typeof row.desired !== "string" || row.beforeHash !== stamp(row.before) || row.desiredHash !== stamp(row.desired)) throw fail("AGY_ACCOUNT_RECOVERY_INVALID");
    try { const decode = login.decode || require("./agy-native-credentials").decode; decode(row.desired); if (row.before !== null) decode(row.before); } catch { throw fail("AGY_ACCOUNT_RECOVERY_INVALID"); }
    return { row, revision: hash(bytes) };
  }
  const publicJournal = loaded => loaded && loaded.row.phase !== "complete" ? { accountId: loaded.row.accountId, scope: loaded.row.scope, revision: loaded.revision } : null;
  async function writeJournal(row) {
    await boundary(journalFile); await durable.write(journalFile, JSON.stringify(row) + "\n");
  }
  async function complete(row) {
    row.phase = "complete"; await writeJournal(row);
    try { await fs.rm(journalFile); await durable.syncDirectory(nativeRoot); } catch { /* Completed cleanup never repeats a native write. */ }
  }
  async function exclusive(action) {
    await prepareDirectory(); return withFileLock(lockFile, action);
  }
  function expectedNative(raw, options) {
    if (options.nativeRevision !== undefined && options.nativeRevision !== stamp(raw)) throw fail("AGY_ACCOUNT_NATIVE_CHANGED");
  }
  async function finish(row, raw) {
    await current(root); if (row.scope !== scope || stamp(raw) !== row.desiredHash) throw fail("AGY_ACCOUNT_RECOVERY_CONFLICT");
    const store = await registry.load(), saved = Object.hasOwn(store.accounts, row.accountId) ? store.accounts[row.accountId] : null;
    const written = (login.decode || require("./agy-native-credentials").decode)(raw);
    if (!saved || identity(written, store)?.sub !== row.accountId) throw fail("AGY_ACCOUNT_RECOVERY_ACCOUNT_CHANGED");
    if (stamp(await login.read()) !== row.desiredHash) throw fail("AGY_ACCOUNT_NATIVE_CHANGED");
    saved.nativeFingerprint = fingerprint(written); saved.nativeRefreshDigest = refreshDigest(written);
    await registry.save(store);
    if (stamp(await login.read()) !== row.desiredHash) throw fail("AGY_ACCOUNT_NATIVE_CHANGED");
    await fault?.("saved"); await complete(row); return { currentAccountId: row.accountId };
  }
  async function switchAccount(id, options = {}) {
    return exclusive(async () => {
      const pending = await readJournal(); if (publicJournal(pending)) throw fail("AGY_ACCOUNT_RECOVERY_REQUIRED");
      const store = await registry.load(); registry.expected(store, options);
      if (!Object.hasOwn(store.accounts, id)) throw fail("AGY_ACCOUNT_NOT_FOUND");
      if (store.accounts[id].requiresReauth) throw fail("AGY_ACCOUNT_REAUTH");
      const before = await login.read(); expectedNative(before, options);
      await capture(store, true, before); await registry.save(store);
      const saved = store.accounts[id], desired = (login.encode || require("./agy-native-credentials").encodeMac)(saved.credential);
      const decoded = (login.decode || require("./agy-native-credentials").decode)(desired);
      if (identity(decoded, store)?.sub !== id) throw fail("AGY_ACCOUNT_NATIVE_FORMAT");
      const row = { version: 1, scope, accountId: id, before, desired, beforeHash: stamp(before), desiredHash: stamp(desired), phase: "prepared", createdAt: new Date().toISOString() };
      await writeJournal(row);
      try {
        await fault?.("prepared"); await current(root);
        if (stamp(await login.read()) !== row.beforeHash) throw fail("AGY_ACCOUNT_NATIVE_CHANGED");
        if ((await registry.snapshot()).revision !== registry.expected(store).revision) throw fail("AGY_ACCOUNT_STORE_CHANGED");
        try { if (login.replace) await login.replace(before, desired); else await login.write(desired); }
        catch (error) { if (stamp(await login.read()) !== row.desiredHash) throw error; }
        const written = await login.read(); if (stamp(written) !== row.desiredHash) throw fail("AGY_ACCOUNT_NATIVE_CHANGED");
        row.phase = "written"; await writeJournal(row); await fault?.("written");
        return await finish(row, written);
      } catch (error) {
        if (stamp(await login.read()) === row.beforeHash) await complete(row);
        else {
          const recovery = publicJournal(await readJournal());
          if (recovery) { error.recovery = recovery; error.code = "AGY_ACCOUNT_RECOVERY_REQUIRED"; }
        }
        throw error;
      }
    });
  }
  async function recover(options = {}) {
    return exclusive(async () => {
      const loaded = await readJournal(); if (!publicJournal(loaded)) return { recovered: false };
      if (options.scope !== undefined && options.scope !== scope) throw fail("AGY_ACCOUNT_SCOPE_CHANGED");
      if (loaded.row.scope !== scope) throw fail("AGY_ACCOUNT_SCOPE_CHANGED");
      if (options.recoveryRevision !== loaded.revision) throw fail("AGY_ACCOUNT_RECOVERY_CHANGED");
      const raw = await login.read(); expectedNative(raw, options);
      if (options.keepCurrent === true) { await complete(loaded.row); return { recovered: true, keptCurrent: true }; }
      if (stamp(raw) === loaded.row.beforeHash) { await complete(loaded.row); return { recovered: true, changed: false }; }
      if (stamp(raw) !== loaded.row.desiredHash) throw fail("AGY_ACCOUNT_RECOVERY_CONFLICT");
      return { ...await finish(loaded.row, raw), recovered: true };
    });
  }
  return { switchAccount, recover, inventory: async () => publicJournal(await readJournal()), nativeRevision: stamp, journalFile };
}
module.exports = { createSwitcher, stamp };
