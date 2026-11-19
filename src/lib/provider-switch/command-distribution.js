"use strict";
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const { withFileLock, writeFileAtomic } = require("../fs"), adapters = require("./command-adapters"), files = require("./command-files"), { UUID } = require("./commands");
const fail = files.fail, hash = adapters.hash;
function createDistribution(service) {
  const previews = new Map(); let preparing = 0;
  const backupRoot = () => path.join(service.root(), "command-backups");
  const manifestPath = id => { if (!UUID.test(id)) throw fail("COMMAND_INVALID_ID"); return path.join(backupRoot(), id, "manifest.json"); };
  const readManifest = async id => {
    const raw = await files.read(manifestPath(id), backupRoot(), 4 * 1024 * 1024); if (raw.content === null) throw fail("COMMAND_NOT_FOUND");
    const doc = JSON.parse(raw.content);
    if (doc.version !== 1 || doc.id !== id || !UUID.test(doc.owner) || !Array.isArray(doc.files) || doc.files.length > 12 || !doc.scope || !doc.beforeStoreHash || !doc.pendingStoreHash || !doc.afterStoreHash) throw fail("COMMAND_RECOVERY_UNAVAILABLE");
    return doc;
  };
  const writeManifest = async doc => { await files.boundary(manifestPath(doc.id), backupRoot()); await writeFileAtomic(manifestPath(doc.id), JSON.stringify(doc, null, 2) + "\n", { mode: 0o600 }); };
  async function original(receipt) {
    if (!receipt.baseBackup) return null;
    const saved = await files.read(receipt.baseBackup, backupRoot()); if (saved.hash !== receipt.baseHash) throw fail("COMMAND_RECOVERY_UNAVAILABLE"); return saved.content;
  }
  async function plan(input) {
    if (input.scope !== service.scope()) throw fail("COMMAND_SCOPE_CHANGED");
    const loaded = await service.load(); if (!input.revision || input.revision !== loaded.revision) throw fail("COMMAND_STORE_CHANGED"); if (loaded.state.pending) throw fail("COMMAND_RECOVERY_REQUIRED");
    const old = loaded.state.commands.find(row => row.id === input.id); if (!old) throw fail("COMMAND_NOT_FOUND");
    const row = { ...old, apps: input.apps }; adapters.validate(row);
    const desired = new Map(), errors = [], changes = [];
    for (const app of row.apps) {
      try { const target = adapters.target(app, row.name); desired.set(target.path, { ...target, next: adapters.render(row, app) }); }
      catch (error) { errors.push({ app, error: error.code || "COMMAND_NATIVE_UNSUPPORTED" }); }
    }
    for (const [target, receipt] of Object.entries(loaded.state.owned)) if (receipt.owner === row.id && !desired.has(target)) {
      const spec = adapters.target(receipt.app, receipt.name);
      if (spec.path !== target) throw fail("COMMAND_SCOPE_CHANGED"); desired.set(target, { ...spec, next: await original(receipt), removing: true, originalMode: receipt.baseMode });
    }
    for (const candidate of [...desired.values()].sort((a,b) => a.path.localeCompare(b.path))) {
      try {
        const before = await files.read(candidate.path, candidate.root), receipt = loaded.state.owned[candidate.path];
        if (receipt && receipt.owner !== row.id) throw fail("COMMAND_TARGET_OWNED");
        if (receipt && (before.hash !== receipt.hash || receipt.mode != null && before.mode !== receipt.mode)) throw fail("COMMAND_TARGET_CHANGED");
        const adopted = !receipt && before.hash !== null;
        if (adopted && !(row.origin?.scope === service.scope() && row.origin.app === candidate.app && row.origin.path === candidate.path && row.origin.hash === before.hash)) throw fail("COMMAND_TARGET_EXISTS");
        const nextHash = candidate.next === null ? null : hash(candidate.next);
        changes.push({ ...candidate, beforeHash: before.hash, beforeMode: before.mode, beforeIdentity: before.identity || null, nextHash, adopted, action: candidate.removing ? candidate.next === null ? "remove" : "restore" : adopted ? "adopt" : before.hash === null ? "create" : before.hash === nextHash ? "keep" : "update" });
      } catch (error) { errors.push({ app: candidate.app, path: candidate.path, error: error.code || "COMMAND_FILE_UNAVAILABLE" }); }
    }
    const revision = hash(JSON.stringify([service.scope(), loaded.revision, row, changes])); return { loaded, row, changes, errors, revision, scope: service.scope() };
  }
  async function preview(input) {
    for (const [id, value] of previews) if (value.expiresAt <= Date.now()) previews.delete(id);
    if (previews.size + preparing >= 8) throw fail("COMMAND_PREVIEW_LIMIT"); preparing++;
    try {
      const planned = await plan(input), id = crypto.randomUUID(), expiresAt = Date.now() + 300000;
      previews.set(id, { input: structuredClone(input), revision: planned.revision, scope: planned.scope, expiresAt });
      return { id, expiresAt, revision: planned.revision, errors: planned.errors, changes: planned.changes.map(({ root, adopted, removing, originalMode, ...change }) => change) };
    } finally { preparing--; }
  }
  async function lockTargets(changes, action, index = 0) {
    if (index === changes.length) return action();
    const change = changes[index]; await files.boundary(change.path, change.root);
    return withFileLock(change.path, () => lockTargets(changes, action, index + 1));
  }
  async function writeTarget(entry, content, mode) {
    await files.boundary(entry.path, entry.root);
    if (content === null) await fs.rm(entry.path, { force: true });
    else { await writeFileAtomic(entry.path, content, { mode: mode ?? 0o600 }); if (mode != null) await fs.chmod(entry.path, mode); }
  }
  async function rollback(doc) {
    let unresolved = false;
    for (const entry of [...doc.files].reverse()) {
      try {
        const spec = adapters.target(entry.app, entry.name); if (spec.path !== entry.path || spec.root !== entry.root) throw fail("COMMAND_SCOPE_CHANGED");
        const current = await files.read(entry.path, entry.root);
        if (current.hash === entry.beforeHash && current.mode === entry.beforeMode) continue;
        if (current.hash !== entry.nextHash || current.mode !== entry.nextMode) throw fail("COMMAND_TARGET_CHANGED");
        const before = entry.backup ? await files.read(path.join(backupRoot(), doc.id, entry.backup), path.join(backupRoot(), doc.id)) : { content: null, hash: null };
        if (before.hash !== entry.beforeHash) throw fail("COMMAND_RECOVERY_UNAVAILABLE");
        await writeTarget(entry, before.content, entry.beforeMode); entry.status = "restored"; await writeManifest(doc);
      } catch (error) { unresolved = true; entry.error = error.code || "COMMAND_RECOVERY_UNAVAILABLE"; }
    }
    try {
      const current = await files.read(service.storeFile(), service.root(), 4 * 1024 * 1024);
      if (![doc.beforeStoreHash, doc.pendingStoreHash, doc.afterStoreHash].includes(current.hash)) throw fail("COMMAND_STORE_CHANGED");
      const before = await files.read(path.join(backupRoot(), doc.id, "store.before.json"), path.join(backupRoot(), doc.id), 4 * 1024 * 1024);
      if (before.hash !== doc.beforeStoreHash) throw fail("COMMAND_RECOVERY_UNAVAILABLE");
      if (!unresolved) await writeFileAtomic(service.storeFile(), before.content, { mode: 0o600 });
    } catch { unresolved = true; }
    doc.status = unresolved ? "recovery-required" : "restored"; await writeManifest(doc); return !unresolved;
  }
  async function apply(id, expected) {
    const prepared = previews.get(id);
    if (!prepared || prepared.expiresAt <= Date.now()) throw fail("COMMAND_PREVIEW_EXPIRED");
    if (prepared.busy) throw fail("COMMAND_PREVIEW_USED"); if (prepared.scope !== service.scope()) throw fail("COMMAND_SCOPE_CHANGED"); prepared.busy = true;
    try {
      return await service.locked(prepared.input.revision, async () => {
        const planned = await plan(prepared.input); if (!expected || expected !== prepared.revision || expected !== planned.revision) throw fail("COMMAND_PREVIEW_CHANGED");
        if (planned.errors.length) throw fail(planned.errors[0].error);
        return lockTargets(planned.changes, async () => {
          if (service.scope() !== planned.scope) throw fail("COMMAND_SCOPE_CHANGED");
          const recoveryId = crypto.randomUUID(), directory = path.join(backupRoot(), recoveryId);
          await fs.mkdir(directory, { recursive: true, mode: 0o700 });
          const pending = { ...planned.loaded.state, pending: recoveryId }, after = structuredClone(planned.loaded.state);
          after.commands = after.commands.map(row => row.id === planned.row.id ? planned.row : row); after.pending = null; after.lastRecovery = recoveryId;
          const beforeRaw = planned.loaded.raw, pendingRaw = JSON.stringify(pending, null, 2) + "\n";
          const entries = []; let doc;
          try {
          await writeFileAtomic(path.join(directory, "store.before.json"), beforeRaw, { mode: 0o600 });
          for (const [index, change] of planned.changes.entries()) {
            const before = await files.read(change.path, change.root); if (before.hash !== change.beforeHash || before.mode !== change.beforeMode || JSON.stringify(before.identity || null) !== JSON.stringify(change.beforeIdentity)) throw fail("COMMAND_TARGET_CHANGED");
            const backup = before.content === null ? null : index + ".bak"; if (backup) await writeFileAtomic(path.join(directory, backup), before.content, { mode: 0o600 });
            await service.options.onStep?.("after-backup", index);
            entries.push({ app: change.app, name: change.removing ? planned.loaded.state.owned[change.path].name : planned.row.name, path: change.path, root: change.root, beforeHash: before.hash, beforeMode: before.mode, nextHash: change.nextHash, nextMode: change.next === null ? null : change.removing ? change.originalMode : 0o600, backup, status: "pending" });
            if (change.removing) delete after.owned[change.path];
            else {
              const previous = after.owned[change.path]; after.owned[change.path] = { owner: planned.row.id, app: change.app, name: planned.row.name, hash: change.nextHash, mode: 0o600,
                baseHash: previous ? previous.baseHash : before.hash, baseMode: previous ? previous.baseMode : before.mode, baseBackup: previous ? previous.baseBackup : backup ? path.join(directory, backup) : null };
            }
          }
          doc = { version: 1, id: recoveryId, owner: planned.row.id, scope: planned.scope, createdAt: new Date().toISOString(), status: "pending", beforeStoreHash: hash(beforeRaw), pendingStoreHash: hash(pendingRaw), afterStoreHash: hash(JSON.stringify(after, null, 2) + "\n"), files: entries };
          await writeManifest(doc);
          } catch (error) { await fs.rm(directory, { recursive: true, force: true }); throw error; }
          try {
            await service.options.onStep?.("after-journal");
            await service.write(pending); await service.options.onStep?.("after-pending");
            for (const [index, change] of planned.changes.entries()) {
              const current = await files.read(change.path, change.root); if (current.hash !== change.beforeHash || current.mode !== change.beforeMode || JSON.stringify(current.identity || null) !== JSON.stringify(change.beforeIdentity)) throw fail("COMMAND_TARGET_CHANGED");
              await writeTarget(change, change.next, change.removing ? change.originalMode : 0o600); entries[index].status = "applied"; await writeManifest(doc); await service.options.onStep?.("after-file", index, change);
            }
            await service.write(after); await service.options.onStep?.("after-store"); doc.status = "completed"; await writeManifest(doc); previews.delete(id); await prune().catch(() => {});
            return { status: "completed", recoveryId, changes: planned.changes.map(change => ({ app: change.app, path: change.path, action: change.action })), ...(await service.list()) };
          } catch {
            const restored = await rollback(doc); previews.delete(id); await prune().catch(() => {});
            return { status: restored ? "restored" : "recovery-required", recoveryId, ...(await service.list()) };
          }
        });
      });
    } finally { if (previews.has(id)) prepared.busy = false; }
  }
  async function recoveryPreview(id) {
    const doc = await readManifest(id); if (doc.scope !== service.scope()) throw fail("COMMAND_SCOPE_CHANGED");
    const current = await service.load(), states = [], errors = [];
    if (![doc.beforeStoreHash, doc.pendingStoreHash, doc.afterStoreHash].includes(current.hash)) errors.push({ error: "COMMAND_STORE_CHANGED" });
    for (const entry of doc.files) {
      const spec = adapters.target(entry.app, entry.name); if (spec.path !== entry.path || spec.root !== entry.root) throw fail("COMMAND_SCOPE_CHANGED");
      try { const row = await files.read(entry.path, entry.root); if (!(row.hash === entry.beforeHash && row.mode === entry.beforeMode || row.hash === entry.nextHash && row.mode === entry.nextMode)) errors.push({ app: entry.app, path: entry.path, error: "COMMAND_TARGET_CHANGED" }); states.push([entry.path, row.hash, row.mode]); }
      catch (error) { errors.push({ app: entry.app, path: entry.path, error: error.code || "COMMAND_RECOVERY_UNAVAILABLE" }); }
    }
    return { id, status: doc.status, errors, revision: hash(JSON.stringify([doc, current.hash, states])), files: doc.files.map(entry => ({ app: entry.app, path: entry.path, status: entry.status })) };
  }
  async function recover(id, expected) {
    return withFileLock(service.storeFile(), async () => {
      const preview = await recoveryPreview(id); if (!expected || preview.revision !== expected) throw fail("COMMAND_PREVIEW_CHANGED"); if (preview.errors.length) throw fail(preview.errors[0].error);
      const doc = await readManifest(id); return lockTargets(doc.files, async () => ({ status: await rollback(doc) ? "restored" : "recovery-required", ...(await service.list()) }));
    });
  }
  async function history() { return (await historyAll()).slice(0, 24); }
  async function prune() {
    const loaded = await service.load(), protectedIds = new Set([loaded.state.pending]);
    for (const receipt of Object.values(loaded.state.owned)) if (receipt.baseBackup) {
      const relative = path.relative(backupRoot(), receipt.baseBackup); if (!relative.startsWith("..") && !path.isAbsolute(relative)) protectedIds.add(relative.split(path.sep)[0]);
    }
    const rows = await historyAll();
    const completed = rows.filter(row => ["completed", "restored"].includes(row.status));
    for (const row of completed.slice(20)) if (!protectedIds.has(row.id)) await fs.rm(path.join(backupRoot(), row.id), { recursive: true, force: true });
  }
  async function historyAll() {
    const names = await fs.readdir(backupRoot()).catch(error => { if (error.code === "ENOENT") return []; throw error; }); if (names.length > 1024) throw fail("COMMAND_RECOVERY_LIMIT");
    const rows = [];
    for (const id of names.filter(id => UUID.test(id))) { let doc; try { doc = await readManifest(id); } catch (error) { if (error.code === "COMMAND_NOT_FOUND") continue; throw error; } rows.push({ id, owner: doc.owner, createdAt: doc.createdAt, status: doc.status }); }
    return rows.sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  }
  return { preview, apply, history, recoveryPreview, recover };
}
const defaultDistribution = () => { const service = require("./commands").getService(); return service.distribution ||= createDistribution(service); };
module.exports = { createDistribution, getDistribution: defaultDistribution };
