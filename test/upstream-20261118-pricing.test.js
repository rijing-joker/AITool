"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { transformSync } = require("esbuild");
const pricing = require("../src/lib/pricing");
const { lookupPricing } = require("../src/lib/pricing/matcher");
const curated = require("../src/lib/pricing/curated-overrides.json");
const proxy = require("../src/lib/proxy/pricing");
const edgeNames = ["tokentracker-leaderboard-refresh", "tokentracker-account-daily", "tokentracker-account-summary", "tokentracker-account-model-breakdown", "tokentracker-leaderboard-profile"];
function edge(name) {
  const src = fs.readFileSync(path.join(__dirname, `../dashboard/edge-patches/${name}.ts`), "utf8");
  const block = src.match(/const MODEL_PRICING[\s\S]*?\nfunction getModelPricing\(model: string, source = "", atMs = Date\.now\(\)\) \{[\s\S]*?\n\}/)[0];
  const context = {};
  vm.runInNewContext(transformSync(block + "\nglobalThis.price=getModelPricing;globalThis.writeCost=cacheWriteTokenCost;", { loader: "ts" }).code, context);
  return context;
}
const expected = {
  "gemini-4-hydrogen": { input: 1.5, output: 7.5, cache_read: 0.075, cache_write: 0 },
  "muse-wonder-1.0": { input: 4, output: 20, cache_read: 0.2, cache_write: 0 },
  "qwen4-max": { input: 1.5, output: 4.5, cache_read: 0.075, cache_write: 1.875 },
};
for (const [model, rates] of Object.entries(expected)) test(`${model}: official reference price is consistent on the CLI and five edges`, () => {
  const info = pricing.getModelPricingInfo(model);
  assert.equal(info.status, "priced");
  for (const [key, value] of Object.entries(rates)) assert.equal(info[key], value);
  for (const name of edgeNames) assert.deepEqual(JSON.parse(JSON.stringify(edge(name).price(model))), rates);
});
for (const [model, canonical] of [["gemini-4-hydrogen-orchestrator", "gemini-4-hydrogen"], ["google/gemini-4-hydrogen-high", "gemini-4-hydrogen"], ["Gemini 4 Hydrogen (high)", "gemini-4-hydrogen"], ["muse-wonder-max", "muse-wonder-1.0"], ["meta/muse-wonder-1.0-extra-high", "muse-wonder-1.0"], ["Muse Wonder (minimal)", "muse-wonder-1.0"]]) test(`proven lookup alias ${model} preserves request identity`, () => {
  const row = { model, source: "cursor", input_tokens: 1e6 };
  assert.equal(pricing.computeRowCost(row), expected[canonical].input);
  assert.equal(row.model, model);
  for (const name of edgeNames) assert.equal(edge(name).price(model).input, expected[canonical].input);
  assert.equal(proxy.findPricing(Object.fromEntries(Object.entries(expected).map(([id, rate]) => [id, { input: rate.input, output: rate.output }])), model)?.input, expected[canonical].input);
});
for (const model of ["muse-wonder-full", "muse-wonder-next", "gemini-4-hydrogen-preview", "gemini-4-hydrogen-orchestrator-preview", "qwen4-max-preview", "Orchestrator (Carbon)", "gemini-pro-orchestrator", "g1-pro"]) test(`unproven SKU/role ${model} cannot inherit a fuzzy price`, () => {
  assert.equal(lookupPricing(model, { curated, litellm: {} }).hit, false);
  for (const name of edgeNames) assert.equal(edge(name).price(model).input, 0);
  assert.equal(proxy.findPricing({ "muse-wonder-1.0": expected["muse-wonder-1.0"], "gemini-4-hydrogen": expected["gemini-4-hydrogen"] }, model), null);
});
test("literal effort/role prices and provider-qualified live entries win over alias rates", () => {
  const custom = { input: 8, output: 40, cache_read: 1, cache_write: 0 };
  assert.equal(lookupPricing("gemini-4-hydrogen-high", { source: "cursor", curated: { exact: { ...expected, "gemini-4-hydrogen-high": custom } }, litellm: {} }).value, custom);
  assert.equal(lookupPricing("meta/muse-wonder-1.0-max", { curated: { exact: expected }, litellm: { "meta/muse-wonder-1.0-max": custom } }).value, custom);
  assert.equal(proxy.findPricing({ ...expected, "gemini-4-hydrogen-orchestrator": custom }, "gemini-4-hydrogen-orchestrator"), custom);
});
test("Qwen4's observed one-hour cache subset costs $3/M and is not added to token totals", () => {
  const row = { model: "qwen4-max", input_tokens: 100, output_tokens: 10, cached_input_tokens: 50, cache_creation_input_tokens: 20, cache_creation_1h_input_tokens: 10, total_tokens: 180 };
  const wanted = (100 * 1.5 + 10 * 4.5 + 50 * 0.075 + 10 * 1.875 + 10 * 3) / 1e6;
  assert.equal(pricing.computeRowCost(row), wanted);
  assert.equal(row.total_tokens, 180);
  const models = { "qwen4-max": { input: 1.5, output: 4.5, cacheRead: 0.075, cacheWrite: 1.875 } };
  const result = proxy.estimateCostUsd(models, row.model, { inputTokens: 100, outputTokens: 10, cacheReadTokens: 50, cacheCreationTokens: 20, cacheCreation1hTokens: 10 }, { inputInclusive: false });
  assert.equal(result, wanted);
  for (const name of edgeNames) assert.equal(edge(name).writeCost(row.model, row, expected[row.model]), 48.75);
});
test("Gemini introductory boundaries and exact trial prices survive the new alias priority", () => {
  for (const model of ["gemini-4-carbon", "gemini-4-carbon-trial-high", "google/gemini-4-argon-b"]) {
    assert.equal(pricing.getModelPricing(model, { at: "2026-11-30T23:59:59.999Z" }).input, 2);
    assert.equal(pricing.getModelPricing(model, { at: "2026-12-01T00:00:00Z" }).input, 4);
  }
  const custom = { input: 9, output: 30 };
  assert.equal(lookupPricing("gemini-4-carbon-trial-high", { curated: { exact: { "gemini-4-carbon": expected["gemini-4-hydrogen"], "gemini-4-carbon-trial-high": custom } }, litellm: {}, atMs: Date.parse("2026-12-01") }).value, custom);
});
test("models.dev maker references beat newer reseller listings without trusting foreign canonical claims", () => {
  const rows = proxy.flattenModelsDev({
    google: { models: { "gemini-4-hydrogen": { canonical_model_id: "google/gemini-4-hydrogen", release_date: "2026-11-16", cost: { input: 1.5, output: 7.5 } } } },
    reseller: { models: { "gemini-4-hydrogen": { canonical_model_id: "google/gemini-4-hydrogen", release_date: "2026-11-18", cost: { input: 99, output: 99 } } } },
  });
  assert.equal(rows.get("gemini-4-hydrogen").provider, "google");
  assert.equal(rows.get("gemini-4-hydrogen").input, 1.5);
});
