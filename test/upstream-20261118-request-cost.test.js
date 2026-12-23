"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { estimateRecordCost } = require("../src/lib/proxy/request-cost");
const { normalizeRecord } = require("../src/lib/proxy/usage-record");
const { flattenModelsDev } = require("../src/lib/proxy/pricing");
const models = {
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-5-fast": { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  "gpt-5.4": { input: 2.5, output: 15, cacheRead: 0.25, cacheWrite: 0 },
};
const row = (model, tier, extra = {}) => normalizeRecord({ timestamp: "2026-11-18T00:00:00Z", model,
  ...(tier ? { upstream_service_tier: tier } : {}), tokens: { input_tokens: 100, output_tokens: 10 }, ...extra });
test("actual Standard and Fast use complete distinct SKU prices without a second multiplier", () => {
  const ordinary = estimateRecordCost(models, row("claude-opus-5", "standard"));
  const fast = estimateRecordCost(models, row("claude-opus-5", "fast"));
  const explicit = estimateRecordCost(models, row("claude-opus-5-fast", "fast"));
  assert.equal(ordinary.costUsd, 750 / 1e6); assert.equal(fast.costUsd, 1500 / 1e6);
  assert.equal(explicit.costUsd, fast.costUsd); assert.equal(fast.priceModel, "claude-opus-5-fast");
});
test("a requested tier cannot substitute for actual metadata; reported response tier wins", () => {
  const requested = estimateRecordCost(models, row("gpt-5.4", null, { service_tier: "priority", effective_service_tier: "priority" }));
  assert.equal(requested.legacy, true); assert.equal(requested.costUsd, 400 / 1e6);
  const reported = estimateRecordCost(models, row("gpt-5.4", "priority", { response_service_tier: "default" }));
  assert.equal(reported.tier, "default"); assert.equal(reported.costUsd, requested.costUsd);
});
test("unknown tiers and incomplete tier cache rates never masquerade as Standard", () => {
  assert.equal(estimateRecordCost(models, row("gpt-5.4", "priority")).costUsd, null);
  assert.equal(estimateRecordCost(models, row("gpt-5.4", "future")).reason, "tier-unpriced");
  const custom = { "gpt-5.4": { ...models["gpt-5.4"], serviceTiers: { priority: { input: 5, output: 30 } } } };
  assert.equal(estimateRecordCost(custom, row("gpt-5.4", "priority")).costUsd, 800 / 1e6);
  assert.equal(estimateRecordCost(custom, row("gpt-5.4", "priority", { tokens: { input_tokens: 100, output_tokens: 10, cache_read_tokens: 50 } })).costUsd, null);
});
test("actual response model, price revision and read-time evidence are explicit", () => {
  const item = row("unknown-request-alias", "standard", { response_model: "claude-opus-5" });
  const estimate = estimateRecordCost(models, item, { revision: 3, fetchedAt: 123, at: 456 });
  assert.equal(estimate.model, "claude-opus-5"); assert.equal(estimate.revision, 3);
  assert.equal(estimate.priceFetchedAt, 123); assert.equal(estimate.estimatedAt, 456);
  assert.equal(item.model, "unknown-request-alias"); assert.equal(estimate.costUsd, 750 / 1e6);
});
test("v2 input/cache/output intersections are retained, including one-hour writes", () => {
  const item = row("claude-opus-5", "standard", { token_breakdown: { schema_version: 2, quality: "complete", unclassified_tokens: 0,
    input: { total_tokens: 100, uncached_tokens: 40, cache_read_tokens: 50, cache_write_tokens: 10 },
    output: { total_tokens: 10, non_reasoning_tokens: 7, reasoning_tokens: 3 }, total_tokens: 110 },
    cache_details: { ephemeral_1h_input_tokens: 5 } });
  assert.equal(item.tokens.accountingVersion, 2);
  assert.equal(estimateRecordCost(models, item).costUsd, (40 * 5 + 50 * 0.5 + 5 * 6.25 + 5 * 10 + 10 * 25) / 1e6);
  assert.equal(item.tokens.totalTokens, 110);
});

test("absent billable rates survive flattening; explicit zero prices remain genuine zero", () => {
  const index = Object.fromEntries(flattenModelsDev({ fixture: { models: {
    "missing-cache": { cost: { input: 1, output: 2 } },
    "missing-output": { cost: { input: 1 } },
    "free-model": { cost: { input: 0, output: 0, cache_read: 0, cache_write: 0 } },
    "invalid-model": { cost: { input: -1, output: 1e12, cache_read: -1 } },
  } } }));
  const cached = model => row(model, "default", { executor_type: "openai", tokens: { input_tokens: 100, cache_read_tokens: 100 } });
  assert.equal(index["missing-cache"].cacheRead, null); assert.equal(index["missing-output"].output, null);
  assert.equal(estimateRecordCost(index, cached("missing-cache")).costUsd, null);
  assert.equal(estimateRecordCost(index, row("missing-output", "default", { tokens: { output_tokens: 100 } })).costUsd, null);
  assert.equal(estimateRecordCost(index, cached("free-model")).costUsd, 0);
  assert.equal(estimateRecordCost(index, row("invalid-model", "default")).costUsd, null);
  assert.equal(require("../src/lib/proxy/pricing").estimateCostUsd(index, "missing-cache", cached("missing-cache").tokens), null);
});

test("pricing storage distinguishes old coerced zeros from refreshed explicit zero rates", async t => {
  const fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path"), pricing = require("../src/lib/proxy/pricing");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-rate-evidence-")), file = path.join(root, "pricing.json");
  t.after(async () => { pricing.__test.clearMemo(); await fs.rm(root, { recursive: true, force: true }); });
  const free = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  await fs.writeFile(file, JSON.stringify({ version: 2, fetchedAt: Date.now(), models: { "free-model": free } }));
  const old = await pricing.loadPricingStore(file);
  assert.equal(estimateRecordCost(old.models, row("free-model", "default")).reason, "rate-evidence-unavailable");
  assert.equal(estimateRecordCost(old.models, row("free-model", null)).costUsd, 0, "legacy rows retain their explicitly lower-evidence path");
  const fetchImpl = async () => ({ ok: true, json: async () => ({ fixture: { models: {
    "free-model": { cost: { input: 0, output: 0, cache_read: 0, cache_write: 0 } },
    "missing-cache": { cost: { input: 1, output: 2 } },
  } } }) });
  const fresh = await pricing.refreshPricingSnapshot(file, { fetchImpl });
  assert.equal(estimateRecordCost(fresh.models, row("free-model", "default")).costUsd, 0);
  assert.equal(JSON.parse(await fs.readFile(file, "utf8")).rateEvidenceVersion, 1);
  pricing.__test.clearMemo(); const stored = await pricing.loadPricingStore(file);
  assert.equal(stored.models["missing-cache"].cacheRead, null);
  assert.equal(stored.models["free-model"].legacyCoercedRates, undefined);
  assert.equal(estimateRecordCost(stored.models, row("missing-cache", "default", { executor_type: "openai", tokens: { input_tokens: 100, cache_read_tokens: 100 } })).costUsd, null);
});
test("public models.dev context tiers use complete request input, without leaking Standard into Priority", () => {
  const data = { openai: { models: { "gpt-5.4": { canonical_model_id: "openai/gpt-5.4", cost: { input: 2.5, output: 15, cache_read: 0.25,
    tiers: [{ tier: { type: "context", size: 272000 }, input: 5, output: 22.5, cache_read: 0.5 }] } } } } };
  const index = Object.fromEntries(flattenModelsDev(data));
  const item = row("gpt-5.4", "standard", { tokens: { input_tokens: 273000, output_tokens: 10, cache_read_tokens: 1000 } });
  assert.equal(estimateRecordCost(index, item).costUsd, (272000 * 5 + 1000 * 0.5 + 10 * 22.5) / 1e6);
  assert.equal(estimateRecordCost(models, item).reason, "context-unpriced");
  index["gpt-5.4"].serviceTiers = { priority: { input: 5, output: 30, cacheRead: 0.5 } };
  item.usageDetails.responseServiceTier = "priority";
  assert.equal(estimateRecordCost(index, item).reason, "tier-context-unpriced");
});

test("Codex GPT-6 long context above 272K bills input and cache 2x and output 1.5x", () => {
  const gpt6 = {
    "gpt-6.2-sol": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
    "gpt-6.3-astra": { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
    "gpt-6.1-sol": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
    "gpt-6.2-astra": { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
    "gpt-6.2-orchid": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  };
  const at = (model, input, extraTokens = {}) => estimateRecordCost(gpt6, row(model, "standard",
    { tokens: { input_tokens: input, output_tokens: 100, cache_read_tokens: 1000, ...extraTokens } }));
  const long = at("gpt-6.2-sol", 273000);
  assert.equal(long.status, "estimated");
  assert.equal(long.contextThreshold, 272000);
  assert.equal(long.costUsd, (272000 * 4 + 1000 * 0.2 + 100 * 15) / 1e6);
  const astra = at("gpt-6.3-astra", 273000, { cache_creation_tokens: 500 });
  assert.equal(astra.contextThreshold, 272000);
  assert.equal(astra.costUsd, (271500 * 16 + 1000 * 0.8 + 500 * 20 + 100 * 60) / 1e6);
  const exact = at("gpt-6.2-sol", 272000);
  assert.equal(exact.contextThreshold, undefined);
  assert.equal(exact.costUsd, (271000 * 2 + 1000 * 0.1 + 100 * 10) / 1e6);
  // Effort and snapshot suffixes normalize like cc-switch's codex_pricing_model.
  assert.equal(at("gpt-6.1-sol-high", 273000).costUsd, long.costUsd);
  for (const id of ["gpt-6.2-sol-extra-high", "gpt-6.2-sol-extra-low", "openai/gpt-6.2-sol-extra-high-2026-10-01"]) {
    assert.equal(at(id, 273000).costUsd, long.costUsd, id);
    assert.equal(at(id, 273000).contextThreshold, 272000);
    assert.equal(at(id, 272000).costUsd, exact.costUsd);
  }
  gpt6["gpt-6.2-sol"].contextTiers = [{ inputThreshold: 260000, input: 3, output: 12, cacheRead: 0.15 }];
  const tiered = at("gpt-6.2-sol-extra-high", 273000);
  assert.equal(tiered.contextThreshold, 260000);
  assert.equal(tiered.costUsd, (272000 * 3 + 1000 * 0.15 + 100 * 12) / 1e6);
  assert.equal(at("gpt-6.2-astra-2026-07-01", 273000).contextThreshold, 272000);
  // Models outside the eight long-context families keep the standard price.
  const other = at("gpt-6.2-orchid", 273000);
  assert.equal(other.contextThreshold, undefined);
  assert.equal(other.costUsd, (272000 * 2 + 1000 * 0.1 + 100 * 10) / 1e6);
});
test("actual HTTP consumers share re-estimation, unknown totals and manual balance safety", async t => {
  const fs = require("node:fs"), fsp = require("node:fs/promises"), os = require("node:os"), path = require("node:path"), http = require("node:http");
  const paths = require("../src/lib/proxy/paths"), pricing = require("../src/lib/proxy/pricing"), { handleProxyApiRequest } = require("../src/lib/proxy/api");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aitool-request-cost-api-")), previous = { ...paths };
  Object.keys(paths).forEach(key => { if (typeof paths[key] === "string") paths[key] = paths[key].replace(previous.proxyRoot, root); });
  t.after(() => { Object.assign(paths, previous); fs.rmSync(root, { recursive: true, force: true }); pricing.__test.clearMemo(); });
  fs.mkdirSync(paths.usageDir, { recursive: true });
  const now = Date.now(), sourceHash = "a".repeat(64), at = new Date(now - 1000).toISOString();
  const rateFixtures = Object.fromEntries(flattenModelsDev({ fixture: { models: {
    "missing-cache": { cost: { input: 1, output: 2 } }, "missing-output": { cost: { input: 1 } },
    "free-model": { cost: { input: 0, output: 0, cache_read: 0, cache_write: 0 } },
  } } }));
  const apiModels = { ...models, ...rateFixtures };
  const rows = [
    { ...row("claude-opus-5", "standard"), id: "standard", request_id: "standard", provider: "claude", source_hash: sourceHash, timestamp: at },
    { ...row("claude-opus-5", "fast"), id: "fast", request_id: "fast", provider: "claude", source_hash: sourceHash, timestamp: at },
    { ...row("claude-opus-5", "unverified-tier"), id: "unknown", request_id: "unknown", provider: "claude", source_hash: sourceHash, timestamp: at },
    { ...row("missing-cache", "default", { executor_type: "openai", tokens: { input_tokens: 100, cache_read_tokens: 100 } }), id: "cache-missing", provider: "claude", source_hash: sourceHash, timestamp: at },
    { ...row("missing-output", "default", { tokens: { output_tokens: 100 } }), id: "output-missing", provider: "claude", source_hash: sourceHash, timestamp: at },
    { ...row("free-model", "default"), id: "free", provider: "claude", source_hash: sourceHash, timestamp: at },
  ];
  fs.writeFileSync(path.join(paths.usageDir, "records-" + at.slice(0, 10) + ".jsonl"), rows.map(value => JSON.stringify(value)).join("\n") + "\n");
  fs.writeFileSync(paths.pricingPath, JSON.stringify({ version: 2, rateEvidenceVersion: 1, fetchedAt: now, models: apiModels }));
  fs.writeFileSync(paths.settingsPath, JSON.stringify({ budgets: { enabled: true, dailyLimitUsd: 1, monthlyLimitUsd: 10 } }));
  fs.writeFileSync(path.join(paths.proxyRoot, "manual-balances.json"), JSON.stringify({ version: 1, entries: [{ id: "balance", provider: "claude", sourceHash, name: "fixture", currency: "USD", usdPerUnit: 1, capturedAt: now - 2000, credits: [{ amount: 1, expiresAt: null }] }] }), { mode: 0o600 });
  const server = http.createServer((req, res) => handleProxyApiRequest(req, res, new URL(req.url, "http://localhost"), { isAuthorizedLocalMutation: () => true }));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const get = async route => (await fetch(`http://127.0.0.1:${server.address().port}` + route)).json();
  const records = await get("/api/proxy/usage/records?includeStats=1"), byId = new Map(records.records.map(value => [value.id, value]));
  assert.equal(byId.get("standard").costUsd, 750 / 1e6); assert.equal(byId.get("fast").costUsd, 1500 / 1e6);
  assert.equal(byId.get("unknown").costUsd, null); assert.equal(records.stats.total_cost_usd, null);
  assert.equal(byId.get("cache-missing").costUsd, null); assert.equal(byId.get("output-missing").costUsd, null); assert.equal(byId.get("free").costUsd, 0);
  assert.ok(Math.abs(records.stats.priced_cost_usd - 2250 / 1e6) < 1e-12); assert.equal(records.stats.unpriced_cost_count, 3);
  assert.ok(byId.get("fast").costEstimate.revision.length === 64);
  const budget = await get("/api/proxy/budget"); assert.equal(budget.budget.monthUsd, null); assert.equal(budget.budget.incomplete, true);
  const balances = await get("/api/proxy/manual-balances"); assert.equal(balances.entries[0].remaining, null); assert.equal(balances.entries[0].unpriced, 3);
  const heat = await get("/api/proxy/usage/heatmap"); assert.equal(heat.days[0].costUsd, null); assert.equal(heat.days[0].knownCostUsd, records.stats.priced_cost_usd);
  const revision = byId.get("fast").costEstimate.revision;
  // Same fetched-at clock, new actual price data: revision must still change.
  fs.writeFileSync(paths.pricingPath, JSON.stringify({ version: 2, rateEvidenceVersion: 1, fetchedAt: now, models: { ...apiModels, "claude-opus-5-fast": { ...models["claude-opus-5-fast"], input: 20 } } }));
  pricing.__test.clearMemo();
  const updated = await get("/api/proxy/usage/records?includeStats=1"), next = updated.records.find(value => value.id === "fast");
  assert.equal(next.costUsd, 2500 / 1e6); assert.notEqual(next.costEstimate.revision, revision);
});

test("manual balances count separate native WS executions and deduplicate only the same event", () => {
  const { summarize } = require("../src/lib/proxy/manual-balances");
  const capturedAt = Date.parse("2026-11-18T00:00:00Z"), sourceHash = "a".repeat(64);
  const entry = { provider: "fixture", sourceHash, currency: "USD", usdPerUnit: 1, capturedAt, credits: [{ amount: 10, expiresAt: null }] };
  const event = { provider: "fixture", source_hash: sourceHash, request_id: "shared-connection", id: "shared-connection", timestamp: "2026-11-18T00:01:00Z" };
  const first = { ...event, execution_id: "turn-one" }, second = { ...event, execution_id: "turn-two" };
  const legacy = { ...event, timestamp: "2026-11-18T00:02:00Z" };
  const rows = [first, { ...first }, second, legacy, { ...legacy }, { ...legacy, timestamp: "2026-11-18T00:03:00Z" }, { ...second, failed: true }];
  const result = summarize([entry], rows, () => 1, capturedAt + 3600000, { coveredSince: capturedAt })[0];
  assert.equal(result.spent, 4); assert.equal(result.remaining, 6); assert.equal(result.incomplete, false);
  assert.equal(first.id, "shared-connection"); assert.equal(second.request_id, first.request_id);
});
