"use strict";
// Unix flock locks belong to the open file description. The helper acquires
// the inherited descriptor; our descriptor keeps that same lock until close.
const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const fail = code => Object.assign(new Error(code), { code, status: 409 });

async function acquire(file, { platform = process.platform, spawnImpl = spawn } = {}) {
  if (!["linux", "darwin"].includes(platform)) throw fail("NATIVE_LOCK_UNAVAILABLE");
  if (!path.isAbsolute(file)) throw fail("NATIVE_LOCK_PATH");
  // The caller validates its configured root; never follow a leaf symlink.
  const handle = await fs.open(file, constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
  let closed = false;
  const release = async () => { if (!closed) { closed = true; await handle.close(); } };
  try {
    const initial = await handle.stat();
    if (!initial.isFile()) throw fail("NATIVE_LOCK_PATH");
    const command = platform === "linux" ? "/usr/bin/flock" : "/usr/bin/python3";
    const args = platform === "linux" ? ["--exclusive", "--nonblock", "--conflict-exit-code", "73", "3"] :
      ["-c", "import fcntl,sys\ntry: fcntl.flock(3,fcntl.LOCK_EX|fcntl.LOCK_NB)\nexcept BlockingIOError: sys.exit(73)"];
    await new Promise((resolve, reject) => {
      let done = false;
      const child = spawnImpl(command, args, { stdio: ["ignore", "ignore", "ignore", handle.fd], windowsHide: true });
      const finish = error => { if (done) return; done = true; clearTimeout(timer); error ? reject(error) : resolve(); };
      const timer = setTimeout(() => { child.kill("SIGKILL"); finish(fail("NATIVE_LOCK_TIMEOUT")); }, 5000);
      child.once("error", () => finish(fail("NATIVE_LOCK_UNAVAILABLE")));
      child.once("close", code => finish(code === 0 ? null : fail(code === 73 ? "NATIVE_LOCK_BUSY" : "NATIVE_LOCK_UNAVAILABLE")));
    });
    const assertHeld = async () => {
      if (closed) throw fail("NATIVE_LOCK_LOST");
      const current = await fs.lstat(file);
      if (!current.isFile() || current.isSymbolicLink() || current.dev !== initial.dev || current.ino !== initial.ino)
        throw fail("NATIVE_LOCK_LOST");
    };
    await assertHeld();
    return { assertHeld, release, dev: initial.dev, ino: initial.ino };
  } catch (error) { await release(); throw error; }
}

async function withLock(file, action, options) {
  const lease = await acquire(file, options);
  try { return await action(lease); } finally { await lease.release(); }
}
module.exports = { acquire, withLock };
