"use strict";
// Runtime outputs are preserved across source updates. Lockfiles and vendored
// source remain part of the source fingerprint; no package scripts are run.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const RUNTIME = new Set(["node_modules", ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache"]);
// Treat these names as generated only in the right position. A folder
// named samples.pyc can still contain source, as can a file named .mypy_cache.
const pythonDirs = new Set(["__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache"]);
const bytecode = name => name.length > 4 && /\.py[co]$/i.test(name);
function isPythonArtifact(relative) {
  const parts = relative.split("/");
  return bytecode(parts.pop()) || parts.some(part => pythonDirs.has(part));
}
function copySourceEntry(file) {
  const info = fs.lstatSync(file), name = path.basename(file);
  if (info.isDirectory()) return !pythonDirs.has(name);
  return !info.isFile() || !bytecode(name);
}
function inspect(directory) {
  const hash = crypto.createHash("sha256"), dependencies = []; let count = 0, bytes = 0;
  const walk = (dir, relative = "") => {
    for (const name of fs.readdirSync(dir).sort()) {
      if ([".git", ".DS_Store", "Thumbs.db"].includes(name)) continue;
      const key = path.join(relative, name), file = path.join(dir, name), info = fs.lstatSync(file);
      if (++count > 10000) throw new Error("Skill source has too many entries");
      if (RUNTIME.has(name) && info.isDirectory() && !info.isSymbolicLink()) {
        dependencies.push({ path: key, identity: `${info.dev}:${info.ino}:${info.birthtimeMs}` }); continue;
      }
      if (info.isSymbolicLink() || !info.isDirectory() && !info.isFile()) throw new Error("Skill source contains unsupported links or special files");
      if (info.isFile() && bytecode(name)) continue;
      hash.update(`${key}\0${info.isDirectory() ? "dir" : info.mode & 0o111}\0`);
      if (info.isDirectory()) walk(file, key);
      else { bytes += info.size; if (bytes > 64 * 1024 * 1024) throw new Error("Skill source exceeds 64 MiB"); hash.update(fs.readFileSync(file)); }
      hash.update("\0");
    }
  };
  walk(directory);
  return { sourceHash: hash.digest("hex"), dependencyHash: crypto.createHash("sha256").update(JSON.stringify(dependencies)).digest("hex"), dependencies: dependencies.map(row => row.path) };
}
function preserve(previous, staged, expected) {
  const current = inspect(previous);
  if (JSON.stringify(current) !== JSON.stringify(expected)) throw new Error("Skill source changed during download; reload before updating");
  for (const relative of current.dependencies) if (fs.existsSync(path.join(staged, relative))) throw new Error("Downloaded skill includes a runtime directory; existing dependencies were kept");
  // Preserve each runtime tree by rename, without following its internal links.
  const moved = [];
  try {
    for (const relative of current.dependencies) {
      const target = path.join(staged, relative); fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.renameSync(path.join(previous, relative), target); moved.push(relative);
    }
  } catch (error) { restore(previous, staged, moved); throw error; }
  return moved;
}
function restore(previous, staged, moved) { for (const relative of [...moved].reverse()) fs.renameSync(path.join(staged, relative), path.join(previous, relative)); }
module.exports = { inspect, preserve, restore, RUNTIME, isPythonArtifact, copySourceEntry, bytecode };
