"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path");
const { createService } = require("../src/lib/provider-switch/cloud-plan-accounts");
const quota = { status: "active", tiers: [], resources: [{ id: "fixture-month", remaining: 0, total: 100, unit: "credits" }], packs: [{ id: "fixture-gift", kind: "gift", remaining: 20, total: 20, unit: "credits" }, { id: "fixture-paid", kind: "purchased", remaining: null, total: null, unit: "credits" }] };
async function setup(t, query) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-qianfan-account-")), root = path.join(base, "private"), file = path.join(root, "cloud-plan-accounts.json");
  const service = createService({ root, qianfanQuery: query }); t.after(async () => { await service.close(); await fs.rm(base, { recursive: true, force: true }); }); return { root, file, service };
}
test("Qianfan explicit validation stores renewed private Cookie and local status never requests the console", async t => {
  let calls = 0;
  const { file, service } = await setup(t, async ({ consoleCookie }) => { calls++; assert.equal(consoleCookie, "session=fixture-old"); return { quota, credential: "session=fixture-new" }; });
  const initial = await service.list(); assert.equal(calls, 0);
  const saved = await service.connect({ kind: "qianfan", label: "Qianfan", credential: "session=fixture-old" }, initial.revision, initial.scope);
  assert.equal(calls, 1); assert.equal(JSON.stringify(saved).includes("session="), false); assert.equal(JSON.parse(await fs.readFile(file)).accounts[0].credential, "session=fixture-new"); assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  await service.list(); assert.equal(calls, 1);
});
test("query Cookie renewal is revision checked, returns redacted inventory and preserves independent packs", async t => {
  let calls = 0;
  const { service, file } = await setup(t, async ({ consoleCookie }) => ({ quota, credential: ++calls === 1 ? consoleCookie : "session=fixture-renewed" }));
  const initial = await service.list(), saved = await service.connect({ kind: "qianfan", label: "Qianfan", credential: "session=fixture" }, initial.revision, initial.scope), id = saved.accounts[0].id;
  const result = await service.query(id, { revision: saved.revision, expectedScope: saved.scope });
  assert.deepEqual(result.quota.packs, quota.packs); assert.ok(result.inventory.revision !== saved.revision); assert.equal(JSON.stringify(result).includes("session="), false);
  assert.equal(JSON.parse(await fs.readFile(file)).accounts[0].credential, "session=fixture-renewed");
  await assert.rejects(service.remove(id, saved.revision, saved.scope), { code: "CLOUD_PLAN_STORE_CHANGED" });
  await service.remove(id, result.inventory.revision, saved.scope);
});
test("ended Qianfan auth retains stale facts and persists the ended marker; a successful query clears it", async t => {
  let failed = false;
  const { service, file, root } = await setup(t, async ({ consoleCookie }) => { if (failed) throw Object.assign(Error("private response"), { code: "AUTH_EXPIRED" }); return { quota, credential: consoleCookie }; });
  const initial = await service.list(), saved = await service.connect({ kind: "qianfan", label: "Qianfan", credential: "session=fixture" }, initial.revision, initial.scope), id = saved.accounts[0].id;
  await service.query(id); failed = true;
  const failure = await service.query(id, { bypassCache: true }); assert.equal(failure.stale, true); assert.deepEqual(failure.lastGood, quota); assert.ok(failure.inventory.accounts[0].endedAt);
  const restarted = createService({ root }); t.after(() => restarted.close()); assert.equal((await restarted.list()).accounts[0].lastError, "AUTH_EXPIRED");
  assert.ok(JSON.parse(await fs.readFile(file)).accounts[0].endedAt);
  failed = false; const fresh = await service.query(id, { bypassCache: true }); assert.equal(fresh.ok, true); assert.equal(fresh.inventory.accounts[0].expired, false); assert.equal(JSON.parse(await fs.readFile(file)).accounts[0].endedAt, undefined);
});
test("outside credential changes and logout prevent delayed Cookie refresh from committing", async t => {
  let resolve;
  const { service, file } = await setup(t, async ({ consoleCookie }) => resolve ? new Promise(done => { resolve = done; }) : { quota, credential: consoleCookie });
  const initial = await service.list(), saved = await service.connect({ kind: "qianfan", label: "Qianfan", credential: "session=fixture" }, initial.revision, initial.scope), id = saved.accounts[0].id;
  resolve = () => {}; const pending = service.query(id); await new Promise(done => setTimeout(done, 20));
  const state = JSON.parse(await fs.readFile(file)); state.accounts[0].credential = "session=outside"; await fs.writeFile(file, JSON.stringify(state)); resolve({ quota, credential: "session=late" });
  await assert.rejects(pending, { code: "CLOUD_PLAN_STORE_CHANGED" }); assert.equal(JSON.parse(await fs.readFile(file)).accounts[0].credential, "session=outside");
  const current = await service.list(); resolve = () => {}; const late = service.query(id); await new Promise(done => setTimeout(done, 20)); await service.remove(id, current.revision, current.scope); resolve({ quota, credential: "session=late" });
  await assert.rejects(late, { code: "CLOUD_PLAN_STORE_CHANGED" }); assert.deepEqual((await service.list()).accounts, []);
});
