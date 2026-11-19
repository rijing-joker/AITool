"use strict";
const fs = require("node:fs/promises"), path = require("node:path");
const constants = require("node:fs").constants;
const { hash } = require("./command-adapters");
const fail = code => Object.assign(new Error(code), { code });
async function boundary(target, root) {
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith(".." + path.sep) || relative === ".." || path.isAbsolute(relative)) throw fail("COMMAND_PATH_ESCAPE");
  // Refuse symlinks at any existing ancestor, including a redirected native
  // root. Explicit config environments already require unredirected roots.
  let current = path.parse(root).root;
  for (const part of path.relative(current, target).split(path.sep)) {
    current = path.join(current, part);
    const stat = await fs.lstat(current).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    if (stat?.isSymbolicLink()) throw fail("COMMAND_SYMLINK");
    if (current !== target && stat && !stat.isDirectory()) throw fail("COMMAND_PATH_ESCAPE");
  }
}
async function read(target, root, limit = 100000) {
  await boundary(target, root);
  let stat; try { stat = await fs.lstat(target); } catch (error) { if (error.code === "ENOENT") return { content: null, hash: null, mode: null }; throw error; }
  if (!stat.isFile() || stat.size > limit) throw fail("COMMAND_FILE_UNAVAILABLE");
  const handle = await fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const opened = await handle.stat(); if (opened.ino !== stat.ino || opened.dev !== stat.dev || opened.size > limit) throw fail("COMMAND_FILE_CHANGED");
    const data = await handle.readFile(); if (data.length > limit) throw fail("COMMAND_FILE_UNAVAILABLE");
    const after = await handle.stat(); if (after.size !== opened.size || after.mtimeMs !== opened.mtimeMs) throw fail("COMMAND_FILE_CHANGED");
    await boundary(target, root);
    const current = await fs.lstat(target); if (current.ino !== after.ino || current.dev !== after.dev || current.size !== after.size || current.mtimeMs !== after.mtimeMs) throw fail("COMMAND_FILE_CHANGED");
    let content; try { content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data); } catch { throw fail("COMMAND_NATIVE_FORMAT"); }
    return { content, hash: hash(data), mode: opened.mode & 0o777, identity: [after.dev, after.ino, after.size, after.mtimeMs] };
  } finally { await handle.close(); }
}
module.exports = { boundary, read, fail };
