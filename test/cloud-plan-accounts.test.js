"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path");
const { createService } = require("../src/lib/provider-switch/cloud-plan-accounts");
const fixture = { status: "active", tiers: [{ id: "included", remaining: 5, total: 10, usedPercent: 50, unit: "USD" }] };
async function setup(t, query) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-cloud-plan-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const root = path.join(base, "private"), service = createService({ root, query });
  return { base, root, service, file: path.join(root, "cloud-plan-accounts.json") };
}
test("cloud status is local-only; connecting validates before private scoped persistence and redacts secrets", async t => {
  let calls = 0;
  const { root, service, file } = await setup(t, async ({ apiKey }) => { calls++; assert.equal(apiKey, "fixture-key"); return fixture; });
  const empty = await service.list(); assert.equal(calls, 0); assert.equal(await fs.stat(root).catch(() => null), null);
  const connected = await service.connect({ kind: "ollama", label: "Cloud", credential: "fixture-key" }, empty.revision, empty.scope);
  assert.equal(calls, 1); assert.equal(connected.accounts.length, 1); assert.equal(JSON.stringify(connected).includes("fixture-key"), false);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.equal((await fs.stat(root)).mode & 0o777, 0o700);
  await service.list(); assert.equal(calls, 1);
  await assert.rejects(service.connect({ label: "Changed", credential: "fixture-key" }, empty.revision, empty.scope), { code: "CLOUD_PLAN_STORE_CHANGED" });
});
test("failed connect leaves no credentials; target symlinks are refused", async t => {
  const { base, root, service, file } = await setup(t, async () => { throw Object.assign(new Error("private response"), { code: "AUTH_EXPIRED" }); });
  const empty = await service.list();
  await assert.rejects(service.connect({ label: "Cloud", credential: "fixture-key" }, empty.revision, empty.scope), { code: "AUTH_EXPIRED" });
  assert.equal(await fs.stat(root).catch(() => null), null);
  await fs.mkdir(root); const outside = path.join(base, "outside.json"); await fs.writeFile(outside, "outside"); await fs.symlink(outside, file);
  await assert.rejects(service.list(), { code: "CLOUD_PLAN_PRIVATE_PATH" }); assert.equal(await fs.readFile(outside, "utf8"), "outside");
});
test("query caches only proven facts and marks the last good result stale on failure", async t => {
  let calls = 0, failed = false;
  const { service } = await setup(t, async () => { calls++; if (failed) throw Object.assign(new Error("private token response"), { code: "AUTH_SUSPENDED" }); return fixture; });
  const empty = await service.list(), connected = await service.connect({ label: "Cloud", credential: "fixture-key" }, empty.revision, empty.scope), id = connected.accounts[0].id;
  const first = await service.query(id); assert.equal(first.ok, true); assert.equal(calls, 2);
  assert.equal((await service.query(id)).cached, true); assert.equal(calls, 2);
  failed = true; const error = await service.query(id, { bypassCache: true }); assert.equal(error.error, "AUTH_SUSPENDED"); assert.equal(error.stale, true); assert.deepEqual(error.lastGood, fixture); assert.equal(JSON.stringify(error).includes("private"), false);
  const reopened = await service.list(); assert.equal(reopened.accounts[0].lastError, "AUTH_SUSPENDED"); assert.equal(reopened.accounts[0].stale, true); assert.deepEqual(reopened.accounts[0].lastResult, fixture);
  failed = false; assert.equal((await service.query(id)).cached, false); assert.equal(calls, 4); assert.equal((await service.list()).accounts[0].lastError, undefined);
  const current = await service.list(); await service.remove(id, current.revision, current.scope);
  await assert.rejects(service.query(id), { code: "CLOUD_PLAN_NOT_FOUND" });
});
test("logout aborts in-flight queries and outside credential edits cannot publish old results", async t => {
  let resolve, aborted;
  const { service, file } = await setup(t, async ({ signal }) => {
    if (!resolve) return fixture;
    return new Promise((done, reject) => { resolve = done; signal.addEventListener("abort", () => { aborted = true; reject(signal.reason); }, { once: true }); });
  });
  const empty = await service.list(), connected = await service.connect({ label: "Cloud", credential: "fixture-key" }, empty.revision, empty.scope), id = connected.accounts[0].id;
  resolve = () => {};
  const pending = assert.rejects(service.query(id), { code: "CLOUD_PLAN_STORE_CHANGED" }); await new Promise(done => setTimeout(done, 20));
  await service.remove(id, connected.revision, connected.scope);
  await pending; assert.equal(aborted, true);
  const next = await service.list(); resolve = null; const replacement = await service.connect({ label: "Cloud", credential: "fixture-key" }, next.revision, next.scope);
  resolve = () => {}; const second = service.query(replacement.accounts[0].id); await new Promise(done => setTimeout(done, 20));
  const state = JSON.parse(await fs.readFile(file, "utf8")); state.accounts[0].credential = "outside-key"; await fs.writeFile(file, JSON.stringify(state)); resolve(fixture);
  await assert.rejects(second, { code: "CLOUD_PLAN_STORE_CHANGED" });
  assert.equal((await service.list()).accounts[0].lastResult, undefined);
});
test("changing selected roots during connect cannot write credentials into either root", async t => {
  const { base } = await setup(t, async () => fixture); let selected = path.join(base, "first"), resolve;
  const service = createService({ root: () => selected, query: async () => new Promise(done => { resolve = done; }) });
  const empty = await service.list(), pending = service.connect({ label: "Cloud", credential: "fixture-key" }, empty.revision, empty.scope);
  while (!resolve) await new Promise(done => setTimeout(done, 1)); selected = path.join(base, "second"); resolve(fixture);
  await assert.rejects(pending, { code: "CLOUD_PLAN_SCOPE_CHANGED" });
  assert.equal(await fs.stat(path.join(base, "first", "cloud-plan-accounts.json")).catch(() => null), null);
  assert.equal(await fs.stat(path.join(base, "second", "cloud-plan-accounts.json")).catch(() => null), null);
});
