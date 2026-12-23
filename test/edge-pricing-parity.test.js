"use strict";

// The cloud edge functions each embed a hand-maintained copy of the model
// pricing table (MODEL_PRICING + getModelPricing fuzzy chain). These copies
// MUST be byte-identical across all five files — drift silently prices the
// same row differently per endpoint (real incident: leaderboard-profile
// missed kimi-k2.6 + the mimo-v2.5 family until 2026-06, so the profile
// modal showed $0 / -60% cost for those models while the leaderboard list
// priced them correctly). This test fails loudly on any divergence.
//
// To change pricing: edit tokentracker-leaderboard-refresh.ts (canonical),
// then copy the identical block into the other four files.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { transformSync } = require("esbuild");
const { test } = require("node:test");
const assert = require("node:assert");
const curatedPricing = require("../src/lib/pricing/curated-overrides.json");

const ROOT = path.join(__dirname, "..");
const EDGE_DIR = "dashboard/edge-patches";

const CANONICAL = "tokentracker-leaderboard-refresh.ts";
const MIRRORS = [
  "tokentracker-account-daily.ts",
  "tokentracker-account-summary.ts",
  "tokentracker-account-model-breakdown.ts",
  "tokentracker-leaderboard-profile.ts",
];

const MODEL_API_CALL_SITES = [
  // account-daily folds per-model totals in Postgres (account_daily_compact),
  // same as account-heatmap below: the call site to pin is the one copying
  // Postgres' model keys through untouched.
  [
    "tokentracker-account-daily.ts",
    /for \(const name of Object\.keys\(models\)\) mdl\[name\] = Number\(models\[name\]\) \|\| 0;/,
  ],
  ["tokentracker-account-model-breakdown.ts", /model: mdl, model_id: mdl/],
  ["tokentracker-leaderboard-profile.ts", /favoriteModel = \{ model_name: model, total_tokens: tokens \};/],
  ["tokentracker-account-hourly.ts", /const mdl = String\(row\.model \|\| "unknown"\);/],
  ["tokentracker-account-monthly.ts", /const mdl = String\(row\.model \|\| "unknown"\);/],
  // account-heatmap folds per-model totals in Postgres (account_heatmap_compact),
  // so there is no per-row String(row.model) here any more. The call site to pin
  // is the one that copies Postgres' model keys through untouched — that is what
  // would break if someone reintroduced display-name mapping on the edge.
  [
    "tokentracker-account-heatmap.ts",
    /for \(const name of Object\.keys\(models\)\) mdl\[name\] = Number\(models\[name\]\) \|\| 0;/,
  ],
];

const BLOCK_RE =
  /const MODEL_PRICING[\s\S]*?\nfunction getModelPricing\(model: string(?:, source = "")?(?:, atMs = Date\.now\(\))?\) \{[\s\S]*?\n\}/;

function readEdge(name) {
  return fs.readFileSync(path.join(ROOT, EDGE_DIR, name), "utf8");
}

function extractBlock(name) {
  const m = readEdge(name).match(BLOCK_RE);
  assert.ok(m, `${name}: MODEL_PRICING/getModelPricing block not found`);
  return m[0];
}

const ROW_PRICING_RE = /\nfunction getRowPricing\([\s\S]*?\n\}/;

function extractRowPricing(name) {
  const m = readEdge(name).match(ROW_PRICING_RE);
  assert.ok(m, `${name}: getRowPricing not found`);
  return m[0];
}

test("MODEL_PRICING + getModelPricing are byte-identical across all 5 edge files", () => {
  const canonical = extractBlock(CANONICAL);
  for (const name of MIRRORS) {
    assert.strictEqual(
      extractBlock(name),
      canonical,
      `${name} pricing block drifted from ${CANONICAL} — copy the canonical block over verbatim`,
    );
  }
});

test("Gemini introductory pricing ends for reasoning suffixes in every edge function and falls to the standard list", () => {
    const { getRowPricing: localPricing } = require("../src/lib/pricing");
    const before = "2026-12-31T23:59:59.999Z", after = "2027-01-01T00:00:00Z";
    // Introductory $0.75/$3.75/$0.075 through 2026-12-31, then the published
    // standard list $1.50/$7.50/$0.15 (cloud.google.com/model-garden/pricing).
    const standard = { [before]: { input: 0.75, output: 3.75, cache_read: 0.075 }, [after]: { input: 1.5, output: 7.5, cache_read: 0.15 } };
    for (const name of [CANONICAL, ...MIRRORS]) {
      const { code } = transformSync(extractBlock(name), { loader: "ts", target: "es2020" });
      const edgePricing = vm.runInNewContext(`${code}\ngetModelPricing;`);
      for (const version of ["3.6", "3.7", "3.8"]) for (const suffix of ["", "-thinking", "-high", "-thinking-high"]) {
        const model = `gemini-${version}-flash${suffix}`;
        for (const hour_start of [before, after]) {
          const expected = localPricing({ source: "antigravity", model, hour_start });
          const actual = edgePricing(model, "antigravity", Date.parse(hour_start));
          assert.equal(expected.input, standard[hour_start].input, model);
          assert.equal(actual.input, expected.input, `${name}: ${model} at ${hour_start}`);
          assert.equal(actual.output, expected.output, `${name}: ${model} at ${hour_start}`);
          assert.equal(actual.cache_read, standard[hour_start].cache_read, `${name}: ${model} at ${hour_start}`);
        }
      }
      assert.equal(edgePricing("gemini-3.5-flash-thinking", "antigravity", Date.parse(after)).input, 1.5);
    }
  });


test("reviewed OpenCode free IDs retain zero prices across local and every edge table", () => {
  const { VERIFIED_FREE_IDS } = require("../src/lib/proxy/opencode-free/catalog");
  for (const name of [CANONICAL, ...MIRRORS]) {
    const { code } = transformSync(extractBlock(name), { loader: "ts", target: "es2020" });
    const pricing = vm.runInNewContext(`${code}\ngetModelPricing;`);
    for (const id of VERIFIED_FREE_IDS) {
      const zero = { input: 0, output: 0, cache_read: 0, cache_write: 0 };
      assert.deepEqual(JSON.parse(JSON.stringify(pricing(id))), zero, `${name}: ${id}`);
      const local = curatedPricing.exact[id];
      assert.deepEqual(Object.fromEntries(Object.keys(zero).map((key) => [key, local[key]])), zero, id);
    }
    assert.ok(pricing("deepseek-v4.1-flash").input > 0);
  }
});

test("Qwen3.8 Flash local and all cloud paths share full cache pricing (#715)", () => {
  const { getModelPricing: localPricing, computeRowCost } = require("../src/lib/pricing");
  const expected = { input: 0.15, output: 0.47, cache_read: 0.016, cache_write: 0.2 };
  const variants = ["qwen3.8-flash", "QWEN3.8-FLASH", "qwen3-8-flash", "dashscope/qwen3.8-flash",
    "qwen_ai_platform/qwen3.8-flash", "openrouter/qwen/qwen3.8-flash", "qwen3.8-flash-2026-09-01"];
  for (const name of [CANONICAL, ...MIRRORS]) {
    const { code } = transformSync(extractBlock(name), { loader: "ts", target: "es2020" });
    const edgePricing = vm.runInNewContext(`${code}\ngetModelPricing;`);
    for (const model of variants) {
      const local = localPricing(model);
      assert.deepEqual(Object.fromEntries(Object.keys(expected).map(key => [key, local[key]])), expected, model);
      assert.deepEqual(JSON.parse(JSON.stringify(edgePricing(model))), expected, `${name}: ${model}`);
      const cost = computeRowCost({ model, input_tokens: 1e6, output_tokens: 1e6,
        cached_input_tokens: 1e6, cache_creation_input_tokens: 1e6 });
      assert.ok(Math.abs(cost - 0.836) < 1e-12, `${model}: cache cost must not be omitted`);
    }
    for (const model of ["qwen3.8-flash-next", "qwen3.8-max", "qwen3.7-flash"]) {
      assert.notDeepEqual(JSON.parse(JSON.stringify(edgePricing(model))), expected, `${name}: distinct SKU ${model}`);
    }
  }
});

test("Qwen3.8 Max local and all cloud paths share Singapore International rates (#744)", () => {
  const { getModelPricing: localPricing, computeRowCost } = require("../src/lib/pricing");
  const expected = { input: 2, output: 6, cache_read: 0.17, cache_write: 2.5 };
  const variants = ["qwen3.8-max", "QWEN3.8-MAX", "qwen3-8-max", "qwen3.8-max-0902",
    "qwen3.8-max-2026-09-02", "dashscope/qwen3.8-max", "openrouter/qwen/qwen3.8-max"];
  for (const name of [CANONICAL, ...MIRRORS]) {
    const { code } = transformSync(extractBlock(name), { loader: "ts", target: "es2020" });
    const edgePricing = vm.runInNewContext(`${code}\ngetModelPricing;`);
    for (const model of variants) {
      const local = localPricing(model);
      assert.deepEqual(Object.fromEntries(Object.keys(expected).map(key => [key, local[key]])), expected, model);
      assert.deepEqual(JSON.parse(JSON.stringify(edgePricing(model))), expected, `${name}: ${model}`);
    }
    const cost = computeRowCost({ model: "qwen3.8-max", input_tokens: 1e6, output_tokens: 1e6,
      cached_input_tokens: 1e6, cache_creation_input_tokens: 1e6 });
    assert.ok(Math.abs(cost - 10.67) < 1e-12, "qwen3.8-max cache cost must not be omitted");
    assert.notDeepEqual(JSON.parse(JSON.stringify(edgePricing("qwen3.8-max"))),
      JSON.parse(JSON.stringify(edgePricing("qwen3.8-flash"))));
  }
});

test("Kimi K3.1 Pro / Highspeed priced distinctly from kimi-k3 locally and in all cloud paths", () => {
  const { getModelPricing: localPricing } = require("../src/lib/pricing");
  const cases = [
    ["kimi-k3.1-pro", { input: 2, output: 10, cache_read: 0.2, cache_write: 2 }],
    ["k3.1pro", { input: 2, output: 10, cache_read: 0.2, cache_write: 2 }],
    ["kimi-k3.1-pro-highspeed", { input: 4, output: 20, cache_read: 0.2, cache_write: 4 }],
    ["moonshot/kimi-k3.1-pro-highspeed", { input: 4, output: 20, cache_read: 0.2, cache_write: 4 }],
  ];
  for (const name of [CANONICAL, ...MIRRORS]) {
    const { code } = transformSync(extractBlock(name), { loader: "ts", target: "es2020" });
    const edgePricing = vm.runInNewContext(`${code}\ngetModelPricing;`);
    for (const [model, rates] of cases) {
      assert.deepEqual(JSON.parse(JSON.stringify(edgePricing(model))), rates, `${name}: ${model}`);
      assert.equal(localPricing(model).input, rates.input, `local ${model}`);
      assert.equal(localPricing(model).output, rates.output, `local ${model}`);
    }
    assert.notDeepEqual(
      JSON.parse(JSON.stringify(edgePricing("kimi-k3.1-pro"))),
      JSON.parse(JSON.stringify(edgePricing("kimi-k3"))),
      `${name}: k3.1-pro must not inherit kimi-k3`,
    );
  }
});

test("Kimi K2.8 Preview aliases stay unpriced locally and in all cloud paths (#766)", () => {
  const { getModelPricing: localPricing } = require("../src/lib/pricing");
  const aliases = [
    "k2.8", "kimicoding", "kimi-k2.8", "kimicoding/k2.8",
    "kimi-k2-8", "kimicoding/k2-8", "KIMICODING/K2-8",
  ];
  for (const name of [CANONICAL, ...MIRRORS]) {
    const { code } = transformSync(extractBlock(name), { loader: "ts", target: "es2020" });
    const edgePricing = vm.runInNewContext(`${code}\ngetModelPricing;`);
    for (const model of aliases) {
      assert.equal(localPricing(model).input, 0, model);
      assert.deepEqual(
        JSON.parse(JSON.stringify(edgePricing(model))),
        { input: 0, output: 0, cache_read: 0, cache_write: 0 },
        `${name}: ${model}`,
      );
    }
    assert.ok(edgePricing("kimi-k2.5").input > 0, name);
    assert.ok(edgePricing("kimi-for-coding").input > 0, name);
    // Only K2.8 aliases are zero. A prefixed K2.5 id keeps k2.5 rates on both sides.
    const localK25 = localPricing("kimicoding/kimi-k2.5");
    assert.equal(localK25.input, 0.6, name);
    assert.deepEqual(JSON.parse(JSON.stringify(edgePricing("kimicoding/kimi-k2.5"))),
      JSON.parse(JSON.stringify(edgePricing("kimi-k2.5"))), name);
  }
});

test("Kimi K2.7 Code HighSpeed doubles the base rate locally and in all cloud paths", () => {
  const { getModelPricing: localPricing } = require("../src/lib/pricing");
  const expected = { input: 1.9, output: 8, cache_read: 0.38 };
  for (const name of [CANONICAL, ...MIRRORS]) {
    const { code } = transformSync(extractBlock(name), { loader: "ts", target: "es2020" });
    const edgePricing = vm.runInNewContext(`${code}\ngetModelPricing;`);
    for (const model of [
      "kimi-k2.7-code-highspeed",
      "moonshot/kimi-k2.7-code-highspeed",
      "openrouter/moonshotai/kimi-k2.7-code-highspeed",
    ]) {
      const edge = JSON.parse(JSON.stringify(edgePricing(model)));
      assert.deepEqual({ input: edge.input, output: edge.output, cache_read: edge.cache_read }, expected, `${name}: ${model}`);
      const local = localPricing(model);
      assert.deepEqual({ input: local.input, output: local.output, cache_read: local.cache_read }, expected, `local: ${model}`);
    }
  }
});

test("non-OpenCode -free SKUs are zero on local and every cloud path (#744)", () => {
  const { getModelPricingInfo } = require("../src/lib/pricing");
  for (const model of ["minimax-m2.5-free", "muse-spark-1.2-contributor-free", "muse-spark-1.3-contributor-free"]) {
    assert.equal(getModelPricingInfo(model, { source: "muse" }).status, "free", model);
  }
  for (const name of [CANONICAL, ...MIRRORS]) {
    const { code } = transformSync(extractBlock(name), { loader: "ts", target: "es2020" });
    const edgePricing = vm.runInNewContext(`${code}\ngetModelPricing;`);
    for (const model of ["minimax-m2.5-free", "unlisted-model-free"]) {
      assert.deepEqual(
        JSON.parse(JSON.stringify(edgePricing(model))),
        { input: 0, output: 0, cache_read: 0, cache_write: 0 },
        `${name}: ${model}`,
      );
    }
  }
});

test("Claude Haiku 5.5 prices identically on local and all cloud paths", () => {
  const { getModelPricing: localPricing } = require("../src/lib/pricing");
  const expected = { input: 0.1, output: 0.5, cache_read: 0.01, cache_write: 0.125 };
  for (const name of [CANONICAL, ...MIRRORS]) {
    const { code } = transformSync(extractBlock(name), { loader: "ts", target: "es2020" });
    const edgePricing = vm.runInNewContext(`${code}\ngetModelPricing;`);
    for (const model of ["claude-haiku-5-5", "claude-haiku-5.5"]) {
      const edge = JSON.parse(JSON.stringify(edgePricing(model)));
      assert.deepEqual(edge, expected, `${name}: ${model} must not fall back to the haiku-4-5 catch-all`);
      const local = localPricing(model);
      assert.deepEqual(
        Object.fromEntries(Object.keys(expected).map((key) => [key, local[key]])),
        expected,
        `${model}: local curated pricing diverged from the edge block`,
      );
    }
  }
});

test("canonical pricing block retains regression-prone entries and matcher order", () => {
  const block = extractBlock(CANONICAL);

  // Entries whose absence has already shipped real mispricing.
  for (const key of [
    '"kimi-k2.6"',
    '"kimi-k3.1-pro"',
    '"kimi-k3.1-pro-highspeed"',
    '"qwen3.8-max"',
    '"qwen3.8-max-0902"',
    '"qwen3.8-max-2026-09-02"',
    '"mimo-v2.5-pro"',
    '"mimo-v2.5"',
    '"mimo-v2-flash"',
    '"cursor-grok-4.5"',
    '"cursor-grok-4.5-fast"',
    '"glm-5.3"',
    '"glm-5.3-flash"',
    '"deepseek-v4.1-flash"',
    '"deepseek-flash"',
    '"claude-haiku-5-5"',
  ]) {
    assert.ok(block.includes(`${key}:`), `canonical table lost ${key}`);
  }

  // gpt-5.4-medium is NOT a SKU (reasoning-effort suffix); a stale exact
  // entry used to bill it at 60% of the real gpt-5.4 rate.
  assert.ok(
    !block.includes('"gpt-5.4-medium":'),
    "gpt-5.4-medium exact entry reintroduced — it must fall through to gpt-5.4",
  );

  // Specific matchers must precede their broader substring matchers.
  const order = (a, b) => {
    const ia = block.indexOf(a);
    const ib = block.indexOf(b);
    assert.ok(ia !== -1, `matcher missing: ${a}`);
    assert.ok(ib !== -1, `matcher missing: ${b}`);
    assert.ok(ia < ib, `matcher "${a}" must precede "${b}"`);
  };
  order('lower.includes("gpt-5.4-pro")', 'lower.includes("gpt-5.4")');
  order('lower.includes("gpt-5.1-codex-mini")', 'lower.includes("gpt-5.1")');
  order(
    'lower.includes("gemini-3") && lower.includes("pro")',
    'lower.includes("gemini-3"))',
  );
  order('lower.includes("kimi-k2.6")', 'lower.includes("kimi")');
  order('lower.includes("kimi-k3.1-pro-highspeed")', 'lower.includes("kimi-k3.1-pro")');
  order('lower.includes("kimi-k3.1-pro")', 'lower.includes("kimi-k3")');
  order('lower.includes("kimi-k3")', 'lower.includes("kimi")');
  order('lower.includes("mimo-v2.5-pro")', 'lower.includes("mimo-v2.5")');
  order(
    'lower.includes("grok-4.5") && lower.includes("fast")',
    'lower.includes("grok-4.5"))',
  );
  order('lower.includes("grok-4.5"))', 'lower.includes("grok-4"))');
  // GLM-5.3 Flash is a distinct cheap SKU ($0.15/$0.50 vs the flagship's
  // $1.4/$4.4); its matcher must precede the base glm-5.3 matcher (substring)
  // and glm-5.3 must precede glm-5, or flash rows bill at 6.7x.
  order('lower.includes("glm-5.3-flash")', 'lower.includes("glm-5.3")');
  order('lower.includes("glm-5.3")', 'lower.includes("glm-5")');
  // Haiku 5.5 is a distinct cheap SKU ($0.1/$0.5); its matcher must precede
  // the generic haiku catch-all (claude-haiku-4-5 rates, 10x higher) or the
  // 5.5 seed silently misprices on the edge.
  order('/haiku-5[.-]5(?:$|[^0-9.])/', 'lower.includes("haiku")');
});

test("canonical pricing block retains the complete iFlytek MaaS source table", () => {
  const block = extractBlock(CANONICAL);
  const pricingMatch = block.match(
    /const IFLYTEK_MAAS_MODEL_PRICING:[^=]+ = (\{[\s\S]*?\n\});/,
  );
  assert.ok(pricingMatch, "iFlytek MaaS 定价必须使用 Record<string, Pricing> 对象");
  const edgePricing = vm.runInNewContext(`(${pricingMatch[1]})`);
  assert.deepEqual(
    JSON.parse(JSON.stringify(edgePricing)),
    curatedPricing.source_exact.acode,
    "Edge iFlytek MaaS 定价必须与 source_exact.acode 完全一致",
  );
  assert.equal(curatedPricing.source_alias?.acode, undefined, "定价配置不得维护 iFlytek MaaS displayName 映射");
  assert.ok(!block.includes("Array<readonly [string, string, number"), "iFlytek MaaS 定价不得使用位置型 tuple");
  assert.ok(!block.includes("MODEL_ALIASES"), "定价区块不得维护 displayName 到 service ID 的映射");
  assert.ok(!block.includes("IFLYTEK_MAAS_MODEL_NAMES"), "定价区块不得维护 displayName");
  assert.ok(!block.includes("getModelDisplayName"), "定价区块不得包含展示逻辑");
  assert.ok(block.includes('if (lower === "xsparkx2agent") return "xsparkx2";'));
  assert.ok(block.includes("return lower;"));
  assert.ok(block.includes('source.toLowerCase() === "acode"'));
  assert.ok(
    block.includes("if (iFlytekMaasPricing) return iFlytekMaasPricing;"),
    "iFlytek MaaS source misses must continue through public pricing",
  );
  assert.ok(
    !block.includes("return iFlytekMaasPricing || ZERO_PRICING;"),
    "iFlytek MaaS source misses must not return zero before public pricing",
  );
});

test("all edge pricing implementations leave unresolved AStudio routers unpriced", () => {
  for (const name of [CANONICAL, ...MIRRORS]) {
    const { code } = transformSync(extractBlock(name), { loader: "ts", target: "es2020" });
    const getModelPricing = vm.runInNewContext(`${code}\ngetModelPricing;`);
    for (const model of [
      "auto", "something-auto", "astronclaw-auto", "future-auto",
      "glm-5.3-auto", " AUTO ", " Something-AUTO ",
    ]) {
      assert.deepEqual(
        JSON.parse(JSON.stringify(getModelPricing(model, "ACODE"))),
        { input: 0, output: 0, cache_read: 0, cache_write: 0 },
        `${name}: ${model}`,
      );
    }
    for (const [model, expected] of [
      ["xsparkx2agent", curatedPricing.source_exact.acode.xsparkx2],
      ["xopglm53", curatedPricing.source_exact.acode.xopglm53],
    ]) {
      assert.deepEqual(
        JSON.parse(JSON.stringify(getModelPricing(model, "acode"))),
        expected,
        `${name}: ${model}`,
      );
    }
    assert.deepEqual(getModelPricing("gpt-5.4", "acode"), getModelPricing("gpt-5.4"), name);
    assert.ok(getModelPricing("gpt-5.4", "acode").input > 0, name);
    assert.equal(getModelPricing("auto", "cursor").input, 1.25, name);
  }
});

test("edge APIs preserve raw model IDs without display-name conversion", () => {
  for (const name of fs.readdirSync(path.join(ROOT, EDGE_DIR)).filter((file) => file.endsWith(".ts"))) {
    const source = readEdge(name);
    assert.ok(!source.includes("IFLYTEK_MAAS_MODEL_NAMES"), `${name}: Edge 不得维护 displayName`);
    assert.ok(!source.includes("getModelDisplayName"), `${name}: Edge 不得转换 model ID`);
  }

  for (const [name, pattern] of MODEL_API_CALL_SITES) {
    assert.match(readEdge(name), pattern, `${name}: raw model ID call site missing`);
  }
});

test("all cloud cost paths avoid double-billing Acode reasoning tokens", () => {
  for (const name of [CANONICAL, ...MIRRORS]) {
    const source = readEdge(name);
    assert.match(
      source,
      /(?:row\.source|src) === "codex" \|\| (?:row\.source|src) === "acode" \|\| (?:row\.source|src) === "every-code"/,
      `${name}: Acode reasoning tokens must already be included in output`,
    );
    assert.ok(
      source.includes('if ((row.source || "").toLowerCase() === "acode") return pricing;'),
      `${name}: AStudio source prices must bypass generic DeepSeek time pricing`,
    );
  }
});

test("all cloud cost paths keep Pi Copilot subscription rows at zero cost", () => {
  for (const name of [CANONICAL, ...MIRRORS]) {
    const source = readEdge(name);
    assert.ok(source.includes('"pi-github-copilot"'), `${name}: Pi Copilot source missing`);
    assert.ok(source.includes('"pi-copilot"'), `${name}: Pi Copilot alias missing`);
    if (name === "tokentracker-account-model-breakdown.ts") {
      assert.match(
        source,
        /ma\.totalCostUsd \+= subscriptionBacked\s*\? 0/,
        `${name}: subscription rows must bypass model pricing`,
      );
    } else {
      assert.match(
        source,
        /if \(row\.source === "pi-github-copilot" \|\| row\.source === "pi-copilot"\) return 0;/,
        `${name}: subscription rows must bypass model pricing`,
      );
    }
  }
});

test("all cloud cost paths distinguish local usage from metered Unsloth providers", () => {
  for (const name of [CANONICAL, ...MIRRORS]) {
    const source = readEdge(name);
    assert.ok(source.includes('"lmstudio"'), `${name}: LM Studio zero-cost guard missing`);
    assert.ok(
      source.includes('__tokentracker_unpriced_unsloth_model__'),
      `${name}: Unsloth local/unpriced model guard missing`,
    );
    assert.match(
      source,
      /\^\(local\|unpriced\)\\\//,
      `${name}: Unsloth guard must cover local and ambiguous provider routes`,
    );
    assert.match(
      source,
      /String\(row\.model \|\| (?:""|"unknown")\)\.trim\(\)/,
      `${name}: model must be trimmed before the Unsloth pricing guard`,
    );
  }
});

test("all cloud cost paths only prefer provider-reported costs for authoritative sources", () => {
  for (const name of [CANONICAL, ...MIRRORS]) {
    const source = readEdge(name);
    assert.ok(source.includes("total_cost_usd"), `${name}: reported cost field missing`);
    assert.ok(source.includes("reportedCost"), `${name}: reported cost branch missing`);
    assert.match(
      source,
      /const SOURCES_WITH_AUTHORITATIVE_COST = new Set\(\["grok", "cline"\]\);/,
      `${name}: authoritative cost sources must be explicitly allowlisted`,
    );
    assert.match(
      source,
      /SOURCES_WITH_AUTHORITATIVE_COST\.has\((?:row\.source|src)\)[\s\S]*?Number\.isFinite\(reportedCost\)[\s\S]*?reportedCost > 0/,
      `${name}: positive reported cost must be gated by source`,
    );
  }
});

for (const name of [CANONICAL, ...MIRRORS]) {
  test(`Command Code model-table estimates agree locally and in ${name}`, () => {
    const source = readEdge(name);
    const allowlist = source.match(/const SOURCES_WITH_AUTHORITATIVE_COST = new Set\([^;]+\);/);
    assert.ok(allowlist, `${name}: cost source allowlist exists`);
    let costFunction = source.match(/\nfunction computeRowCost\([\s\S]*?\n\}/)?.[0];
    if (!costFunction) {
      assert.equal(name, "tokentracker-account-model-breakdown.ts");
      const costBlock = source.match(/    const unslothUnpriced = src === "unsloth"[\s\S]*?1_000_000;/);
      assert.ok(costBlock, "model breakdown per-row cost block exists");
      costFunction = `function computeRowCost(row) {
        const src = row.source || "unknown";
        const mdl = String(row.model || "unknown").trim() || "unknown";
        const ma = { totalCostUsd: 0 };
        ${costBlock[0]}
        return ma.totalCostUsd;
      }`;
    }
    const { code } = transformSync([
      allowlist[0], extractBlock(name), extractRowPricing(name), costFunction,
    ].join("\n"), { loader: "ts", target: "es2020" });
    const edgeCost = vm.runInNewContext(`${code}\ncomputeRowCost;`);
    const { computeRowCost: localCost } = require("../src/lib/pricing");
    for (const [model, expected] of [
      ["claude-sonnet-4-6", 0.0009675],
      ["glm-4.7-flash", 0],
      ["zzzz-fixture-unknown-123xyz", 0],
    ]) {
      for (const total_cost_usd of [999, 0, undefined]) {
        const row = {
          source: "command-code", model, input_tokens: 100, output_tokens: 20,
          cached_input_tokens: 600, cache_creation_input_tokens: 50, reasoning_output_tokens: 0,
          total_cost_usd,
        };
        assert.equal(edgeCost(row), expected, `${name}: ${model} ignores CLI display estimates`);
        assert.equal(localCost(row), expected, `local: ${model} matches edge pricing`);
        const omo = { ...row, source: "omo", reasoning_output_tokens: 10 };
        assert.equal(edgeCost(omo), localCost(omo), `${name}: OmO reasoning remains a subset`);
        const claude = { ...row, source: "claude", output_tokens: 10, reasoning_output_tokens: 10 };
        assert.equal(edgeCost(claude), localCost(claude), `${name}: Claude reasoning remains disjoint`);
      }
    }
  });
}

test("all cloud cost paths keep Cline :free models at zero", () => {
  for (const name of [CANONICAL, ...MIRRORS]) {
    const { code } = transformSync(extractBlock(name), { loader: "ts", target: "es2020" });
    const getModelPricing = vm.runInNewContext(`${code}\ngetModelPricing;`);
    for (const model of ["deepseek/deepseek-r1:free", "cline-free/deepseek-v4.1-flash", "cline-pass/glm-5.3"]) {
      assert.deepEqual(
        JSON.parse(JSON.stringify(getModelPricing(model, "cline"))),
        { input: 0, output: 0, cache_read: 0, cache_write: 0 },
        `${name}: ${model}`,
      );
    }
  }
});

test("all cloud cost paths retain DeepSeek V4 peak/off-peak pricing tiers", () => {
  for (const name of [CANONICAL, ...MIRRORS]) {
    const source = readEdge(name);
    assert.ok(source.includes('function getRowPricing('), `${name}: row pricing helper missing`);
    assert.ok(source.includes('pricing_tier === "off_peak"'), `${name}: off-peak tier missing`);
    assert.ok(source.includes('hour >= 1 && hour < 4'), `${name}: first peak window missing`);
    assert.ok(source.includes('hour >= 6 && hour < 10'), `${name}: second peak window missing`);
    assert.ok(
      source.includes("Date.UTC(2026, 7, 22, 16, 0, 0)"),
      `${name}: Beijing weekend off-peak rule missing`,
    );
    assert.ok(
      source.includes("timestamp + 8 * 60 * 60 * 1000).getUTCDay()"),
      `${name}: weekend must be read in Beijing time, not on the raw UTC instant`,
    );
  }
  // getRowPricing carries the tier logic and is copied by hand like the pricing
  // block above, so hold it to the same byte-identical rule. Substring checks
  // alone let one file's window drift while every assertion still passes.
  const canonicalRow = extractRowPricing(CANONICAL);
  for (const name of MIRRORS) {
    assert.strictEqual(
      extractRowPricing(name),
      canonicalRow,
      `${name} getRowPricing drifted from ${CANONICAL} — copy the canonical function over verbatim`,
    );
  }
  const breakdown = readEdge("tokentracker-account-model-breakdown.ts");
  assert.match(
    breakdown,
    /ma\.totalCostUsd \+= subscriptionBacked/,
    "model breakdown must price each pricing-tier row before collapsing models",
  );
});

test("December catalog aliases and rejected delivery variants agree on the CLI and all five edge functions", () => {
  const { getModelPricing, getModelPricingInfo } = require("../src/lib/pricing");
  const edges = [CANONICAL, ...MIRRORS].map(name => {
    const { code } = transformSync(extractBlock(name), { loader: "ts", target: "es2020" });
    return vm.runInNewContext(code + "\ngetModelPricing;");
  });
  const matrix = [
    ["bedrock/us.anthropic.claude-opus-5-6-v1:0", 4, 20, 0.2, 5],
    ["Claude Opus 5.6 (fast, thinking)", 8, 40, 0.4, 10],
    ["claude-5.5-opus-fast", 8, 40, 0.4, 10],
    ["vertex_ai/claude-sonnet-5-6@default", 2, 10, 0.1, 2.5],
    ["anthropic/claude-fable-5.1-high", 10, 50, 0.25, 12.5],
    ["openai/gpt-6-3-astra-law-high-fast", 8, 40, 0.4, 10],
    ["codex/gpt-6.2-sol-healthcare", 2, 10, 0.1, 2.5],
    ["gpt-6-2-cyber-xhigh", 40, 200, 2, 50],
    ["gpt-6-cyber", 20, 100, 2, 25],
    ["gpt-5.6-cyber", 12.5, 75, 1.25, 15.625],
    ["openrouter/moonshotai/kimi-k3.2-flash", 0.3, 1.2, 0.006, 0.3],
    ["K3-2-Flash-high", 0.3, 1.2, 0.006, 0.3],
    ["google/Gemini4Helium-control-xhigh", 1.5, 7.5, 0.075, 0],
    ["stepfun/step-5-preview", 1, 2.7, 0.1, 1],
    ["openrouter/xiaomi/mimo-v2.6-pro", 0.435, 0.87, 0.0036, 0],
    ["mimo-v2.6-pro-ultraspeed", 4.35, 8.7, 0.036, 0],
    ["mimo-v2.6-flash", 0.14, 0.28, 0.0028, 0],
  ];
  for (const [id, ...expected] of matrix) {
    for (const price of [getModelPricing, ...edges]) {
      const p = price(id, "cursor");
      assert.deepEqual([p.input, p.output, p.cache_read, p.cache_write], expected, id);
    }
  }
  for (const id of [
    "claude-sonnet-5.6-fast", "claude-opus-5-6-faster", "claude-fable-5-1-preview", "batch/claude-opus-5.6",
    "flex/gpt-6.2-cyber", "gpt-6.3-astra-law-20261222", "gpt-6-cyber-fast", "kimi-k3.2-flash-latest",
    "local/k3.2-flash", "google/Gemini4Helium-control-lite", "step-50", "other-mimo-v2.6-pro",
  ]) {
    assert.equal(getModelPricingInfo(id).status, "unpriced", id);
    for (const price of edges) assert.equal(price(id).input, 0, id);
  }
  for (const id of ["cline-pass/kimi-k3.2-flash", "gpt-5.6-cyber:free", "mimo-v2.6-flash-free"]) {
    assert.equal(getModelPricingInfo(id).status, "free", id);
    for (const price of edges) assert.equal(price(id).input, 0, id);
  }
});

test("positive price cache isolates callers, periods and sources and uses observed long-context subsets only", () => {
  const pricing = require("../src/lib/pricing");
  pricing.resetPricingForTests();
  const cost = (model, extra = {}) => pricing.computeRowCost({ source: "codex", model, input_tokens: 1e6, ...extra });
  assert.equal(cost("gpt-6.2-cyber"), 40);
  assert.equal(cost("gpt-6.2-cyber", { long_context_input_tokens: 300000 }), 52);
  assert.equal(cost("gpt-5.6-cyber", { long_context_input_tokens: 300000 }), 12.5);
  assert.equal(cost("gpt-6.3-astra-law", { long_context_input_tokens: 300000, priority_input_tokens: 1e6 }), 10.4);
  const fast = hour_start => cost("gpt-6.2-astra", { hour_start, ultrafast_input_tokens: 1e6 });
  assert.equal(fast("2027-03-01T08:00:00Z"), 48);
  assert.equal(fast("2027-03-01T07:59:59.999Z"), 24);
  assert.equal(fast("2027-03-01T08:00:00Z"), 48);
  const price = pricing.getModelPricing("gemini-3.8-flash", { at: "2026-12-01" });
  price.input = price.after_valid_until.input = 0;
  assert.equal(pricing.getModelPricing("gemini-3.8-flash", { at: "2027-01-01" }).input, 1.5);
  assert.equal(pricing.getModelPricing("gemini-3.8-flash", { at: "2026-12-01" }).input, 0.75);
  assert.equal(pricing.getModelPricing("gemini-3.8-flash", "ollama").input, 0);
  assert.ok(pricing.__getStateForTests().positiveCache.size);
  pricing.resetPricingForTests();
  assert.equal(pricing.__getStateForTests().positiveCache.size, 0);
});
