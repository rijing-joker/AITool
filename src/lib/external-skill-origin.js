"use strict";
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), crypto = require("node:crypto");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
// A same-name lock entry alone is insufficient. Require a bounded, regular
// lock and an unredirected tree whose files were written in that install.
function externalOrigin(name, directory, { home = os.homedir() } = {}) {
  try {
    const file = path.join(home, ".agents", ".skill-lock.json"), info = fs.lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 256 * 1024) return null;
    const entry = JSON.parse(fs.readFileSync(file, "utf8"))?.skills?.[name];
    if (entry?.sourceType !== "github" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?$/.test(entry.source || "")) return null;
    const source = entry.source.replace(/\.git$/, ""), [repoOwner, repoName] = source.split("/");
    const marker = String(entry.skillPath || "").replaceAll("\\", "/");
    if (!(marker === "SKILL.md" || marker.endsWith("/SKILL.md")) || marker.startsWith("/") || marker.split("/").some(part => !part || part === "." || part === "..")) return null;
    const at = Date.parse(entry.updatedAt || entry.installedAt);
    if (!Number.isFinite(at) || at > Date.now() + 60000) return null;
    let count = 0, near = false;
    const walk = root => {
      for (const child of fs.readdirSync(root)) {
        const current = path.join(root, child), stat = fs.lstatSync(current);
        if (++count > 10000 || stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) throw new Error();
        if (stat.isDirectory()) walk(current);
        else {
          if (stat.mtimeMs > at + 5000) throw new Error();
          if (Math.abs(stat.mtimeMs - at) <= 5000) near = true;
        }
      }
    };
    walk(directory);
    if (!near || !fs.statSync(path.join(directory, "SKILL.md")).isFile()) return null;
    return { repoOwner, repoName, repoBranch: /^[\w./-]+$/.test(entry.sourceRef || "") ? entry.sourceRef : "main", sourceDirectory: path.posix.dirname(marker),
      externalOrigin: { lock: file, entryHash: hash(JSON.stringify(entry)), contentHash: require("./shared-skills").treeHash(directory) } };
  } catch { return null; }
}
function verifyOrigin(row, directory) {
  const receipt = row.externalOrigin;
  if (!receipt) return;
  const expected = path.join(os.homedir(), ".agents", ".skill-lock.json");
  if (receipt.lock !== expected || require("./shared-skills").treeHash(directory) !== receipt.contentHash) throw new Error("External skill changed after ownership verification; keep it and import its source explicitly");
  const stat = fs.lstatSync(expected);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256 * 1024) throw new Error("External skills lock changed");
  const entry = JSON.parse(fs.readFileSync(expected, "utf8"))?.skills?.[row.directory];
  if (hash(JSON.stringify(entry || null)) !== receipt.entryHash) throw new Error("External skills lock changed; reload its source before updating");
  const source = require("./skill-repository").fromSkill(row);
  if (source.forge !== "github" || source.host !== "github.com" || entry?.sourceType !== "github" || entry.source?.replace(/\.git$/, "") !== `${source.namespace}/${source.repository}`) throw new Error("External receipt does not verify this repository source");
}
module.exports = { externalOrigin, verifyOrigin };
