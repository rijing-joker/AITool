"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path"), crypto = require("node:crypto");
const paths = require("../src/lib/provider-switch/paths"), commands = require("../src/lib/provider-switch/commands"), backup = require("../src/lib/provider-switch/backup-export"), environments = require("../src/lib/provider-switch/config-environments");
const { createDistribution } = require("../src/lib/provider-switch/command-distribution"), { withFileLock } = require("../src/lib/fs");
const PASS = "temporary-test-passphrase";
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-command-backup-")); t.after(() => fs.rm(root, { recursive: true, force: true }));
  t.mock.method(paths, "providerSwitchRoot", () => root);
  const service = commands.createService({ root });
  return { root, service, run: action => environments.run({ claude: path.join(root, "native") }, action) };
}
function rewrite(payload, update) {
  const key = crypto.scryptSync(PASS, Buffer.from(payload.kdf.salt, "base64"), 32, { N: 16384, r: 8, p: 1 });
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(payload.iv, "base64")); decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
  const data = JSON.parse(Buffer.concat([decipher.update(Buffer.from(payload.ciphertext, "base64")), decipher.final()]).toString()); update(data.stores);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, Buffer.from(payload.iv, "base64"));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
  return { ...payload, ciphertext: ciphertext.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}
test("encrypted command roundtrip strips machine ownership, retains native bytes and never distributes on import", async t => {
  const f = await fixture(t); await f.run(async () => {
    const raw = "---\ndescription: Original\nunknown: [keep, all]\n---\nNative $ARGUMENTS[0]\n", dir = path.join(f.root, "native", "commands");
    await fs.mkdir(dir, { recursive: true }); await fs.writeFile(path.join(dir, "review.md"), raw, { mode: 0o644 });
    const source = await f.service.discover(["claude"]), saved = await f.service.importNative(source.entries[0].id, "review", (await f.service.list()).revision), dist = createDistribution(f.service), inventory = await f.service.list();
    const plan = await dist.preview({ id: saved.row.id, apps: ["claude"], revision: inventory.revision, scope: inventory.scope }); await dist.apply(plan.id, plan.revision);
    const payload = await backup.exportEncrypted(PASS); assert.ok(!JSON.stringify(payload).includes("Native"));
    // Same-host restore keeps existing ownership usable for explicit disable.
    await backup.importEncrypted(PASS, payload);
    const current = await f.service.list(), disable = await dist.preview({ id: saved.row.id, apps: [], revision: current.revision, scope: current.scope }); await dist.apply(disable.id, disable.revision);
    assert.equal(await fs.readFile(path.join(dir, "review.md"), "utf8"), raw); assert.equal((await fs.stat(path.join(dir, "review.md"))).mode & 0o777, 0o644);
    await fs.rm(f.service.storeFile()); await fs.rm(path.join(f.root, "command-backups"), { recursive: true }); await fs.rm(dir, { recursive: true });
    await backup.importEncrypted(PASS, payload);
    const restored = await f.service.load(); assert.deepEqual(restored.state.owned, {}); assert.equal(restored.state.commands[0].origin, undefined); assert.deepEqual(restored.state.commands[0].apps, []); assert.equal(restored.state.commands[0].native.raw, raw);
    await assert.rejects(fs.stat(dir), { code: "ENOENT" }); assert.equal((await fs.stat(f.service.storeFile())).mode & 0o777, 0o600);
  });
});
test("invalid command meaning and malformed later stores reject encrypted import before replacing providers", async t => {
  const f = await fixture(t); const provider = path.join(f.root, "providers.json");
  await fs.writeFile(provider, '{"version":1,"marker":"before"}'); await f.service.save({ name: "review", description: "", prompt: "Body" }, (await f.service.list()).revision);
  const payload = await backup.exportEncrypted(PASS); await fs.writeFile(provider, '{"version":1,"marker":"keep"}');
  for (const broken of [rewrite(payload, stores => { const state = JSON.parse(stores["commands.json"]); state.commands[0].prompt = ""; stores["commands.json"] = JSON.stringify(state); }), rewrite(payload, stores => { stores["profiles.json"] = "{broken"; })]) {
    await assert.rejects(backup.importEncrypted(PASS, broken)); assert.equal(await fs.readFile(provider, "utf8"), '{"version":1,"marker":"keep"}');
  }
});
test("command mutation while import awaits its lock is validated before any other store changes", async t => {
  const f = await fixture(t), provider = path.join(f.root, "providers.json"); await fs.writeFile(provider, '{"marker":"backup"}');
  await f.service.save({ name: "review", description: "", prompt: "Body" }, (await f.service.list()).revision); const payload = await backup.exportEncrypted(PASS);
  await fs.writeFile(provider, '{"marker":"keep"}'); let importing;
  await withFileLock(f.service.storeFile(), async () => {
    importing = backup.importEncrypted(PASS, payload); importing.catch(() => {});
    const state = (await f.service.load()).state; state.pending = crypto.randomUUID(); await f.service.write(state);
  });
  await assert.rejects(importing, /RECOVERY_REQUIRED/); assert.equal(await fs.readFile(provider, "utf8"), '{"marker":"keep"}');
});
