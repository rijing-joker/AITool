"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const { execFile } = require("node:child_process"), { promisify } = require("node:util");
const native = require("../src/lib/native-advisory-lock");
test("an inherited flock descriptor stays held after the helper exits and releases on close", { skip: process.platform !== "linux" }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-native-lock-"));
  try {
    const file = path.join(dir, "presence.lock"), lease = await native.acquire(file);
    await assert.rejects(native.acquire(file), { code: "NATIVE_LOCK_BUSY" });
    await assert.rejects(promisify(execFile)("/usr/bin/flock", ["-n", file, "/usr/bin/true"]), error => error.code === 1);
    await lease.assertHeld(); await lease.release();
    await promisify(execFile)("/usr/bin/flock", ["-n", file, "/usr/bin/true"]);
    await native.withLock(file, async lock => { await lock.assertHeld(); throw new Error("action failed"); }).catch(error => assert.equal(error.message, "action failed"));
    await promisify(execFile)("/usr/bin/flock", ["-n", file, "/usr/bin/true"]);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
test("a replaced presence inode and redirected leaf cannot authorize a mutation", { skip: process.platform !== "linux" }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-native-lock-"));
  try {
    const file = path.join(dir, "presence.lock"), lease = await native.acquire(file);
    await fs.rename(file, file + ".old"); await fs.writeFile(file, "");
    await assert.rejects(lease.assertHeld(), { code: "NATIVE_LOCK_LOST" }); await lease.release();
    await fs.unlink(file); await fs.symlink(file + ".old", file);
    await assert.rejects(native.acquire(file));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
