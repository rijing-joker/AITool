"use strict";
const fs = require("node:fs"), path = require("node:path");

// Existing hard links share an inode; absent files use the resolved nearest
// parent. This happens before taking locks or making recovery copies.
function identity(file) {
  try {
    const stat = fs.statSync(file);
    if (stat.ino) return `${stat.dev}:${stat.ino}`;
    return fs.realpathSync(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    let parent = path.dirname(file), suffix = [path.basename(file)];
    for (;;) {
      try { return path.join(fs.realpathSync(parent), ...suffix); }
      catch (parentError) {
        if (parentError.code !== "ENOENT") throw parentError;
        suffix.unshift(path.basename(parent));
        const next = path.dirname(parent);
        if (next === parent) throw parentError;
        parent = next;
      }
    }
  }
}
function uniqueFiles(files) {
  const seen = new Set();
  return files.filter(file => {
    const key = identity(file.path);
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}
module.exports = { identity, uniqueFiles };
