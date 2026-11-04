"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const { withScopedLimitsCache } = require("../src/lib/scoped-limits-cache");
async function root(t) { const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-1103-limits-")); t.after(() => fs.rm(home, { recursive: true, force: true })); return home; }

test("hiding every quota provider skips credentials, processes, IPC and network", async t => {
  const home = await root(t), limits = require("../src/lib/usage-limits"), { PROVIDERS } = require("../src/lib/limits-selection");
  const forbidden = () => { throw new Error("Hidden provider was queried"); };
  limits.resetUsageLimitsCache({ invalidateInFlight: true });
  const result = await limits.getUsageLimits({ home, env: { HOME: home }, hiddenProviders: [...PROVIDERS, "unknown", "claude"], devinEnabled: true, workbuddyEnabled: true, workbuddyAiEnabled: true, securityRunner: forbidden, secretToolRunner: forbidden, commandRunner: forbidden, requestFn: forbidden, fetchImpl: forbidden });
  for (const id of PROVIDERS) assert.deepEqual(result[id], { configured: false });
  assert.deepEqual(await fs.readdir(home), []);
});

test("last-good scope, auth and reset boundaries remain fail-closed", async t => {
  const home = await root(t), nowMs = Date.parse("2026-11-03T01:00:00Z"), options = { home, provider: "fixture", scope: ["account-A", "team-A", "private-credential"], nowMs };
  const live = () => ({ configured: true, source: "api", primary_window: { used_percent: 25, reset_at: new Date(nowMs + 3600000).toISOString() }, secondary_window: { used_percent: 50, reset_at: new Date(nowMs + 60000).toISOString() } });
  await withScopedLimitsCache(options, live);
  const fail = () => ({ configured: true, error: "HTTP 503" });
  const cached = await withScopedLimitsCache({ ...options, nowMs: nowMs + 120000 }, fail);
  assert.equal(cached.primary_window.used_percent, 25);
  assert.equal(cached.secondary_window, null);
  assert.equal(cached.stale, true);
  assert.equal((await withScopedLimitsCache({ ...options, scope: ["account-B"] }, fail)).error, "HTTP 503");
  assert.equal((await withScopedLimitsCache({ ...options, nowMs: nowMs + 3600000 }, fail)).error, "HTTP 503");
  const contents = await fs.readFile(path.join(home, ".tokentracker/tracker/fixture-scoped-limits.json"), "utf8");
  assert.equal(contents.includes("private-credential"), false);
  assert.equal((await withScopedLimitsCache(options, () => ({ configured: true, error: "HTTP 401" }))).error, "HTTP 401");
  assert.equal((await withScopedLimitsCache(options, fail)).error, "HTTP 503");
});

test("WorkBuddy credits separate the plan, expiring grants and wallet", () => {
  const { workbuddyQuotaSnapshot } = require("../src/lib/workbuddy-limits");
  const nowMs = Date.parse("2026-11-03T01:00:00Z"), expiry = new Date(nowMs + 86400000).toISOString();
  const snapshot = workbuddyQuotaSnapshot({ Packages: [
    { PackageCode: "TCACA_code_002_AkiJS3ZHF5", CycleTotalCapacity: 500, CycleUsedCapacity: 250, CycleRemainCapacity: 250 },
    { PackageCode: "TCACA_code_006_DbXS0lrypC", CycleTotalCapacity: 100, CycleUsedCapacity: 20, CycleRemainCapacity: 80, DeductionEndTime: expiry },
    { PackageCode: "wallet", CycleRemainCapacity: 7 },
  ] }, { nowMs });
  assert.equal(snapshot.primary_window.limit_credits, 500);
  assert.equal(snapshot.extra_credits.remaining_credits, 80);
  assert.equal(snapshot.primary_window.expires_at, expiry);
  assert.equal(snapshot.primary_window.expiring_credits, 80);
  assert.equal(snapshot.wallet_balance, 7);
});

test("CN observations remain isolated estimates and Chinese dated refusals parse", async t => {
  const home = await root(t), limits = require("../src/lib/proxy/extensions/workbuddy-free-limits"), account = { uid: "fixture", enterpriseId: "team" }, at = Date.parse("2026-11-03T01:00:00Z");
  await limits.update("workbuddy", account, limits.MODELS[0], { at, usage: { prompt_tokens: 10, completion_tokens: 2 } }, { root: home });
  const window = (await limits.windows("workbuddy", account, { root: home, nowMs: at }))[0];
  assert.equal(window.estimatedCap, 2e8);
  assert.equal(window.displayOnly, true);
  assert.equal(window.usedTokens, 12);
  assert.deepEqual(await limits.windows("workbuddy-ai", account, { root: home, nowMs: at }), []);
  assert.equal(limits.resetFromRefusal("将在 2026-11-03 19:00:00 UTC+8 重置"), Date.parse("2026-11-03T11:00:00Z"));
});

test("ZCode other-region snapshots survive the log window and expire on reset or credential changes", async t => {
  const home = await root(t), v2 = path.join(home, '.zcode/v2'); await fs.mkdir(v2, { recursive: true });
  const credentials = path.join(v2, 'credentials.json'); await fs.writeFile(credentials, '{"fixture":"account-A"}');
  const { withZcodeOtherRegion } = require('../src/lib/zcode-limits');
  const at = Date.parse('2026-11-03T01:00:00Z'), expires = at + 86400000;
  const result = { configured: true, region: 'bigmodel' }, byRegion = new Map([['zai', { providerKey: 'builtin:zai-start-plan', log_timestamp: new Date(at).toISOString(), body: { code: 0, data: { balances: [{ show_name: 'fixture', total_units: 100, used_units: 25, remaining_units: 75, period_end: expires / 1000, expires_at: expires / 1000 }] } } }]]);
  const options = { home, env: { HOME: home }, nowMs: at };
  assert.equal(withZcodeOtherRegion(result, byRegion, options).other_region.primary_window.used_percent, 25);
  const cached = withZcodeOtherRegion(result, new Map(), { ...options, nowMs: at + 7 * 3600000 });
  assert.equal(cached.other_region.stale, true); assert.equal(cached.other_region.region, 'zai');
  assert.equal(withZcodeOtherRegion(result, new Map(), { ...options, nowMs: expires }).other_region, undefined);
  await fs.writeFile(credentials, '{"fixture":"account-B"}');
  assert.equal(withZcodeOtherRegion(result, new Map(), options).other_region, undefined);
});
