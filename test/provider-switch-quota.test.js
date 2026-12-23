"use strict";

// Tests for the provider quota layer (cc-switch coding_plan port, 793e67d):
// Command Code preset registration, credential resolution from provider rows,
// base-URL detection, the /alpha query pipeline with a stubbed fetch, and the
// /api/provider-switch/quota route.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { test, beforeEach, afterEach } = require("node:test");

const { PRESETS } = require("../src/lib/provider-switch/presets");
const quota = require("../src/lib/provider-switch/quota");
const providerSwitchApi = require("../src/lib/provider-switch/api");

let tmpHome;
let prevHome;
let prevUserProfile;

beforeEach(() => {
  tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "aitool-quota-home-"));
  prevHome = process.env.HOME;
  prevUserProfile = process.env.USERPROFILE;
  process.env.HOME = tmpHome;
  process.env.USERPROFILE = tmpHome;
});

afterEach(() => {
  if (prevHome === undefined) delete process.env.HOME;
  else process.env.HOME = prevHome;
  if (prevUserProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = prevUserProfile;
  quota.clearQuotaCache();
  try {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

// ---------------------------------------------------------------------------
// HTTP harness (same shape as provider-switch.test.js)
// ---------------------------------------------------------------------------

function makeReq({ method = "GET", url, headers = {}, body } = {}) {
  const base = Readable.from(body != null ? [Buffer.from(body)] : []);
  base.method = method;
  base.url = url;
  base.headers = { host: "localhost", ...headers };
  return base;
}

function makeRes() {
  const res = {
    statusCode: null,
    headers: null,
    body: null,
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers;
    },
    end(body) {
      this.body = body == null ? null : JSON.parse(body);
    },
  };
  return res;
}

async function call(url, options = {}) {
  const req = makeReq({ url, ...options });
  const res = makeRes();
  const handled = await providerSwitchApi.handleProviderSwitchApiRequest(req, res, new URL(`http://localhost${url}`), {
    isAuthorizedLocalMutation: () => true,
  });
  return { handled, status: res.statusCode, body: res.body };
}

// ---------------------------------------------------------------------------
// Fetch stub shaped like the /alpha control plane
// ---------------------------------------------------------------------------

const FIXTURE = {
  whoami: { org: { id: "org-1" } },
  credits: {
    // Pro grants 80 usage-value credits a month; 60 are left.
    credits: { monthlyCredits: 60, purchasedCredits: 5, freeCredits: 2, planId: "individual-pro-v1" },
    windowLimits: {
      limited: true,
      fiveHour: { used: 30, cap: 100, resetAt: 1767225600000 },
      weekly: { used: 400, cap: 1000, resetAt: 1767830400000 },
    },
  },
  subscriptions: { data: { planId: "individual-pro-v1", status: "active", currentPeriodStart: "2026-10-01T00:00:00Z", currentPeriodEnd: "2026-11-01T00:00:00Z" } },
  summary: { totalCost: 300 },
};

function stubFetch(responses, calls = []) {
  return async (url) => {
    calls.push(url);
    const path = new URL(url).pathname;
    if (path.endsWith("/whoami")) return json(200, responses.whoami);
    if (path.endsWith("/billing/credits")) return json(responses.creditsStatus ?? 200, responses.credits);
    if (path.endsWith("/billing/subscriptions")) return json(200, responses.subscriptions);
    if (path.endsWith("/usage/summary")) return json(200, responses.summary);
    return json(404, { error: "not found" });
  };
}

function json(status, body) {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}

const CLAUDE_ROW = {
  id: "p_cc",
  settingsConfig: {
    env: {
      ANTHROPIC_BASE_URL: "https://api.commandcode.ai/provider",
      ANTHROPIC_AUTH_TOKEN: "sk-relay-key",
    },
  },
};

const CODEX_ROW = {
  id: "p_ccx",
  settingsConfig: {
    auth: { OPENAI_API_KEY: "sk-relay-key" },
    config: {
      model_provider: "command_code",
      model_providers: { command_code: { base_url: "https://api.commandcode.ai/provider/v1" } },
    },
  },
};

test("Command Code presets are registered for claude and codex", () => {
  const claude = PRESETS.claude.find((preset) => preset.id === "claude_commandcode");
  assert.ok(claude, "claude_commandcode preset exists");
  assert.equal(claude.settingsConfig.env.ANTHROPIC_BASE_URL, "https://api.commandcode.ai/provider");
  assert.equal(claude.settingsConfig.env.ANTHROPIC_MODEL, "deepseek/deepseek-v4.1-flash");
  assert.deepEqual(claude.endpointCandidates, ["https://api.commandcode.ai/provider"]);
  assert.equal(claude.modelsUrl, "https://api.commandcode.ai/provider/v1/models");

  const codex = PRESETS.codex.find((preset) => preset.id === "codex_commandcode");
  assert.ok(codex, "codex_commandcode preset exists");
  // The provider block must live in the `custom` slot — the projection
  // pipeline (projectCodex/floor CODEX_PROVIDER_TABLE) owns only
  // [model_providers.custom] and injects the relay key there.
  assert.equal(codex.settingsConfig.config.model_provider, "custom");
  assert.equal(
    codex.settingsConfig.config.model_providers.custom.base_url,
    "https://api.commandcode.ai/provider/v1",
  );
  assert.equal(codex.settingsConfig.config.model_providers.custom.wire_api, "responses");
});

test("Claude quota queries accept either supported credential field", async () => {
  for (const env of [
    { ANTHROPIC_API_KEY: "sk-api-key" },
    { ANTHROPIC_AUTH_TOKEN: "", ANTHROPIC_API_KEY: "sk-api-key" },
    { ANTHROPIC_AUTH_TOKEN: "sk-auth-token", ANTHROPIC_API_KEY: "sk-api-key" },
  ]) {
    const calls = [];
    const fetchFixture = stubFetch(FIXTURE);
    const result = await quota.queryProviderQuota({
      app: "claude",
      provider: { id: "key-fields", settingsConfig: { env: { ANTHROPIC_BASE_URL: CLAUDE_ROW.settingsConfig.env.ANTHROPIC_BASE_URL, ...env } } },
      bypassCache: true,
      fetchImpl: async (url, options) => {
        calls.push(options.headers);
        return fetchFixture(url, options);
      },
    });
    assert.equal(result.ok, true);
    assert.ok(calls.length > 0);
    for (const headers of calls) {
      assert.equal(headers.Authorization, `Bearer ${env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY}`);
    }
  }
});

test("credentials resolve per app and base URLs detect the Command Code provider", () => {
  const claude = quota.resolveProviderCredential("claude", CLAUDE_ROW);
  assert.deepEqual(claude, { baseUrl: "https://api.commandcode.ai/provider", apiKey: "sk-relay-key" });
  const codex = quota.resolveProviderCredential("codex", CODEX_ROW);
  assert.deepEqual(codex, { baseUrl: "https://api.commandcode.ai/provider/v1", apiKey: "sk-relay-key" });
  // Codex relays may ride the key as experimental_bearer_token instead of auth.
  const bearerRow = {
    settingsConfig: {
      auth: null,
      config: {
        model_provider: "custom",
        model_providers: { custom: { base_url: "https://api.commandcode.ai/provider/v1", experimental_bearer_token: "sk-bearer" } },
      },
    },
  };
  assert.equal(quota.resolveProviderCredential("codex", bearerRow).apiKey, "sk-bearer");

  assert.equal(quota.detectQuotaProvider(claude.baseUrl, "claude").id, "command_code");
  assert.equal(quota.detectQuotaProvider(codex.baseUrl, "codex").id, "command_code");
  assert.equal(quota.detectQuotaProvider("https://api.deepseek.com/anthropic", "claude"), null);
  assert.equal(quota.detectQuotaProvider(claude.baseUrl, "gemini"), null, "app scope limits detection");
});

// Detection decides whether a row's own API key gets sent to the provider's
// control plane, so it must match the parsed hostname — not a substring of the
// URL. A relay whose PATH happens to contain the marker is a different host.
test("detectQuotaProvider matches the hostname, never a substring of the URL", () => {
  const detected = (url) => quota.detectQuotaProvider(url, "claude")?.id ?? null;

  assert.equal(detected("https://api.commandcode.ai/provider"), "command_code");
  assert.equal(detected("https://api.commandcode.ai/provider/v1"), "command_code");
  assert.equal(detected("https://api.commandcode.ai/provider/"), "command_code", "trailing slash");
  assert.equal(detected("https://API.CommandCode.AI/provider"), "command_code", "host is case-insensitive");
  assert.equal(detected("https://api.commandcode.ai/provider?beta=1"), "command_code", "query string");

  assert.equal(detected("https://relay.example/api.commandcode.ai/provider"), null, "marker in the path");
  assert.equal(detected("https://relay.example/?x=api.commandcode.ai/provider"), null, "marker in the query");
  assert.equal(detected("https://api.commandcode.ai.evil.example/provider"), null, "subdomain prefix spoof");
  assert.equal(detected("https://api.commandcode.ai/providerfoo"), null, "path prefix must be a whole segment");
  assert.equal(detected("https://api.commandcode.ai/"), null, "host alone is not the relay base");
  assert.equal(detected("not a url"), null, "unparseable base URL");
  assert.equal(detected(""), null, "empty base URL");
});

test("a relay whose path mimics the Command Code base URL never receives the row key", async () => {
  const contacted = [];
  const result = await quota.queryProviderQuota({
    app: "claude",
    provider: {
      id: "spoofed",
      settingsConfig: {
        env: {
          ANTHROPIC_BASE_URL: "https://relay.example/api.commandcode.ai/provider",
          ANTHROPIC_AUTH_TOKEN: "sk-row-secret",
        },
      },
    },
    fetchImpl: async (url) => {
      contacted.push(String(url));
      return { ok: true, status: 200, json: async () => ({}) };
    },
    bypassCache: true,
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /no quota provider/i);
  assert.deepEqual(contacted, [], "no request is made, so the key never leaves the machine");
});

test("queries whoami → credits/subscriptions → summary and parses rolling + monthly tiers", async () => {
  const calls = [];
  const result = await quota.queryProviderQuota({
    app: "claude",
    provider: CLAUDE_ROW,
    fetchImpl: stubFetch(FIXTURE, calls),
  });
  assert.equal(result.ok, true);
  assert.equal(result.provider, "command_code");
  assert.equal(result.credentialStatus, "valid");
  assert.equal(result.plan, "Pro");
  assert.deepEqual(result.tiers.map((tier) => [tier.id, tier.used_percent]), [
    ["five_hour", 30],
    ["weekly", 40],
    // Pro credits are usage-value units: 20 of the plan's 80 spent.
    ["monthly", 25],
  ]);
  assert.equal(result.tiers.at(-1).reset_at, "2026-11-01T00:00:00Z");
  // Bought/free dollars stay out of the monthly pool and out of the
  // units-plan credit sum (the card's "Credits" line is dollars only).
  assert.deepEqual(result.credits, { monthly: 0, purchased: 5, free: 2, spent: 300 });
  assert.ok(calls.some((url) => url.includes("/v1/whoami?limits=1")), "whoami carries limits=1 on /v1");
  assert.ok(calls.some((url) => url.includes("orgId=org-1")), "billing calls carry the org");
  assert.ok(calls.some((url) => url.includes("since=2026-10-01T00")), "summary is scoped to the period");
});

test("results cache for a minute and nocache re-queries", async () => {
  const calls = [];
  const fetchImpl = stubFetch(FIXTURE, calls);
  await quota.queryProviderQuota({ app: "claude", provider: CLAUDE_ROW, fetchImpl });
  const afterFirst = calls.length;
  await quota.queryProviderQuota({ app: "claude", provider: CLAUDE_ROW, fetchImpl });
  assert.equal(calls.length, afterFirst, "second query is served from cache");
  await quota.queryProviderQuota({ app: "claude", provider: CLAUDE_ROW, fetchImpl, bypassCache: true });
  assert.ok(calls.length > afterFirst, "bypassCache re-queries the control plane");
});

test("401 maps to an expired credential and missing keys short-circuit", async () => {
  const result = await quota.queryProviderQuota({
    app: "claude",
    provider: CLAUDE_ROW,
    fetchImpl: stubFetch({ creditsStatus: 401, whoami: FIXTURE.whoami, credits: null, subscriptions: FIXTURE.subscriptions, summary: FIXTURE.summary }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.credentialStatus, "expired");

  const keyless = await quota.queryProviderQuota({
    app: "claude",
    provider: { id: "p", settingsConfig: { env: { ANTHROPIC_BASE_URL: "https://api.commandcode.ai/provider" } } },
    fetchImpl: stubFetch(FIXTURE),
  });
  assert.equal(keyless.ok, false);
  assert.equal(keyless.error, "provider row has no API key");
});

test("GET /api/provider-switch/quota annotates the list and serves the query", async () => {
  const save = await call("/api/provider-switch/providers", {
    method: "POST",
    body: JSON.stringify({
      app: "claude",
      name: "CC Relay",
      category: "custom",
      settingsConfig: CLAUDE_ROW.settingsConfig,
      notes: "",
      websiteUrl: "https://commandcode.ai",
      icon: "square-terminal",
      iconColor: "blue",
    }),
  });
  assert.equal(save.status, 200, JSON.stringify(save.body));
  const id = save.body.provider.id;

  const list = await call("/api/provider-switch/providers?app=claude");
  const row = list.body.providers.find((provider) => provider.id === id);
  assert.equal(row.quotaProvider, "command_code", "list rows carry the detected quota provider");

  // Reorder must re-annotate: the page's handleDragEnd replaces its rows
  // with this response wholesale, so quotaProvider has to survive the drag.
  const reordered = await call("/api/provider-switch/providers/reorder", {
    method: "POST",
    body: JSON.stringify({ app: "claude", orderedIds: [id] }),
  });
  assert.equal(reordered.status, 200, JSON.stringify(reordered.body));
  const reorderedRow = reordered.body.providers.find((provider) => provider.id === id);
  assert.equal(reorderedRow.quotaProvider, "command_code", "reorder rows keep the quota provider annotation");

  // The route resolves fetchImpl lazily (global fetch); stub it so the test
  // is deterministic and never touches the real control plane. A 401 on
  // whoami maps to the expired-credential envelope.
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ status: 401, ok: false, json: async () => ({ error: "unauthorized" }) });
  const queried = await call(`/api/provider-switch/quota?app=claude&id=${id}`);
  globalThis.fetch = previousFetch;
  assert.equal(queried.status, 200);
  assert.equal(queried.body.ok, true);
  assert.equal(queried.body.quota.ok, false, "auth failure degrades to an error envelope");
  assert.equal(queried.body.quota.credentialStatus, "expired", "401 maps to the expired credential status");
  assert.ok(queried.body.quota.error);
});

test("codex_commandcode preset projects end-to-end through the custom slot pipeline", () => {
  // The Codex projection owns [model_providers.custom] exclusively; a preset
  // using an arbitrary slot name would switch to a dangling model_provider
  // pointer with no table and no credentials (code-review catch).
  const targets = require("../src/lib/provider-switch/targets");
  const codexPreset = PRESETS.codex.find((preset) => preset.id === "codex_commandcode");
  const providerRow = {
    category: "custom",
    settingsConfig: JSON.parse(JSON.stringify(codexPreset.settingsConfig)),
  };
  providerRow.settingsConfig.auth.OPENAI_API_KEY = "sk-relay-key";

  const out = targets.projectCodex({
    prev: null,
    target: providerRow,
    liveToml: 'notify = ["bash", "/hooks/notify.sh"]\n',
    liveAuth: {},
  });
  assert.match(out.configToml, /model_provider = "custom"/);
  assert.match(out.configToml, /\[model_providers\.custom\]/);
  assert.match(out.configToml, /base_url = "https:\/\/api\.commandcode\.ai\/provider\/v1"/);
  assert.match(out.configToml, /wire_api = "responses"/);
  assert.match(out.configToml, /experimental_bearer_token = "sk-relay-key"/, "the relay key lands in the custom route table");
  assert.match(out.configToml, /notify = \["bash", "\/hooks\/notify\.sh"\]/, "user content survives");
});

// ---------------------------------------------------------------------------
// Balance probing (cc-switch services/balance.rs): DeepSeek, StepFun,
// SiliconFlow, OpenRouter, Novita
// ---------------------------------------------------------------------------

function stubBalanceFetch(responses) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    const response = responses(url, options);
    return {
      status: response.status || 200,
      ok: (response.status || 200) >= 200 && (response.status || 200) < 300,
      text: async () => response.text ?? "",
      json: async () => response.json,
    };
  };
  return { fetchImpl, calls };
}

test("balance: vendor detection matches cc-switch balance.rs, path markers never leak the key", () => {
  assert.equal(quota.detectBalanceProvider("https://api.deepseek.com").id, "deepseek");
  assert.equal(quota.detectBalanceProvider("https://api.stepfun.com/v1").id, "stepfun");
  assert.equal(quota.detectBalanceProvider("https://api.siliconflow.cn/v1").id, "siliconflow");
  assert.equal(quota.detectBalanceProvider("https://api.siliconflow.com/v1").id, "siliconflow_en");
  assert.equal(quota.detectBalanceProvider("https://openrouter.ai/api/v1").id, "openrouter");
  assert.equal(quota.detectBalanceProvider("https://api.novita.ai/v3").id, "novita");
  assert.equal(quota.detectBalanceProvider("https://relay.example/api.deepseek.com/provider"), null, "marker in the path does not match");
  assert.equal(quota.detectBalanceProvider("https://api.deepseek.com.evil.example/v1"), null, "lookalike domains stay unmatched");
});

test("balance: each vendor shape parses per upstream semantics", () => {
  const deepseek = quota.parseBalanceBody(quota.BALANCE_PROVIDERS[0], {
    is_available: true,
    balance_infos: [{ currency: "CNY", total_balance: "110.50" }],
  });
  assert.deepEqual(deepseek, [{ label: "DeepSeek", remaining: 110.5, total: null, used: null, unit: "CNY", isValid: true, invalidMessage: null }]);
  // is_available:false means the balance is exhausted, not that the key failed
  // (401/403 is the auth failure path). The amount still renders, in red.
  for (const [raw, expected] of [["-24.96", -24.96], ["-0.00", 0]]) {
    const exhausted = quota.parseBalanceBody(quota.BALANCE_PROVIDERS[0], {
      is_available: false,
      balance_infos: [{ currency: "CNY", total_balance: raw }],
    });
    assert.equal(exhausted[0].remaining, expected);
    assert.equal(exhausted[0].isValid, true);
    assert.equal(exhausted[0].invalidMessage, null);
  }

  const openrouter = quota.parseBalanceBody(quota.BALANCE_PROVIDERS.find((e) => e.id === "openrouter"), {
    data: { total_credits: 50, total_usage: 42.5 },
  });
  assert.equal(openrouter[0].remaining, 7.5);
  assert.equal(openrouter[0].isValid, true);

  const exhausted = quota.parseBalanceBody(quota.BALANCE_PROVIDERS.find((e) => e.id === "openrouter"), {
    data: { total_credits: 10, total_usage: 10 },
  });
  assert.equal(exhausted[0].isValid, true);
  assert.equal(exhausted[0].invalidMessage, null);

  // Novita reports 0.0001 USD units.
  const novita = quota.parseBalanceBody(quota.BALANCE_PROVIDERS.find((e) => e.id === "novita"), { availableBalance: 123456 });
  assert.equal(novita[0].remaining, 12.3456);

  assert.equal(quota.parseBalanceBody(quota.BALANCE_PROVIDERS[0], {}), null, "unrecognized shapes fail deterministically");
});

test("a balance 429 preserves last good data and holds explicit and automatic reads until Retry-After", async () => {
  quota.clearQuotaCache();
  const provider = {
    id: "rate-limit-fixture",
    settingsConfig: { env: { ANTHROPIC_BASE_URL: "https://api.deepseek.com", ANTHROPIC_API_KEY: "fixture" } },
  };
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return calls === 2 ? new Response("", { status: 429, headers: { "Retry-After": "120" } })
      : Response.json({ balance_infos: [{ currency: "CNY", total_balance: "10" }] });
  };
  const at = (seconds, bypassCache = false) => quota.queryProviderBalance({ app: "claude", provider, fetchImpl, now: seconds * 1000, bypassCache });
  assert.equal((await at(100)).balances[0].remaining, 10);
  const stale = await at(170);
  assert.equal(stale.stale, true);
  assert.equal(stale.retryAt, new Date(290000).toISOString());
  assert.equal((await at(171, true)).balances[0].remaining, 10);
  assert.equal(calls, 2);
  assert.equal((await at(290)).stale, undefined);
  assert.equal(calls, 3);
});

test("model quota groups map one same-origin response and retain unknown fields", async () => {
  quota.clearQuotaCache();
  const provider = {
    id: "quota-groups-fixture",
    settingsConfig: { env: { ANTHROPIC_BASE_URL: "https://proxy.example/v1", ANTHROPIC_API_KEY: "fixture" } },
    meta: { balanceGroups: { path: "/account/usage", groups: [
      { label: "Account", usedPath: "total.used", limit: "total.limit" },
      { label: "Claude", usedPath: "claude.used", limit: 200, models: ["claude-opus"] },
    ] } },
  };
  let calls = 0;
  const fetchImpl = async (url, opts) => {
    calls++;
    assert.equal(url, "https://proxy.example/account/usage");
    assert.equal(opts.redirect, "manual");
    assert.equal(opts.headers.Authorization, "Bearer fixture");
    return Response.json({ total: { used: 10, limit: 100 }, claude: { internal: "not exposed" } });
  };
  const opts = { app: "claude", provider, fetchImpl };
  const result = await quota.queryProviderBalance(opts);
  assert.deepEqual(result.balanceGroups, [
    { label: "Account", models: [], used: 10, limit: 100, resetAt: null },
    { label: "Claude", models: ["claude-opus"], used: null, limit: 200, resetAt: null },
  ]);
  provider.meta.balanceGroups.path = "//unrelated.example/balance";
  assert.equal((await quota.queryProviderBalance(opts)).ok, false);
  assert.equal(calls, 1);
});

test("balance: query uses the row's key, caches, and maps 401 to expired", async () => {
  const provider = {
    id: "p_ds",
    category: "custom",
    settingsConfig: { env: { ANTHROPIC_BASE_URL: "https://api.deepseek.com", ANTHROPIC_AUTH_TOKEN: "sk-ds" } },
  };

  const fetch1 = stubBalanceFetch(() => ({ json: { is_available: true, balance_infos: [{ currency: "CNY", total_balance: 42 }] } }));
  const first = await quota.queryProviderBalance({ app: "claude", provider, fetchImpl: fetch1.fetchImpl });
  assert.equal(first.ok, true);
  assert.equal(first.kind, "balance");
  assert.equal(first.balances[0].remaining, 42);
  assert.equal(fetch1.calls[0].url, "https://api.deepseek.com/user/balance");
  assert.equal(fetch1.calls[0].options.headers.Authorization, "Bearer sk-ds");

  const fetch2 = stubBalanceFetch(() => { throw new Error("should not be called"); });
  const cached = await quota.queryProviderBalance({ app: "claude", provider, fetchImpl: fetch2.fetchImpl });
  assert.equal(cached.cached, true);

  const expired = { ...provider, id: "p_ds2" };
  const fetch3 = stubBalanceFetch(() => ({ status: 401 }));
  const denied = await quota.queryProviderBalance({ app: "claude", provider: expired, fetchImpl: fetch3.fetchImpl });
  assert.equal(denied.ok, false);
  assert.equal(denied.credentialStatus, "expired");

  // Gemini rows probe through their own credential slot.
  const geminiRow = {
    id: "p_g",
    category: "custom",
    settingsConfig: { env: { GOOGLE_GEMINI_BASE_URL: "https://api.siliconflow.cn/v1", GEMINI_API_KEY: "sk-sf" } },
  };
  const fetch4 = stubBalanceFetch(() => ({ json: { code: 200, data: { totalBalance: "88.8" } } }));
  const geminiBalance = await quota.queryProviderBalance({ app: "gemini", provider: geminiRow, fetchImpl: fetch4.fetchImpl });
  assert.equal(geminiBalance.ok, true);
  assert.equal(geminiBalance.balances[0].remaining, 88.8);
  assert.equal(geminiBalance.balances[0].unit, "CNY");
});

test("GET /quota falls back to balance when no plan provider matches", async () => {
  const prefix = "/api/provider-switch";
  const created = await call(`${prefix}/providers`, {
    method: "POST",
    body: JSON.stringify({
      app: "claude",
      name: "DeepSeek",
      category: "custom",
      settingsConfig: { env: { ANTHROPIC_BASE_URL: "https://api.deepseek.com", ANTHROPIC_AUTH_TOKEN: "sk-ds" } },
    }),
  });
  assert.equal(created.status, 200);

  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push(String(url));
    return {
      status: 200,
      ok: true,
      text: async () => "",
      json: async () => ({ is_available: true, balance_infos: [{ currency: "CNY", total_balance: 7.5 }] }),
    };
  };
  try {
    const res = await call(`${prefix}/quota?app=claude&id=${created.body.provider.id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.quota.ok, true);
    assert.equal(res.body.quota.kind, "balance");
    assert.equal(res.body.quota.balances[0].remaining, 7.5);
    assert.deepEqual(calls, ["https://api.deepseek.com/user/balance"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OpenRouter credit balances do not determine key validity", () => {
  const entry = quota.BALANCE_PROVIDERS.find(item => item.id === "openrouter");
  for (const [total, used] of [[0, 0], [100, 100], [100, 105], [100, 25.5]]) {
    const [balance] = quota.parseBalanceBody(entry, { data: { total_credits: total, total_usage: used } });
    assert.equal(balance.remaining, total - used);
    assert.equal(balance.isValid, true);
    assert.equal(balance.invalidMessage, null);
  }
  assert.equal(quota.parseBalanceBody(entry, { data: { total_credits: 1e308, total_usage: -1e308 } }), null);
  assert.equal(quota.parseBalanceBody(entry, { data: { limit_remaining: 100 } }), null);
});

test("OpenRouter only falls back for account-level 403 and distinguishes key caps from account balance", async () => {
  const provider = { id: "router", settingsConfig: { env: { ANTHROPIC_BASE_URL: "https://openrouter.ai/api/v1", ANTHROPIC_API_KEY: "fixture" } } };
  const run = async (data, first = 403, second = 200) => {
    quota.clearQuotaCache();
    const calls = [];
    const fetchImpl = async (url, options) => {
      assert.equal(options.redirect, "manual");
      assert.equal(options.headers.Authorization, "Bearer fixture");
      calls.push(url);
      return Response.json({ data }, { status: calls.length === 1 ? first : second });
    };
    const result = await quota.queryProviderBalance({ app: "claude", provider, fetchImpl });
    assert.deepEqual(calls, (first === 403 ? ["credits", "key"] : ["credits"]).map(route => "https://openrouter.ai/api/v1/" + route));
    return result;
  };
  const cap = (await run({ limit: "15", limit_remaining: "4", usage: 37 })).balances[0];
  assert.deepEqual([cap.remainingKind, cap.total, cap.used, cap.remaining, cap.isValid], ["keyLimit", 15, 11, 4, true]);
  const uncapped = (await run({ usage: "20", limit: null, limit_remaining: null })).balances[0];
  assert.deepEqual([uncapped.remainingKind, uncapped.used, uncapped.remaining], ["keyUsage", 20, null]);
  assert.equal((await run({ usage: 20, limit: 1, limit_remaining: 0 })).balances[0].isValid, true);
  for (const bad of [{ limit: 1, usage: 4 }, { limit: "bad", limit_remaining: 5, usage: 2 }, {}]) assert.equal((await run(bad)).ok, false);
  assert.equal((await run({}, 401)).credentialStatus, "expired");
  assert.equal((await run({}, 403, 401)).credentialStatus, "expired");
  assert.equal((await run({}, 500)).ok, false);
  assert.equal((await run({ total_credits: 20, total_usage: 5 }, 200)).balances[0].remaining, 15);
});
