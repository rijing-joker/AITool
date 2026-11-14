"use strict";
const fs = require("node:fs"), path = require("node:path");
function header(file) {
  let fd;
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    fd = fs.openSync(file, "r");
    const bytes = Buffer.alloc(65536), count = fs.readSync(fd, bytes, 0, bytes.length, 0);
    const end = bytes.subarray(0, count).indexOf(10);
    if (end < 0) return null;
    const row = JSON.parse(bytes.subarray(0, end).toString("utf8"));
    return row?.type === "session" ? row : null;
  } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}
function parent(file) {
  const raw = header(file)?.parentSession;
  return typeof raw === "string" && raw.length <= 4096 && !raw.includes("\0") ? path.resolve(path.dirname(file), raw) : null;
}
function externalFiles(agentDir, knownFiles, home) {
  let root;
  try {
    const config = path.join(agentDir, "extensions/subagent/config.json");
    if (!fs.lstatSync(config).isFile() || fs.statSync(config).size > 65536) return [];
    const raw = JSON.parse(fs.readFileSync(config, "utf8")).defaultSessionDir;
    if (typeof raw !== "string") return [];
    root = raw.startsWith("~/") ? path.join(home, raw.slice(2)) : raw;
    if (!path.isAbsolute(root) || path.resolve(root) === path.parse(root).root || path.resolve(root) === path.resolve(home)) return [];
    if (!fs.lstatSync(root).isDirectory()) return [];
  } catch { return []; }
  const candidates = [], stack = [[root, 0]];
  let visited = 0;
  while (stack.length) {
    const [dir, depth] = stack.pop();
    if (depth > 8 || ++visited > 10000) throw new Error("Pi external session directory exceeds discovery limits");
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) stack.push([path.join(dir, entry.name), depth + 1]);
      else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        if (candidates.length >= 10000) throw new Error("Pi external session file limit exceeded");
        const file = path.join(dir, entry.name), owner = parent(file);
        if (owner) candidates.push({ file, owner });
      }
    }
  }
  const known = new Set(knownFiles.map(file => path.resolve(file))), found = [];
  for (let depth = 0; depth < 8; depth++) {
    let changed = false;
    for (const row of candidates) if (!known.has(row.file) && known.has(row.owner)) { known.add(row.file); found.push(row.file); changed = true; }
    if (!changed) break;
  }
  return found;
}
function groups(files) {
  const known = new Set(files.map(file => path.resolve(file))), parents = new Map();
  for (const file of files) { const owner = parent(file); if (owner && known.has(owner) && owner !== path.resolve(file)) parents.set(file, owner); }
  const result = new Map();
  for (const file of files) {
    let owner = file; const seen = new Set();
    while (parents.has(owner) && seen.size < 8 && !seen.has(owner)) { seen.add(owner); owner = parents.get(owner); }
    if (parents.has(owner)) owner = file;
    const list = result.get(owner) || []; list.push(file); result.set(owner, list);
  }
  return result;
}
module.exports = { header, parent, externalFiles, groups };
