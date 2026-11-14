"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { flattenModelsDev, findPricing, pricingLookupCandidates, estimateCostUsd } = require("../src/lib/proxy/pricing");

test("proxy pricing uses maker canonical dates after exact IDs and preserves independent variants", () => {
  const model = (canonical_model_id, input) => ({ canonical_model_id, cost: { input, output: input * 2 }, modalities: { output: ["text"] } });
  const prices = Object.fromEntries(flattenModelsDev({
    deepseek: { models: { "deepseek-flash": model("deepseek/deepseek-v4.1-flash-1017", 0.3) } },
    relay: { models: { "relay-model": model("google/gemini-4-carbon-1113", 999), "o3-mini-high": model(null, 12) } },
    google: { models: { "gemini-4-carbon": model(null, 2) } },
  }));
  assert.equal(findPricing(prices, "vendor/deepseek-v4.1-flash").input, 0.3);
  assert.equal(findPricing(prices, "deepseek-v4.1-flash-1017").input, 0.3);
  assert.equal(findPricing(prices, "gemini-4-carbon-1113"), null, "a relay cannot assert Google's snapshot price");
  assert.equal(findPricing(prices, "gemini-4-carbon-high").input, 2);
  assert.equal(findPricing(prices, "gemini-4-carbon-extra-high").input, 2);
  assert.equal(findPricing(prices, "o3-mini-high").input, 12);
  for (const id of ["gpt-5.1-codex-max", "qwen3-max", "mistral-medium", "vision-high", "gemini-4-carbon-high-fast", "gemini-4-carbon-none"]) {
    assert.deepEqual(pricingLookupCandidates(id), [id]);
  }
  assert.equal(estimateCostUsd(prices, "gemini-4-carbon-high", { inputTokens: 1000000, outputTokens: 0 }, { inputInclusive: true }), 2);
});

test("canonical alias never replaces a priced routing ID", () => {
  const prices = Object.fromEntries(flattenModelsDev({
    deepseek: { models: { "deepseek-flash": { canonical_model_id: "deepseek/deepseek-v4.1-flash-1017", cost: { input: 0.3 } } } },
    relay: { models: { "deepseek-v4.1-flash": { cost: { input: 0.8 } } } },
  }));
  assert.equal(findPricing(prices, "deepseek-v4.1-flash").input, 0.8);
});
