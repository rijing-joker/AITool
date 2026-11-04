"use strict";
// Preflight every native file, retain private recovery copies and roll back
// only values written by this transaction. Outside changes are never removed.
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const { withFileLock, writeFileAtomic } = require("../fs");
const { privateFile, privateDirectory } = require("./agy-fs");
const hash = value => crypto.createHash("sha256").update(value ?? "<missing>").digest("hex");
const read = file => fs.readFile(file, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; });
async function apply(app, writes, { alreadyLocked = [], writer = writeFileAtomic } = {}) {
  const identities = new Map();
  writes = writes.filter(row => {
    const key = require("./native-file-identity").identity(row.file.path);
    const prior = identities.get(key);
    if (prior && (prior.content !== row.content || prior.before !== row.before)) throw new Error("Conflicting writes to the same native file");
    if (prior) return false;
    identities.set(key, row); return true;
  });
  if (!writes.length) return { wrote: [], backups: [] };
  const files = [...new Set(writes.map(row => row.file.path))].sort();
  if (files.length !== writes.length) throw new Error("Duplicate native transaction files");
  const lock = (index, action) => index === files.length ? action() : alreadyLocked.includes(files[index]) ? lock(index + 1, action) : require("./native-save-lock").withNativeSaveLock(require("./native-save-lock").appForFile(files[index]), files[index], () => lock(index + 1, action));
  return lock(0, async () => {
    const root = path.join(require("./paths").providerSwitchRoot(), "native-recovery", `${app}-${crypto.randomUUID()}`);
    await privateDirectory(root, require("./paths").providerSwitchRoot());
    const manifest = { version: 1, app, state: "prepared", files: [] };
    const manifestFile = path.join(root, "manifest.json");
    const save = () => writeFileAtomic(manifestFile, JSON.stringify(manifest, null, 2) + "\n", { mode: 0o600 });
    const before = [];
    for (const [index, row] of writes.entries()) {
      await privateFile(row.file.path); const original = await read(row.file.path);
      if (Object.hasOwn(row, "before") && row.before !== original) throw new Error("Native configuration changed; reload before applying");
      before.push(original);
      const backup = original === null ? null : path.join(root, `${index}.bak`);
      if (backup) await writeFileAtomic(backup, original, { mode: 0o600 });
      manifest.files.push({ file: row.file.path, backup, beforeHash: hash(original), afterHash: hash(row.content), applied: false });
    }
    await save();
    try {
      for (const [index, row] of writes.entries()) {
        if (await read(row.file.path) !== before[index]) throw new Error("Native configuration changed during apply");
        await privateDirectory(path.dirname(row.file.path), path.parse(row.file.path).root);
        manifest.files[index].applied = true; await save();
        if (row.content === null) await fs.rm(row.file.path, { force: true });
        else await writer(row.file.path, row.content, { mode: 0o600 });
        if (await read(row.file.path) !== row.content) throw new Error("Native configuration write did not verify");
      }
      manifest.state = "complete"; await save();
      return { wrote: files, backups: manifest.files.map(row => row.backup).filter(Boolean), recovery: manifestFile };
    } catch (error) {
      let conflict = false;
      for (let index = writes.length - 1; index >= 0; index--) {
        if (!manifest.files[index].applied) continue;
        const current = await read(writes[index].file.path);
        if (current === before[index]) continue;
        if (current !== writes[index].content) { conflict = true; continue; }
        try { if (before[index] === null) await fs.rm(writes[index].file.path, { force: true }); else await writeFileAtomic(writes[index].file.path, before[index], { mode: 0o600 }); }
        catch { conflict = true; }
      }
      manifest.state = conflict ? "recoveryRequired" : "rolledBack"; await save();
      throw new Error(`${error.message}; ${conflict ? "outside changes kept; recovery required" : "native files rolled back"}. Recovery: ${manifestFile}`);
    }
  });
}
module.exports = { apply };
