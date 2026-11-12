"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { transformSync } = require("esbuild");
const pricing = require("../src/lib/pricing");
const files = ["tokentracker-leaderboard-refresh", "tokentracker-account-daily", "tokentracker-account-summary", "tokentracker-account-model-breakdown", "tokentracker-leaderboard-profile"];
const edges = files.map(name => {
  const source = fs.readFileSync(path.join(__dirname, "../dashboard/edge-patches", name + ".ts"), "utf8");
  const block = source.match(/const MODEL_PRICING[\s\S]*?\nfunction getModelPricing\(model: string, source = "", atMs = Date\.now\(\)\) \{[\s\S]*?\n\}/)[0];
  const context = { Date };
  vm.runInNewContext(transformSync(block + ';globalThis.price=getModelPricing;', { loader: "ts", format: "iife" }).code, context);
  return { name, lookup: (model, at) => context.price(model, "claude", Date.parse(at)) };
});
const rates = value => [value.input, value.output, value.cache_read, value.cache_write || 0];
test("Fable 5.2 standard and Fast aliases retain distinct input and cache rates on local and all edge paths", () => {
  for (const [model, expected] of [
    ["claude-fable-5-2", [8, 40, 0.2, 10]], ["claude-fable-5.2", [8, 40, 0.2, 10]],
    ["anthropic/claude-fable-5.2-20261109", [8, 40, 0.2, 10]],
    ["claude-fable-5-2-fast", [16, 80, 0.4, 20]], ["Claude Fable 5.2 Fast", [16, 80, 0.4, 20]],
  ]) {
    assert.deepEqual(rates(pricing.getModelPricing(model, { source: "claude" })), expected, model);
    for (const edge of edges) assert.deepEqual(rates(edge.lookup(model, "2026-11-13")), expected, edge.name + ":" + model);
  }
});
test("floating and longer Fable versions cannot inherit the 5.2 SKU", () => {
  for (const model of ["claude-fable-latest", "anthropic/claude-fable-latest"]) {
    assert.deepEqual(rates(pricing.getModelPricing(model, { source: "claude" })), [0, 0, 0, 0]);
    for (const edge of edges) assert.deepEqual(rates(edge.lookup(model, "2026-11-13")), [0, 0, 0, 0]);
  }
  for (const model of ["claude-fable-5-20", "claude-fable-5-20250901"]) {
    assert.notEqual(pricing.getModelPricing(model, { source: "claude" }).input, 8);
    for (const edge of edges) assert.notEqual(edge.lookup(model, "2026-11-13").input, 8);
  }
});
test("Gemini 4 introductory rates follow event dates across aliases and repeated historical lookups", () => {
  for (const model of ["gemini-4-argon", "gemini-4-argon-b", "gemini-4-argon-trial", "gemini-4.argon-b", "gemini-4-carbon"]) {
    for (const [at, expected] of [["2026-11-30T23:59:59.999Z", [2, 10, 0.1, 0]], ["2026-12-01T00:00:00Z", [4, 20, 0.2, 0]], ["2026-11-13T00:00:00Z", [2, 10, 0.1, 0]]]) {
      assert.deepEqual(rates(pricing.getModelPricing(model, { source: "antigravity", at })), expected, model + at);
      for (const edge of edges) assert.deepEqual(rates(edge.lookup(model, at)), expected, edge.name + model + at);
    }
  }
});
