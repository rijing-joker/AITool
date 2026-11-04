"use strict";
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const { withFileLock, writeFileAtomic, ensureDir } = require("../fs");
const indexOf = row => String(row.auth_index ?? row.authIndex ?? "");
const identity = row => {
  const id = String(row.id || "");
  if (!id && !indexOf(row)) return null;
  return crypto.createHash("sha256").update(JSON.stringify([row.provider || row.type, id, indexOf(row), row.email || row.account || ""])).digest("hex");
};
function normalizeTags(value) {
  if (!Array.isArray(value) || value.length > 12) throw new Error("Use at most twelve credential tags");
  const tags = value.map(tag => {
    if (typeof tag !== "string" || /[\x00-\x1f\x7f]/.test(tag) || tag.trim().length > 32) throw new Error("Invalid credential tag");
    return tag.trim();
  }).filter(Boolean);
  return [...new Set(tags)].sort();
}
function createTagStore(file = path.join(require("./paths").proxyRoot, "credential-tags.json")) {
  async function read() {
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 512 * 1024) throw new Error("Invalid credential tags file");
      const doc = JSON.parse(await fs.readFile(file, "utf8"));
      if (!doc || typeof doc !== "object" || Array.isArray(doc) || Object.keys(doc).length > 2000) throw new Error("Invalid credential tags file");
      for (const [key, tags] of Object.entries(doc)) { if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid credential identity"); doc[key] = normalizeTags(tags); }
      return doc;
    } catch (error) { if (error.code === "ENOENT") return {}; throw error; }
  }
  return {
    async decorate(rows) {
      const saved = await read();
      return rows.map(row => ({ ...row, tags: saved[identity(row)] || row.tags || [], tagIdentity: identity(row) }));
    },
    async set(selections, tags, rows) {
      const values = normalizeTags(tags);
      if (!Array.isArray(selections) || !selections.length || selections.length > 500) throw new Error("Select credentials to tag");
      const ids = selections.map(selected => {
        const matches = rows.filter(row => indexOf(row) === String(selected.authIndex) && identity(row) === selected.identity);
        if (matches.length !== 1 || !identity(matches[0])) throw new Error("Credential identity changed; reload before tagging");
        return identity(matches[0]);
      });
      await require("../provider-switch/agy-fs").privateFile(file);
      await ensureDir(path.dirname(file));
      await withFileLock(file, async () => {
        const doc = await read();
        for (const id of ids) { if (values.length) doc[id] = values; else delete doc[id]; }
        // Remove identities no longer present in the authoritative snapshot.
        const live = new Set(rows.map(identity));
        for (const id of Object.keys(doc)) if (!live.has(id)) delete doc[id];
        await writeFileAtomic(file, JSON.stringify(doc), { mode: 0o600 });
      });
      return { updated: ids.length };
    },
  };
}
module.exports = { createTagStore, normalizeTags, identity };
