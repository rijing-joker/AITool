"use strict";
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const { constants } = require("node:fs");
const invalid = () => Object.assign(new Error("AGY_DELETE_RECOVERY_INVALID"), { code: "AGY_DELETE_RECOVERY_INVALID", status: 409 });
// Bound allocation before reading, and reject redirected or growing files.
async function read(file, limit, { private: secret = false } = {}) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size > limit || secret && ((before.mode & 0o077) || process.getuid && before.uid !== process.getuid())) throw invalid();
    const bytes = Buffer.alloc(before.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await handle.stat(), leaf = await fs.lstat(file);
    if (offset !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs || leaf.isSymbolicLink() || leaf.ino !== before.ino || leaf.dev !== before.dev) throw invalid();
    return bytes.subarray(0, offset);
  } finally { await handle.close(); }
}
async function syncDirectory(directory) {
  if (process.platform === "win32") return;
  const handle = await fs.open(directory, "r"); try { await handle.sync(); } finally { await handle.close(); }
}
// Recovery intent is flushed before the corresponding native mutation.
async function write(file, bytes) {
  const temporary = path.join(path.dirname(file), ".aitool-recovery-" + crypto.randomUUID());
  let handle;
  try {
    handle = await fs.open(temporary, "wx", 0o600);
    await handle.writeFile(bytes); await handle.sync(); await handle.close(); handle = null;
    await fs.rename(temporary, file);
    await syncDirectory(path.dirname(file));
  } finally { await handle?.close(); await fs.rm(temporary, { force: true }); }
}
module.exports = { write, read, syncDirectory };
