"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { transformSync } = require("esbuild");
const pricing = require("../src/lib/pricing");
const { lookupPricing, normalizeClaudeModel } = require("../src/lib/pricing/matcher");
const curated = require("../src/lib/pricing/curated-overrides.json");

const edgeNames = ["tokentracker-leaderboard-refresh", "tokentracker-account-daily", "tokentracker-account-summary", "tokentracker-account-model-breakdown", "tokentracker-leaderboard-profile"];
function edge(name) {
  const src = fs.readFileSync(path.join(__dirname, `../dashboard/edge-patches/${name}.ts`), "utf8");
  const block = src.match(/const MODEL_PRICING[\s\S]*?\nfunction getModelPricing\(model: string, source = "", atMs = Date\.now\(\)\) \{[\s\S]*?\n\}/)[0];
  const context = {};
  vm.runInNewContext(transformSync(block + "\nglobalThis.price=getModelPricing;globalThis.table=MODEL_PRICING;", { loader: "ts" }).code, context);
  return context;
}
const edges = Object.fromEntries(edgeNames.map((name) => [name, edge(name)]));
const canonicalBlock = fs.readFileSync(path.join(__dirname, "../dashboard/edge-patches/tokentracker-leaderboard-refresh.ts"), "utf8");
const pick = (p) => JSON.parse(JSON.stringify({ input: p.input, output: p.output, cache_read: p.cache_read, ...(p.cache_write === undefined ? {} : { cache_write: p.cache_write }) }));
const close = (a, b, id) => assert.ok(Math.abs(a - b) < 1e-9, `${id || ""}: ${a} != ${b}`);
// Every date below is injected; nothing here reads the wall clock.
const BEFORE = "2026-12-31T23:59:59.999Z", AFTER = "2027-01-01T00:00:00Z";
const MILLION_ROW = (source, model, extra = {}) => ({ source, model, input_tokens: 1e6, output_tokens: 1e6, cached_input_tokens: 0, cache_creation_input_tokens: 0, ...extra });

const FLASH_INTRO = { input: 0.75, output: 3.75, cache_read: 0.075 };
const FLASH_STANDARD = { input: 1.5, output: 7.5, cache_read: 0.15 };
const MYTHOS_52 = { input: 8, output: 40, cache_read: 0.2, cache_write: 10 };
const MYTHOS_52_FAST = { input: 16, output: 80, cache_read: 0.4, cache_write: 20 };
const MYTHOS_51 = { input: 10, output: 50, cache_read: 0.25, cache_write: 12.5 };
const MYTHOS_5 = { input: 10, output: 50, cache_read: 1, cache_write: 12.5 };
const QWEN4_MAX = { input: 1.5, output: 4.5, cache_read: 0.075, cache_write: 1.875 };
const NEON = { input: 3, output: 15, cache_read: 0.15, cache_write: 0 };
const HELIUM = { input: 1.5, output: 7.5, cache_read: 0.075, cache_write: 0 };
const MINIMAX_M4 = { input: 0.8, output: 3.1, cache_read: 0.05, cache_write: 0.8 };
const MINIMAX_M4_HS = { input: 1.6, output: 6.2, cache_read: 0.1, cache_write: 1.6 };
const MINIMAX_M31 = { input: 0.15, output: 0.6, cache_read: 0.015, cache_write: 0.15 };
const GLM_54 = { input: 1.4, output: 4.4, cache_read: 0.26 };
const GLM_FLASHX = { input: 0.37, output: 1.25, cache_read: 0.075 };
const GROK_47 = { input: 2, output: 6, cache_read: 0.5, cache_write: 0 };

// The CLI and all five edge tables must price `model` exactly like `expected`.
function assertPriced(model, expected, source, at = BEFORE) {
  assert.deepEqual(pick(pricing.getModelPricing(model, { source, at })), expected, `local ${model}`);
  for (const [name, { price }] of Object.entries(edges)) assert.deepEqual(pick(price(model, source || "", Date.parse(at))), expected, `${name} ${model}`);
}
function assertUnpriced(model, source) {
  assert.equal(pricing.getModelPricingInfo(model, { source, at: BEFORE }).status, "unpriced", `local ${model}`);
  for (const [name, { price }] of Object.entries(edges)) {
    const got = pick(price(model, source || "", Date.parse(BEFORE)));
    assert.deepEqual([got.input, got.output, got.cache_read], [0, 0, 0], `${name} ${model}`);
  }
}
// A Cline gateway or `-free` id is a known zero, not a missing price.
function assertZero(model, source) {
  assert.equal(pricing.getModelPricingInfo(model, { source, at: BEFORE }).status, "free", `local ${model}`);
  for (const [name, { price }] of Object.entries(edges)) {
    const got = pick(price(model, source || "", Date.parse(BEFORE)));
    assert.deepEqual([got.input, got.output, got.cache_read], [0, 0, 0], `${name} ${model}`);
  }
}

test("Gemini 3.6/3.7/3.8 Flash keep the introductory rate through 2026-12-31 and switch to the published standard list from 2027-01-01", () => {
  for (const version of ["3.6", "3.7", "3.8"]) {
    const model = `gemini-${version}-flash`;
    assert.equal(curated.exact[model].valid_until, BEFORE, model);
    assert.deepEqual(curated.exact[model].after_valid_until, FLASH_STANDARD, `${model} successor price`);
    for (const suffix of ["", "-thinking", "-high", "-thinking-high"]) {
      const id = `${model}${suffix}`;
      const row = (hour_start) => ({ source: "antigravity", model: id, hour_start, input_tokens: 1e6, output_tokens: 1e6, cached_input_tokens: 1e6, cache_creation_input_tokens: 0 });
      assert.deepEqual(pick(pricing.getRowPricing(row(BEFORE))), FLASH_INTRO, `${id} at ${BEFORE}`);
      assert.deepEqual(pick(pricing.getRowPricing(row(AFTER))), FLASH_STANDARD, `${id} at ${AFTER}`);
      for (const at of [AFTER, "2027-06-01T00:00:00Z"]) assert.equal(pricing.getModelPricingInfo(id, { source: "antigravity", at }).status, "priced", `${id} ${at}`);
      close(pricing.computeRowCost(row(BEFORE)), 4.575, `${id} introductory cost`);
      close(pricing.computeRowCost(row(AFTER)), 9.15, `${id} standard cost`);
      assertPriced(id, FLASH_INTRO, "antigravity", BEFORE);
      assertPriced(id, FLASH_STANDARD, "antigravity", AFTER);
    }
    // Unsourced bare ids follow the same dated entry.
    assert.equal(pricing.getModelPricingInfo(model, { at: AFTER }).status, "priced", `${model} unsourced`);
    assertPriced(model, FLASH_INTRO, undefined, BEFORE);
    assertPriced(model, FLASH_STANDARD, undefined, AFTER);
  }
  // The undated sibling is untouched by the switch.
  assertPriced("gemini-3.5-flash", { input: 1.5, output: 9, cache_read: 0.15 }, "antigravity", AFTER);
});

test("a dated entry without a successor price still expires, and the successor reaches reasoning-suffixed ids", () => {
  const dated = { ...FLASH_INTRO, valid_until: BEFORE };
  const custom = (entry, at) => ({ curated: { exact: { "gemini-3.8-flash": entry }, fuzzy: [] }, litellm: {}, source: "antigravity", atMs: Date.parse(at) });
  const expired = lookupPricing("gemini-3.8-flash-high", custom(dated, AFTER));
  assert.equal(expired.hit, false);
  assert.equal(expired.source, "expired");
  const succeeded = lookupPricing("gemini-3.8-flash-high", custom({ ...dated, after_valid_until: FLASH_STANDARD }, AFTER));
  assert.equal(succeeded.hit, true, "successor price must be returned");
  assert.deepEqual(pick(succeeded.value), FLASH_STANDARD);
  assert.deepEqual(pick(lookupPricing("gemini-3.8-flash-high", custom({ ...dated, after_valid_until: FLASH_STANDARD }, BEFORE)).value), FLASH_INTRO);
});

test("dash-normalized Flash spellings follow the same dated entry and keep unknown variants unpriced", () => {
  for (const id of ["gemini-3-8-flash", "google/gemini-3-7-flash-high", "openrouter/google/gemini-3-6-flash-thinking-high"]) {
    assertPriced(id, FLASH_INTRO, "opencode", BEFORE);
    assertPriced(id, FLASH_STANDARD, "opencode", AFTER);
  }
  for (const id of ["gemini-3-8-flash-preview", "gemini-3-8-flash-lite", "gemini-3-8-flash-n", "google/gemini-3.8-flash-high-preview"]) assertUnpriced(id);
});

test("qualified Flash prices survive cross-year aggregation in either order", () => {
  for (const model of ["google/gemini-3.8-flash", "google/gemini-3.7-flash-thinking", "router/google/gemini-3.6-flash-high"]) {
    for (const source of ["opencode", "antigravity", "cursor"]) {
      for (const hour_start of [AFTER, BEFORE, AFTER, BEFORE]) {
        const before = hour_start === BEFORE;
        close(pricing.computeRowCost(MILLION_ROW(source, model, { hour_start })), before ? 4.5 : 9, model);
        assertPriced(model, before ? FLASH_INTRO : FLASH_STANDARD, source, hour_start);
        assert.equal(pricing.getModelPricingInfo(model, { source, at: hour_start }).status, "priced");
      }
    }
  }
});

test("Cline gateway namespaces win over dated prices and provider-qualified model names", () => {
  for (const model of [
    "cline-free/qwen4-max", "cline-pass/claude-mythos-5-2-fast", "cline-free/gemini-3.8-flash",
    "cline-pass/google/gemini-3.7-flash", "router/cline-pass/google/gemini-3-6-flash-thinking-high",
    "cline-free/gemini-4-argon", "cline-free/gemini-4-neon", "cline-pass/glm-5-4",
  ]) for (const hour_start of [BEFORE, AFTER]) {
    const row = MILLION_ROW("cline", model, { hour_start });
    assert.equal(pricing.computeRowCost(row), 0, model);
    assert.equal(pricing.getModelPricingInfo(model, { source: "cline", at: hour_start }).status, "free", model);
    assert.equal(pricing.computeRowCost({ ...row, total_cost_usd: 1.25 }), 1.25, model);
    for (const { price } of Object.values(edges)) {
      assert.deepEqual(pick(price(model, "cline", Date.parse(hour_start))), { input: 0, output: 0, cache_read: 0, cache_write: 0 });
    }
  }
});

test("normalizeClaudeModel hyphenates dotted Mythos minors like Fable", () => {
  assert.equal(normalizeClaudeModel("claude-mythos-5.2"), "claude-mythos-5-2");
  assert.equal(normalizeClaudeModel("claude-mythos-5.2-fast"), "claude-mythos-5-2-fast");
  assert.equal(normalizeClaudeModel("claude-mythos-5.1"), "claude-mythos-5-1");
  assert.equal(normalizeClaudeModel("anthropic/claude-mythos-5.2"), "claude-mythos-5-2");
  assert.equal(normalizeClaudeModel("claude-fable-5.2"), "claude-fable-5-2");
  assert.equal(normalizeClaudeModel("claude-fable-5.2-fast"), "claude-fable-5-2-fast");
});

test("-fast is its own SKU: a provider-qualified fast id never inherits the longer standard key", () => {
  // Upstream c2e0585e88: without the rule the 25-char `anthropic/claude-mythos-5.2`
  // key wins contained matching over the bare fast key and bills fast at standard.
  const table = { exact: { "anthropic/claude-mythos-5.2": { input: 8, output: 40 }, "claude-mythos-5.2-fast": { input: 16, output: 80 } }, fuzzy: [] };
  const got = lookupPricing("anthropic/claude-mythos-5-2-fast", { curated: table, litellm: {} });
  assert.equal(got.hit, true);
  assert.equal(got.value.input, 16, "fast id must resolve to the fast key");
  // Live ids: the fork already carries `anthropic/claude-fable-5-2`, so this was a
  // real under-bill for gateway rows without the Claude normalizer.
  for (const [source, id] of [[undefined, "anthropic/claude-fable-5-2-fast"], ["opencode", "anthropic/claude-fable-5-2-fast"], ["opencode", "openrouter/anthropic/claude-fable-5-2-fast"], [undefined, "anthropic/claude-mythos-5-2-fast"], ["opencode", "anthropic/claude-mythos-5-2-fast"], ["opencode", "anthropic/claude-mythos-5.2-fast"]]) {
    assert.deepEqual(pick(pricing.getModelPricing(id, { source })), MYTHOS_52_FAST, `${source || "unsourced"} ${id}`);
    close(pricing.computeRowCost(MILLION_ROW(source || "opencode", id)), 96, id);
  }
  // Plain dated / provider-qualified suffixes of the standard key still match.
  for (const id of ["anthropic/claude-fable-5.2-20261109", "openrouter/anthropic/claude-fable-5.2-20261109"]) assert.deepEqual(pick(pricing.getModelPricing(id)), MYTHOS_52, id);
});

test("qwen4-max: official id, provider-qualified and dated snapshots are priced; other qwen4-* SKUs stay unpriced", () => {
  for (const id of ["qwen4-max", "dashscope/qwen4-max", "openrouter/qwen/qwen4-max", "qwen/qwen4-max", "qwen4-max-2026-11-16"]) assertPriced(id, QWEN4_MAX);
  for (const id of ["qwen4-max-preview", "qwen4-max-preview-2026-11-11", "dashscope/qwen4-max-preview", "openrouter/qwen/qwen4-max-preview", "qwen4-plus", "qwen4-flash", "qwen4-max-plus", "qwen4", "qwen4-max-thinking"]) assertUnpriced(id);
  assert.equal(pricing.getModelPricing("qwen3.8-max").input, 2);
  assert.equal(pricing.getModelPricing("qwen3.8-max").output, 6);
  // A stale live entry for the bare id cannot override the curated rate.
  assert.equal(lookupPricing("qwen4-max", { curated, litellm: { "qwen4-max": { input: 999, output: 999 } } }).value.input, 1.5);
  close(pricing.computeRowCost(MILLION_ROW("openrouter", "qwen4-max", { cached_input_tokens: 1e6, cache_creation_input_tokens: 1e6 })), 7.95);
});

test("claude-mythos-latest and claude-mythos-preview are unpriced, even behind a broad mythos needle", () => {
  const floating = ["claude-mythos-latest", "anthropic/claude-mythos-latest", "vertex_ai/claude-mythos-latest", "claude-mythos-preview", "anthropic/claude-mythos-preview"];
  for (const id of floating) { assertUnpriced(id, "claude"); assertUnpriced(id); }
  // Negative control: the same guard must not depend on which fuzzy rules exist.
  const broad = { exact: { "claude-mythos-5": MYTHOS_5 }, fuzzy: [{ match: "mythos", ref: "claude-mythos-5" }] };
  for (const id of floating) assert.equal(lookupPricing(id, { curated: broad, litellm: {} }).hit, false, id);
  assert.equal(lookupPricing("some-mythos-9", { curated: broad, litellm: {} }).hit, true, "the broad needle is live");
});

test("version-bounded mythos needles: dated ids, 5-20 and 5-21 never inherit a versioned rate", () => {
  const unknown = ["claude-mythos-5-20250901", "claude-mythos-5-20261109", "mythos-5-20", "claude-mythos-5-20", "claude-mythos-5-21"];
  for (const id of unknown) { assertUnpriced(id, "claude"); assertUnpriced(id); }
  // Negative control with only the bare needle present.
  const bare = { exact: { "claude-mythos-5": MYTHOS_5 }, fuzzy: [{ match: "mythos-5", ref: "claude-mythos-5" }] };
  for (const id of ["claude-mythos-5-20", "claude-mythos-5-20261120", "claude-mythos-5-1"]) assert.equal(lookupPricing(id, { curated: bare, litellm: {} }).hit, false, id);
  assert.deepEqual(pick(lookupPricing("claude-mythos-5", { curated: bare, litellm: {} }).value), MYTHOS_5);
  assert.deepEqual(pick(lookupPricing("Mythos 5", { curated: bare, litellm: {} }).value), MYTHOS_5, "display-name fold");
});

test("Claude Mythos 5.2 / 5.1 / 5 and fast mode price at the official rates on the CLI and every edge", () => {
  for (const [ids, expected] of [
    [["claude-mythos-5-2", "claude-mythos-5.2", "Claude Mythos 5.2", "Mythos 5.2", "anthropic/claude-mythos-5.2", "anthropic/claude-mythos-5-2", "anthropic.claude-mythos-5-2", "global.anthropic.claude-mythos-5-2", "us.anthropic.claude-mythos-5-2", "eu.anthropic.claude-mythos-5-2", "vertex_ai/claude-mythos-5-2", "azure_ai/claude-mythos-5-2", "openrouter/anthropic/claude-mythos-5.2"], MYTHOS_52],
    [["claude-mythos-5-2-fast", "claude-mythos-5.2-fast", "azure_ai/claude-mythos-5-2-fast", "anthropic/claude-mythos-5.2-fast"], MYTHOS_52_FAST],
    [["claude-mythos-5-1", "claude-mythos-5.1", "anthropic/claude-mythos-5.1", "anthropic/claude-mythos-5-1", "anthropic.claude-mythos-5-1", "Mythos 5.1"], MYTHOS_51],
    [["claude-mythos-5", "anthropic.claude-mythos-5", "Mythos 5"], MYTHOS_5],
  ]) {
    for (const id of ids) assert.deepEqual(pick(pricing.getModelPricing(id, { source: "claude" })), expected, `claude ${id}`);
  }
  for (const id of ["anthropic/claude-mythos-5.2", "bedrock/us-gov-east-1/anthropic.claude-mythos-5-2", "Mythos 5.2", "Claude Mythos 5.2"]) {
    const got = pricing.getModelPricing(id);
    assert.equal(got.input, 8, id);
    assert.equal(got.output, 40, id);
  }
  assert.deepEqual(pick(pricing.getModelPricing("claude-fable-5-2")), MYTHOS_52, "Fable 5.2 unchanged");
  assert.deepEqual(pick(pricing.getModelPricing("claude-fable-5")), { input: 10, output: 50, cache_read: 1, cache_write: 12.5 }, "Fable 5 unchanged");
  close(pricing.computeRowCost(MILLION_ROW("claude", "claude-mythos-5-2")), 48);
  // No broad fallback: an unknown Mythos SKU stays unpriced.
  assertUnpriced("claude-mythos", "claude");
});

test("Gemini 4 Neon / Gemini Helium Standard: bare, thinking-level and provider-qualified ids are priced; other suffixes stay unpriced", () => {
  const levels = ["", "-minimal", "-low", "-medium", "-high", "-xhigh"];
  for (const source of [undefined, "cursor", "antigravity", "opencode"]) {
    for (const level of levels) {
      assertPriced(`google/gemini-4-neon${level}`, NEON, source);
      assertPriced(`google/gemini-helium${level}`, HELIUM, source);
    }
    assertPriced("openrouter/google/gemini-4-neon", NEON, source);
    assertPriced("openrouter/google/gemini-helium", HELIUM, source);
  }
  for (const id of ["gemini-4-neon", "gemini-4.neon", "gemini-4-neon-high", "gemini-helium", "gemini-helium-minimal"]) assertPriced(id, /neon/.test(id) ? NEON : HELIUM);
  // Display names only resolve through a source normalizer; the edge has none.
  assert.deepEqual(pick(pricing.getModelPricing("Gemini 4 Neon (high)", { source: "cursor" })), NEON);
  const poison = { "gemini-helium": { input: 999, output: 999, cache_read: 999 }, "gemini-4-neon": { input: 999, output: 999, cache_read: 999 } };
  for (const id of ["gemini-helium-lite", "gemini-helium-preview", "gemini-helium-batch", "gemini-4-neon-preview", "gemini-4-neon-lite", "gemini-4-neon-batch", "google/gemini-4-neon-batch", "gemini-4-neon-2026-11-19", "google/gemini-4-neon-preview"]) {
    assertUnpriced(id);
    assert.equal(lookupPricing(id, { curated, litellm: poison }).hit, false, `${id} must not inherit through LiteLLM reverse-substring`);
  }
  for (const [id, source] of [["cline-free/gemini-4-neon", "cline"], ["cline-pass/google/gemini-4-neon", "cline"], ["cline-free/gemini-helium-high", "cline"], ["cline-pass/gemini-helium", "cline"]]) assertZero(id, source);
  assertZero("gemini-helium-free");
  // Sibling Gemini 4 SKUs keep their own resolution and dating.
  assertPriced("gemini-4-hydrogen", { input: 1.5, output: 7.5, cache_read: 0.075, cache_write: 0 }, "antigravity");
  assertUnpriced("gemini-4-hydrogen-preview");
  assertPriced("gemini-4-carbon", { input: 2, output: 10, cache_read: 0.1, cache_write: 0 }, undefined, "2026-11-30T23:59:59.999Z");
  assertPriced("gemini-4-carbon", { input: 4, output: 20, cache_read: 0.2, cache_write: 0 }, undefined, "2026-12-01T00:00:00Z");
});

test("MiniMax-M4 / M4-Highspeed / M3.1-Flash, GLM-5.4 / FlashX and grok-4.7-latest resolve to their official rates on the CLI and every edge", () => {
  for (const id of ["MiniMax-M4", "minimax-m4", "openrouter/minimax/MiniMax-M4", "provider:minimax/MiniMax-M3.1-Flash"]) assertPriced(id, /M3\.1/.test(id) ? MINIMAX_M31 : MINIMAX_M4);
  for (const id of ["MiniMax-M4-Highspeed", "minimax-m4-highspeed", "MiniMax-M4-highspeed", "minimax/MiniMax-M4-Highspeed", "openrouter/minimax/minimax-m4-highspeed"]) assertPriced(id, MINIMAX_M4_HS);
  for (const id of ["MiniMax-M3.1-Flash", "minimax-m3.1-flash", "minimax-m3-1-flash"]) assertPriced(id, MINIMAX_M31);
  assert.deepEqual(pick(pricing.getModelPricing("MiniMax-M3.1-Flash", { source: "minimax-code" })), MINIMAX_M31);
  assertPriced("minimax-m3", { input: 0.3, output: 1.2, cache_read: 0.06, cache_write: 0 });
  // The dashed M3.1-Flash id used to inherit M3 rates through the minimax-m3 needle.
  assert.notEqual(pricing.getModelPricing("minimax-m3-1-flash").input, pricing.getModelPricing("minimax-m3").input);
  close(pricing.computeRowCost(MILLION_ROW("minimax-code", "MiniMax-M4", { cached_input_tokens: 1e6, cache_creation_input_tokens: 1e6 })), 4.75);
  for (const id of ["glm-5.4", "GLM-5.4", "zai/glm-5.4"]) assertPriced(id, GLM_54);
  for (const id of ["glm-5-4", "gateway/zai/GLM-5-4"]) assertPriced(id, GLM_54);
  for (const id of ["glm-5-3-flashx", "zai/glm-5-3-flashx-legal"]) assertPriced(id, GLM_FLASHX);
  for (const id of ["glm-5.3-flashx", "GLM-5.3-FlashX", "zai/glm-5.3-flashx", "glm-5.3-flashx-legal", "GLM-5.3-FlashX-Legal", "zai/glm-5.3-flashx-legal"]) assertPriced(id, GLM_FLASHX);
  assertPriced("glm-5.3-flash", { input: 0.15, output: 0.5, cache_read: 0.03 });
  assertPriced("glm-5", { input: 1, output: 3.2, cache_read: 0.2 });
  assertPriced("grok-4.7-latest", GROK_47);
  assert.deepEqual(pick(pricing.getModelPricing("grok-4.7-latest", { source: "grok-build" })), GROK_47);
  close(pricing.computeRowCost(MILLION_ROW("zcode", "glm-5.4", { cached_input_tokens: 1e6 })), 6.06);
  close(pricing.computeRowCost(MILLION_ROW("grok-build", "grok-4.7-latest", { cached_input_tokens: 1e6 })), 8.5);
});

test("curated fuzzy rules and edge matchers keep each specific SKU ahead of its substring", () => {
  const needles = curated.fuzzy.map((rule) => rule.match);
  const order = (a, b) => { const ia = needles.indexOf(a), ib = needles.indexOf(b); assert.ok(ia !== -1 && ib !== -1 && ia < ib, `${a} must precede ${b}`); };
  for (const [a, b] of [["mythos-5-2-fast", "mythos-5-2"], ["mythos-5.2-fast", "mythos-5.2"], ["mythos-5-2", "mythos-5"], ["mythos-5-1", "mythos-5"], ["minimax-m3.1-flash", "minimax-m3"], ["minimax-m3-1-flash", "minimax-m3"], ["minimax-m4-highspeed", "minimax-m4"], ["minimax-m4", "minimax-m3"], ["glm-5.3-flashx-legal", "glm-5.3-flash"], ["glm-5.3-flashx", "glm-5.3-flash"]]) order(a, b);
  const block = fs.readFileSync(path.join(__dirname, "../dashboard/edge-patches/tokentracker-account-daily.ts"), "utf8");
  const edgeOrder = (a, b) => { const ia = block.indexOf(a), ib = block.indexOf(b); assert.ok(ia !== -1 && ib !== -1 && ia < ib, `edge "${a}" must precede "${b}"`); };
  edgeOrder("claude-mythos-(?:latest|preview)", "const fable = lower.replace");
  edgeOrder("/mythos-5[.-]2-fast(?:$|[^0-9.])/", "/mythos-5[.-]2(?:$|[^0-9.])/");
  edgeOrder("/mythos-5[.-]2(?:$|[^0-9.])/", "/mythos-5[.-]1(?:$|[^0-9.])/");
  edgeOrder("/mythos-5[.-]1(?:$|[^0-9.])/", "/mythos-5(?:$|[^0-9.-])/");
  edgeOrder('lower.includes("minimax-m4")', 'lower.includes("minimax-m3"))');
  edgeOrder('lower.includes("glm-5.4")', 'lower.includes("glm-5"))');
  edgeOrder('lower.includes("glm-5.3-flashx")', 'lower.includes("glm-5.3-flash"))');
});
test("every entry added in this port resolves to its price on the CLI and in all five edge tables", () => {
  const added = { "claude-mythos-5-2": MYTHOS_52, "claude-mythos-5.2": MYTHOS_52, "claude-mythos-5-2-fast": MYTHOS_52_FAST, "claude-mythos-5.2-fast": MYTHOS_52_FAST, "claude-mythos-5-1": MYTHOS_51, "claude-mythos-5.1": MYTHOS_51, "claude-mythos-5": MYTHOS_5, "gemini-4-neon": NEON, "gemini-helium": HELIUM, "MiniMax-M4": MINIMAX_M4, "MiniMax-M4-Highspeed": MINIMAX_M4_HS, "MiniMax-M3.1-Flash": MINIMAX_M31, "glm-5.4": GLM_54, "glm-5.3-flashx": GLM_FLASHX, "glm-5.3-flashx-legal": GLM_FLASHX, "grok-4.7-latest": GROK_47 };
  for (const [id, expected] of Object.entries(added)) {
    assert.deepEqual(pick(curated.exact[id]), expected, `curated ${id}`);
    assert.equal(pricing.getModelPricingInfo(id).status, "priced", id);
    assert.deepEqual(pick(pricing.getModelPricing(id)), expected, `local ${id}`);
    for (const [name, { price, table }] of Object.entries(edges)) {
      assert.deepEqual(pick(table[id]), expected, `${name} table ${id}`);
      assert.deepEqual(pick(price(id)), expected, `${name} ${id}`);
    }
  }
  // The successor prices added for the dated Flash ids resolve after expiry too.
  for (const version of ["3.6", "3.7", "3.8"]) assertPriced(`gemini-${version}-flash`, FLASH_STANDARD, "antigravity", AFTER);
});

test("the five edge pricing blocks are byte-identical after the port", () => {
  const re = /const MODEL_PRICING[\s\S]*?\nfunction getModelPricing\(model: string, source = "", atMs = Date\.now\(\)\) \{[\s\S]*?\n\}/;
  for (const name of edgeNames) assert.equal(fs.readFileSync(path.join(__dirname, `../dashboard/edge-patches/${name}.ts`), "utf8").match(re)[0], canonicalBlock.match(re)[0], name);
});
