"use strict";
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const { referenceNames, cachedEnvironment } = require("./mcp-envrefs");
function revision(row) {
  const env = cachedEnvironment();
  return crypto.createHash("sha256").update(JSON.stringify([row.server, referenceNames(row.server).map(name => [name, env[name] || null])])).digest("hex");
}
function createMetadataCache({ file = null } = {}) {
  let rows, pending = Promise.resolve();
  const load = async () => {
    if (rows) return;
    if (!file) { rows = []; return; }
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 512 * 1024) throw new Error();
      const value = JSON.parse(await fs.readFile(file, "utf8"));
      rows = Array.isArray(value) && value.length <= 100 ? value.filter(row => row && typeof row.id === "string" && row.id.length <= 128 && /^[a-f0-9]{64}$/.test(row.revision) && Number.isFinite(row.capturedAt) && row.capturedAt <= Date.now() && typeof row.title === "string" && row.title.length <= 128 && Array.isArray(row.tools) && row.tools.length <= 12 && row.tools.every(tool => tool && typeof tool.name === "string" && tool.name.length <= 128 && typeof tool.description === "string" && tool.description.length <= 160)) : [];
    } catch { rows = []; }
  };
  const clean = (value, row, size) => {
    let text = typeof value === "string" ? value.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, size) : "";
    const env = cachedEnvironment();
    for (const secret of [...referenceNames(row.server).map(name => env[name]), ...Object.values(row.server.env || {}), ...Object.values(row.server.headers || {})]) {
      if (typeof secret === "string" && secret.length >= 4) { text = text.split(secret).join("[redacted]"); const token = secret.replace(/^Bearer /i, ""); if (token.length >= 4) text = text.split(token).join("[redacted]"); }
    }
    return text;
  };
  return {
    async remember(row, info, tools) {
      await load();
      const data = { id: row.id, revision: revision(row), capturedAt: Date.now(), title: clean(info?.title || info?.name, row, 128),
        tools: tools.slice(0, 12).map(tool => ({ name: clean(tool.name, row, 128), description: clean(tool.description, row, 160) })) };
      rows = [data, ...rows.filter(value => value.id !== row.id)].slice(0, 100);
      if (!file) return;
      pending = pending.catch(() => {}).then(async () => {
        await require("./agy-fs").privateFile(file);
        await require("../fs").ensureDir(path.dirname(file));
        await require("../fs").writeFileAtomic(file, JSON.stringify(rows), { mode: 0o600 });
      });
      await pending.catch(() => {});
    },
    async instructions(servers) {
      await load();
      return servers.slice(0, 100).map(row => {
        const saved = rows.find(value => value.id === row.id && value.revision === revision(row) && Date.now() - value.capturedAt < 7 * 86400000);
        return `${clean(row.name || row.id, row, 128)} (${row.id}): ${clean(row.description, row, 500)}${saved ? ` · ${clean(saved.title, row, 128)}; ${saved.tools.map(tool => `${clean(tool.name, row, 128)}: ${clean(tool.description, row, 160)}`).join("; ")}` : ""}`;
      }).join("\n").slice(0, 24000);
    },
  };
}
module.exports = { createMetadataCache };
