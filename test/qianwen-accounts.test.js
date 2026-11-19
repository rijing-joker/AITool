"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path");
const { createService } = require("../src/lib/provider-switch/cloud-plan-accounts");
const quota = { status: "active", tiers: [{ id: "weekly", usedPercent: 0, resetsAt: null }] };
const grant = { status: "complete", credential: "fixture-qwen-access", expiresAt: "2099-01-01T00:00:00Z", email: "fixture@example.test", userId: "fixture-user" };
const native = () => ({ clientId: "fixture-client", verifier: "private-verifier", token: "private-device", url: "https://account.qianwenai.com/sso/OIDCAuth?auth_token=fixture", expiresAt: Date.now() + 5000, intervalMs: 50 });
async function until(action) { for (let i = 0; i < 200; i++) { const value = await action(); if (value) return value; await new Promise(done => setTimeout(done, 5)); } throw Error("fixture wait expired"); }
async function setup(t, options = {}) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-qianwen-account-"));
  const root = path.join(base, "private"), file = path.join(root, "cloud-plan-accounts.json");
  const service = createService({ root, qianwenQuery: async () => quota, loginStart: async () => native(), loginPoll: async () => grant, ...options });
  t.after(async () => { await service.close(); await fs.rm(base, { recursive: true, force: true }); });
  return { base, root, file, service };
}
test("Qwen approval stores only the explicit grant privately; login/status never query quota or expose device secrets", async t => {
  let polls = 0, queries = 0;
  const { service, file } = await setup(t, { loginPoll: async () => { polls++; return grant; }, qianwenQuery: async ({ accessToken }) => { queries++; assert.equal(accessToken, grant.credential); return quota; } });
  const initial = await service.list(), flow = await service.login.begin({ label: "Qwen fixture" }, initial.revision, initial.scope);
  assert.equal(JSON.stringify(flow).includes("private-"), false);
  for (let i = 0; i < 5; i++) assert.equal((await service.login.status(flow.id, initial.scope)).status, "pending");
  assert.equal(polls, 0); assert.equal(queries, 0);
  const completed = await until(async () => { const value = await service.login.status(flow.id, initial.scope); return value.status === "complete" && value; });
  assert.equal(queries, 0); assert.equal(completed.inventory.accounts[0].email, grant.email);
  assert.equal(JSON.stringify(completed).includes(grant.credential), false);
  const stored = JSON.parse(await fs.readFile(file, "utf8")); assert.equal(stored.accounts[0].credential, grant.credential); assert.equal(stored.accounts[0].refreshToken, undefined);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  await service.query(stored.accounts[0].id); assert.equal(queries, 1);
  const current = await service.list(); await service.remove(stored.accounts[0].id, current.revision, current.scope);
  await assert.rejects(service.login.status(flow.id, initial.scope), { code: "CLOUD_PLAN_STORE_CHANGED" });
});
test("cancel aborts a waiting native poll and a late approved credential cannot be saved", async t => {
  let resolve, canceled = false;
  const { service, file } = await setup(t, { loginPoll: async (flow, { signal }) => new Promise(done => { resolve = done; signal.addEventListener("abort", () => { canceled = true; }); }) });
  const initial = await service.list(), flow = await service.login.begin({ label: "Canceled" }, initial.revision, initial.scope);
  await until(() => resolve); await service.login.cancel(flow.id, initial.scope); resolve(grant);
  await new Promise(done => setTimeout(done, 20));
  assert.equal(canceled, true); assert.equal((await service.login.status(flow.id, initial.scope)).status, "canceled");
  assert.equal(await fs.stat(file).catch(() => null), null);
});
test("logout prevents an active replacement login from recreating the removed account", async t => {
  let resolve;
  const { service } = await setup(t, { loginPoll: async () => new Promise(done => { resolve = done; }) });
  const initial = await service.list(), saved = await service.connect({ kind: "qianwen", label: "Existing", credential: "fixture-old-access" }, initial.revision, initial.scope);
  const id = saved.accounts[0].id, flow = await service.login.begin({ id, label: "Replacement" }, saved.revision, saved.scope);
  await until(() => resolve); await service.remove(id, saved.revision, saved.scope); resolve(grant);
  await new Promise(done => setTimeout(done, 20));
  assert.equal((await service.login.status(flow.id, saved.scope)).status, "canceled"); assert.deepEqual((await service.list()).accounts, []);
});
test("outside store revisions and selected roots prevent approved credentials from being published", async t => {
  let resolve;
  const { base, service, file } = await setup(t, { loginPoll: async () => new Promise(done => { resolve = done; }) });
  const initial = await service.list(), flow = await service.login.begin({ label: "Conflict" }, initial.revision, initial.scope);
  await until(() => resolve);
  const changed = await service.connect({ kind: "qianwen", label: "Other", credential: "fixture-other" }, initial.revision, initial.scope);
  resolve(grant);
  const failed = await until(async () => { const value = await service.login.status(flow.id, initial.scope); return value.status === "failed" && value; });
  assert.equal(failed.error, "CLOUD_PLAN_STORE_CHANGED"); assert.equal((await fs.readFile(file, "utf8")).includes(grant.credential), false); assert.equal(changed.accounts.length, 1);
  let selected = path.join(base, "first"); resolve = null;
  const scoped = createService({ root: () => selected, loginStart: async () => native(), loginPoll: async () => new Promise(done => { resolve = done; }) }); t.after(() => scoped.close());
  const empty = await scoped.list(), scopedFlow = await scoped.login.begin({ label: "Scope" }, empty.revision, empty.scope);
  await until(() => resolve); selected = path.join(base, "second"); resolve(grant); await new Promise(done => setTimeout(done, 20));
  await assert.rejects(scoped.login.status(scopedFlow.id, empty.scope), { code: "CLOUD_PLAN_SCOPE_CHANGED" });
  assert.equal(await fs.stat(path.join(base, "first", "cloud-plan-accounts.json")).catch(() => null), null); assert.deepEqual((await scoped.list()).accounts, []);
});
test("expired Qwen access keeps dated facts stale; replacement clears cache and account kind cannot change", async t => {
  let expired = false;
  const { service } = await setup(t, { qianwenQuery: async () => { if (expired) throw Object.assign(Error("private response"), { code: "AUTH_EXPIRED" }); return quota; } });
  const initial = await service.list(), saved = await service.connect({ kind: "qianwen", label: "Access", credential: "fixture-old-access" }, initial.revision, initial.scope), id = saved.accounts[0].id;
  assert.equal((await service.query(id)).ok, true); expired = true;
  const failure = await service.query(id, { bypassCache: true }); assert.equal(failure.stale, true); assert.equal(failure.error, "AUTH_EXPIRED");
  assert.equal((await service.list()).accounts[0].stale, true);
  await assert.rejects(service.connect({ id, kind: "ollama", label: "Wrong", credential: "fixture-key" }, saved.revision, saved.scope), { code: "CLOUD_PLAN_KIND" });
  expired = false; const current = await service.list();
  await service.connect({ id, kind: "qianwen", label: "New", credential: "fixture-new-access" }, current.revision, current.scope);
  assert.equal((await service.list()).accounts[0].lastResult, undefined);
});
