"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const { assertClosed } = require("../src/lib/agy-session-occupancy");
test("exited process ESRCH is ignored while unreadable and actively opened native sessions remain blocked", { skip: process.platform !== "linux" }, async t => {
  const proc = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-agy-proc-")); t.after(() => fs.rm(proc, { recursive: true, force: true }));
  const directory = path.join(proc, "100"), comm = path.join(directory, "comm"); await fs.mkdir(path.join(directory, "fd"), { recursive: true }); await fs.writeFile(comm, "node\n");
  const ctx = { root: path.join(proc, "native"), brain: path.join(proc, "native", "brain", "fixture"), source: path.join(proc, "native", "brain", "fixture", "transcript.jsonl"), id: "fixture" }, original = fs.readFile;
  try {
    fs.readFile = async (file, ...args) => { if (file === comm) throw Object.assign(new Error("exited"), { code: "ESRCH" }); return original(file, ...args); };
    await assertClosed(ctx, { proc, ownPid: 999 });
    fs.readFile = async (file, ...args) => { if (file === comm) throw Object.assign(new Error("unreadable"), { code: "EACCES" }); return original(file, ...args); };
    await assert.rejects(assertClosed(ctx, { proc, ownPid: 999 }), { code: "AGY_DELETE_BUSY" });
    fs.readFile = original; await fs.symlink(ctx.source, path.join(directory, "fd", "3"));
    await assert.rejects(assertClosed(ctx, { proc, ownPid: 999 }), { code: "AGY_DELETE_BUSY" });
  } finally { fs.readFile = original; }
});
