"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { getRowPricing, computeRowCost, getModelPricingInfo } = require("../src/lib/pricing");
test("Gemini Flash rates preserve SKU and switch to the standard list without poisoning historical lookup", () => {
  const row = { source: "antigravity", model: "gemini-3.8-flash", hour_start: "2026-11-08T10:00:00Z", input_tokens: 1000000, output_tokens: 1000000 };
  assert.equal(getRowPricing(row).input, 0.75); assert.equal(computeRowCost(row), 4.5);
  const after = { ...row, hour_start: "2027-01-01T00:00:00Z" };
  assert.equal(computeRowCost(after), 9); assert.equal(getModelPricingInfo(row.model, { source: row.source, at: after.hour_start }).status, "priced");
  assert.equal(computeRowCost(row), 4.5); assert.equal(getModelPricingInfo(row.model, { source: row.source, at: row.hour_start }).status, "priced");
  assert.equal(computeRowCost({ ...row, model: "gemini-3.8-flash-n" }), 0);
  assert.equal(getRowPricing({ ...row, model: "gemini-3.5-flash" }).input, 1.5);
});
