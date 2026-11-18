"use strict";
// Verify a fixed, downloaded models.dev response through the real isolated store.
const fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const pricing = require("../../src/lib/proxy/pricing");
(async () => {
  assert.ok(path.isAbsolute(process.argv[2] || ""), "Pass the absolute downloaded models.dev JSON path");
  const raw = await fs.readFile(process.argv[2]), data = JSON.parse(raw);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-pricing-snapshot-"));
  try {
    const filename = path.join(directory, "pricing.json");
    const store = await pricing.syncPricingStore(filename, { fetchImpl: async url => { assert.equal(url, pricing.MODELS_DEV_API_URL); return { ok: true, json: async () => data }; } });
    const rows = [];
    for (const [model, alias, cost] of [["gemini-4-hydrogen", "gemini-4-hydrogen-high", 1.5], ["muse-wonder-1.0", "muse-wonder-max", 4], ["qwen4-max", "qwen4-max", 1.5]]) {
      const item = pricing.findPricing(store.models, model);
      if (model !== "qwen4-max") assert.equal(item.input, cost, `${model}: source maker/reference rate`);
      else assert.ok(item.input > 0, "Qwen live provider price remains independent of the static Singapore reference");
      assert.equal(pricing.estimateCostUsd(store.models, alias, { inputTokens: 1e6, outputTokens: 0, cacheReadTokens: 0 }, { inputInclusive: false }), item.input);
      rows.push({ model, provider: item.provider, input: item.input, output: item.output, cacheRead: item.cacheRead });
    }
    assert.ok((await pricing.loadPricingStore(filename)).models["qwen4-max"]);
    console.log(JSON.stringify({ snapshotSha256: createHash("sha256").update(raw).digest("hex"), models: Object.keys(store.models).length, rows, isolatedStore: true, staticPricesInjected: false }));
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
