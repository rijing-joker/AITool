"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path");
const commands = require("../src/lib/provider-switch/commands"), { createDistribution } = require("../src/lib/provider-switch/command-distribution"), environments = require("../src/lib/provider-switch/config-environments");
async function fixture(t, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-command-library-")); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const roots = Object.fromEntries(["claude", "pi", "gemini", "opencode"].map(app => [app, path.join(root, app)]));
  await Promise.all(Object.values(roots).map(dir => fs.mkdir(dir)));
  const service = commands.createService({ root: () => path.join(root, "library-" + (environments.rootId() || "default")), ...options }), distribution = createDistribution(service);
  return { root, roots, service, distribution, run: action => environments.run(roots, action) };
}
async function save(service, extra = {}) { return service.save({ name: "review", description: "Review", prompt: "Review $1 and $ARGUMENTS", ...extra }, (await service.list()).revision); }
async function preview(service, distribution, id, apps) { const current = await service.list(); return distribution.preview({ id, apps, revision: current.revision, scope: current.scope }); }
test("native discovery and explicit import preserve source bytes, unknown fields and nested names without projection or execution", async t => {
  const f = await fixture(t); await f.run(async () => {
    const dir = path.join(f.roots.claude, "commands", "team"); await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, "review.md"), raw = "---\ndescription: Native review\nunknown: [keep, all]\n---\nReview $ARGUMENTS[0] and $ARGUMENTS\n"; await fs.writeFile(file, raw, { mode: 0o644 });
    const discovered = await f.service.discover(["claude"]); assert.equal(discovered.entries[0].nativeName, "team/review");
    const before = await f.service.list(), imported = await f.service.importNative(discovered.entries[0].id, "team/review", before.revision);
    assert.deepEqual(imported.row.apps, []); assert.equal(imported.row.prompt, "Review $1 and $ARGUMENTS\n"); assert.equal(await fs.readFile(file, "utf8"), raw);
    assert.equal((await f.service.list()).commands[0].distributed, false); assert.equal((await fs.stat(f.service.storeFile())).mode & 0o777, 0o600);
    assert.equal((await f.service.nativePreview(discovered.entries[0].id).catch(error => error.code)), "COMMAND_PREVIEW_EXPIRED");
    const plan = await preview(f.service, f.distribution, imported.row.id, ["claude"]); assert.equal(plan.changes[0].action, "adopt"); assert.equal(plan.changes[0].next, raw);
    await f.distribution.apply(plan.id, plan.revision); assert.equal(await fs.readFile(file, "utf8"), raw);
    const disable = await preview(f.service, f.distribution, imported.row.id, []); assert.equal(disable.changes[0].action, "restore"); await f.distribution.apply(disable.id, disable.revision);
    assert.equal(await fs.readFile(file, "utf8"), raw); assert.equal((await fs.stat(file)).mode & 0o777, 0o644);
  });
});
test("changed source/store/target revisions and symlinks fail before native files are modified", async t => {
  const f = await fixture(t); await f.run(async () => {
    const dir = path.join(f.roots.pi, "prompts"); await fs.mkdir(dir); const file = path.join(dir, "review.md"); await fs.writeFile(file, "Native $1");
    const native = await f.service.discover(["pi"]); await fs.writeFile(file, "Outside edit");
    await assert.rejects(f.service.importNative(native.entries[0].id, "review", (await f.service.list()).revision), /SOURCE_CHANGED/);
    const saved = await save(f.service), plan = await preview(f.service, f.distribution, saved.row.id, ["claude"]);
    const target = plan.changes[0].path; await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, "Unmanaged file");
    await assert.rejects(f.distribution.apply(plan.id, plan.revision), /PREVIEW_CHANGED|TARGET_EXISTS/); assert.equal(await fs.readFile(target, "utf8"), "Unmanaged file");
    await fs.rm(target); const symlink = path.join(f.roots.claude, "commands"); await fs.rm(symlink, { recursive: true }); await fs.symlink(dir, symlink);
    const blocked = await preview(f.service, f.distribution, saved.row.id, ["claude"]); assert.equal(blocked.errors[0].error, "COMMAND_SYMLINK");
    await assert.rejects(f.service.save({ ...saved.row, prompt: "new" }, '"old"'), /STORE_CHANGED/);
  });
});
test("OpenCode discovers both native directory spellings recursively and refuses source identity changes", async t => {
  const f = await fixture(t); await f.run(async () => {
    for (const directory of ["command", "commands"]) {
      const dir = path.join(f.roots.opencode, directory, "team"); await fs.mkdir(dir, { recursive: true }); await fs.writeFile(path.join(dir, "review.md"), "Native $1 and $2");
    }
    const found = await f.service.discover(["opencode"]); assert.equal(found.entries.length, 2); assert.ok(found.entries.every(row => row.nativeName === "team/review"));
    const value = await f.service.nativePreview(found.entries[0].id); assert.match(value.row.prompt, /Native/);
    const file = path.join(f.roots.opencode, "commands", "team", "review.md"); await fs.rename(file, file + ".old"); await fs.writeFile(file, "Native $1 and $2");
    await assert.rejects(f.service.nativePreview(found.entries[0].id), /SOURCE_CHANGED/);
  });
});
test("two-client create, explicit recovery, renamed command and disable retain ownership and outside edits", async t => {
  const f = await fixture(t); await f.run(async () => {
    const saved = await save(f.service), planned = await preview(f.service, f.distribution, saved.row.id, ["claude", "pi"]), applied = await f.distribution.apply(planned.id, planned.revision);
    assert.equal(applied.status, "completed"); const claude = planned.changes.find(row => row.app === "claude"), pi = planned.changes.find(row => row.app === "pi");
    assert.match(await fs.readFile(claude.path, "utf8"), /\$ARGUMENTS\[0\]/); assert.match(await fs.readFile(pi.path, "utf8"), /\$1/);
    const recovery = await f.distribution.recoveryPreview(applied.recoveryId); assert.deepEqual(recovery.errors, []); await f.distribution.recover(applied.recoveryId, recovery.revision);
    await assert.rejects(fs.stat(claude.path), { code: "ENOENT" }); await assert.rejects(fs.stat(pi.path), { code: "ENOENT" }); assert.deepEqual((await f.service.get(saved.row.id)).row.apps, []);
    const again = await preview(f.service, f.distribution, saved.row.id, ["claude", "pi"]); await f.distribution.apply(again.id, again.revision);
    const renamed = await save(f.service, { ...saved.row, name: "renamed" }); const rename = await preview(f.service, f.distribution, renamed.row.id, ["claude", "pi"]); await f.distribution.apply(rename.id, rename.revision);
    await assert.rejects(fs.stat(claude.path), { code: "ENOENT" }); const newClaude = rename.changes.find(row => row.app === "claude" && row.action === "create"); await fs.writeFile(newClaude.path, "Outside user edit");
    const disabled = await preview(f.service, f.distribution, saved.row.id, []); assert.ok(disabled.errors.some(row => row.error === "COMMAND_TARGET_CHANGED"));
    await assert.rejects(f.distribution.apply(disabled.id, disabled.revision), /TARGET_CHANGED/); assert.equal(await fs.readFile(newClaude.path, "utf8"), "Outside user edit");
    await assert.rejects(f.service.remove(saved.row.id, (await f.service.list()).revision), /DISTRIBUTED/);
  });
});
test("multi-file and post-store failures roll back all owned files and the local library through durable private recovery", async t => {
  for (const stage of ["after-journal", "after-pending", "after-file", "after-store"]) {
    const f = await fixture(t, { onStep: async (current, index) => { if (current === stage && (stage !== "after-file" || index === 1)) throw new Error("injected phase failure"); } });
    await f.run(async () => {
      const saved = await save(f.service), before = await fs.readFile(f.service.storeFile(), "utf8"), plan = await preview(f.service, f.distribution, saved.row.id, ["claude", "pi"]);
      const result = await f.distribution.apply(plan.id, plan.revision); assert.equal(result.status, "restored"); assert.equal(await fs.readFile(f.service.storeFile(), "utf8"), before);
      for (const target of plan.changes) await assert.rejects(fs.stat(target.path), { code: "ENOENT" });
      const journal = path.join(f.service.root(), "command-backups", result.recoveryId, "manifest.json"); assert.equal((await fs.stat(journal)).mode & 0o777, 0o600); assert.equal(JSON.parse(await fs.readFile(journal, "utf8")).status, "restored");
    });
  }
});
test("an outside edit during failure is preserved and leaves an explicit recoverable journal", async t => {
  const f = await fixture(t, { onStep: async (stage, index, change) => { if (stage === "after-file" && index === 0) { await fs.writeFile(change.path, "External concurrent edit"); throw new Error("injected failure"); } } });
  await f.run(async () => {
    const saved = await save(f.service), plan = await preview(f.service, f.distribution, saved.row.id, ["claude", "pi"]), result = await f.distribution.apply(plan.id, plan.revision);
    assert.equal(result.status, "recovery-required"); assert.equal((await f.service.list()).pending, result.recoveryId); assert.equal(await fs.readFile(plan.changes[0].path, "utf8"), "External concurrent edit");
    const recovery = await f.distribution.recoveryPreview(result.recoveryId); assert.equal(recovery.errors[0].error, "COMMAND_TARGET_CHANGED"); await assert.rejects(f.distribution.recover(result.recoveryId, recovery.revision), /TARGET_CHANGED/);
    await assert.rejects(save(f.service, { name: "another" }), /RECOVERY_REQUIRED/);
  });
});
test("scoped libraries and imported portable backups do not carry source paths, ownership or automatic distribution", async t => {
  const f = await fixture(t); await f.run(async () => {
    const saved = await save(f.service), plan = await preview(f.service, f.distribution, saved.row.id, ["claude"]); await f.distribution.apply(plan.id, plan.revision);
    const portable = commands.importable((await f.service.load()).state); assert.deepEqual(portable.commands[0].apps, []); assert.deepEqual(portable.owned, {}); assert.equal(portable.pending, null); assert.equal(portable.commands[0].origin, undefined);
    await environments.run({ claude: path.join(f.root, "other") }, async () => { assert.equal((await f.service.list()).commands.length, 0); await assert.rejects(f.distribution.apply(plan.id, plan.revision), /PREVIEW_EXPIRED|SCOPE_CHANGED/); });
  });
});
