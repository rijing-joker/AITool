"use strict";

// Regression tests for the 2026-12-19 Command Code quota fixes:
// 1. Magpie f47e9e2913f7 — usage-value credits (Go, GOAT, Pro) stay out of
//    the dollar pool; dollar plans (Max, Ultra, Teams Pro) keep the CLI's
//    dollar pool; unknown/pay-as-you-go plans omit the monthly tier.
// 2. Magpie 8c542fffbc6a — control-plane routes moved from /alpha to /v1:
//    try /v1 first, fall back to /alpha only on HTTP 404, never on 401/403
//    or other failures.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, beforeEach, afterEach } = require("node:test");

const quota = require("../src/lib/provider-switch/quota");
const {
  fetchCommandcodeLimits,
  commandcodePlanInfo,
} = require("../src/lib/commandcode-limits");

let tmpHomes = [];

function makeAuthHome({ apiKey = "sk-super-secret-commandcode-key" } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aitool-cc-quota-fix-"));
  tmpHomes.push(tmp);
  const home = path.join(tmp, "home");
  const authDir = path.join(home, ".commandcode");
  fs.mkdirSync(authDir, { recursive: true });
  fs.writeFileSync(
    path.join(authDir, "auth.json"),
    JSON.stringify({ apiKey, userName: "dev" }),
  );
  return { home, apiKey };
}

beforeEach(() => {
  quota.clearQuotaCache();
});

afterEach(() => {
  for (const dir of tmpHomes) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
  tmpHomes = [];
});

function json(status, body) {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}

const WINDOW_LIMITS = {
  limited: true,
  fiveHour: { used: 30, cap: 100, resetAt: 1767225600000 },
  weekly: { used: 400, cap: 1000, resetAt: 1767830400000 },
};

const FIVE_HOUR_PERCENT = 30;
const WEEKLY_PERCENT = 40;

function creditsBody(credits, overrides = {}) {
  return { credits, windowLimits: WINDOW_LIMITS, ...overrides };
}

function subscriptionBody(planId, extra = {}) {
  return {
    data: {
      ...(planId === undefined ? {} : { planId }),
      status: "active",
      currentPeriodStart: "2026-10-01T00:00:00Z",
      currentPeriodEnd: "2026-11-01T00:00:00Z",
      ...extra,
    },
  };
}

const QUOTA_ROW = {
  id: "p_cc_fix",
  settingsConfig: {
    env: {
      ANTHROPIC_BASE_URL: "https://api.commandcode.ai/provider",
      ANTHROPIC_AUTH_TOKEN: "sk-super-secret-commandcode-key",
    },
  },
};

async function runQuota(fetchImpl, id = QUOTA_ROW.id) {
  return quota.queryProviderQuota({
    app: "claude",
    provider: { ...QUOTA_ROW, id },
    fetchImpl,
    bypassCache: true,
  });
}

// Fake control plane. `prefixes` lists the route prefixes the server
// actually serves; anything else answers 404. `statusFor(route, prefix)`
// can override a route's response with a status code.
function controlPlaneServer({
  prefixes = ["/v1"],
  credits = creditsBody({ monthlyCredits: 60, purchasedCredits: 5, freeCredits: 2 }),
  subscriptions = subscriptionBody("individual-pro-v1"),
  whoami = { data: { org: { id: "org-1" } } },
  summary = { totalCost: 12 },
  statusFor = () => null,
} = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url));
    calls.push(parsed);
    const prefix = prefixes.find((candidate) =>
      parsed.pathname === candidate || parsed.pathname.startsWith(`${candidate}/`));
    if (!prefix) return json(404, { error: "not found" });
    const route = parsed.pathname.slice(prefix.length) || "/";
    const forced = statusFor(route, prefix);
    if (forced) return json(forced, { error: "forced" });
    if (route === "/whoami") return json(200, whoami);
    if (route === "/billing/credits") return json(200, credits);
    if (route === "/billing/subscriptions") return json(200, subscriptions);
    if (route === "/usage/summary") return json(200, summary);
    return json(404, { error: "not found" });
  };
  return { fetchImpl, calls };
}

function tiersById(result) {
  return Object.fromEntries(result.tiers.map((tier) => [tier.id, tier]));
}

// ---------------------------------------------------------------------------
// Item 1 — pools and plan units (Magpie f47e9e2913f7)
// ---------------------------------------------------------------------------

test("Command Code plan metadata matches the CLI/Magpie cmdPlans table", () => {
  assert.deepEqual(commandcodePlanInfo("individual-go-monthly"), { label: "Go", monthly: 10, units: true });
  assert.deepEqual(commandcodePlanInfo("individual-goat-monthly"), { label: "GOAT", monthly: 70, units: true });
  assert.deepEqual(commandcodePlanInfo("individual-pro-v1"), { label: "Pro", monthly: 80, units: true });
  assert.deepEqual(commandcodePlanInfo("individual_pro"), { label: "Pro", monthly: 30, units: true });
  assert.deepEqual(commandcodePlanInfo("individual-max-monthly"), { label: "Max", monthly: 150, units: false });
  assert.deepEqual(commandcodePlanInfo("individual-ultra-monthly"), { label: "Ultra", monthly: 300, units: false });
  assert.deepEqual(commandcodePlanInfo("teams-pro"), { label: "Teams Pro", monthly: 40, units: false });
  assert.deepEqual(commandcodePlanInfo("individual-provider"), { label: "Provider", monthly: 0, units: false });
  assert.deepEqual(commandcodePlanInfo("individual-future"), { label: null, monthly: 0, units: false });
});

test("Go, GOAT and Pro derive the monthly tier from usage-value credits alone", async () => {
  const cases = [
    ["individual-go-monthly", "Go", 10, 3.2],
    ["individual-goat-monthly", "GOAT", 70, 41.2],
    ["individual-pro-v1", "Pro", 80, 60],
    ["individual-pro-monthly", "Pro", 30, 30],
  ];
  for (const [planId, label, allowance, monthlyLeft] of cases) {
    // billing/credits usually leaves planId out; the subscription carries it.
    const server = controlPlaneServer({
      credits: creditsBody({
        monthlyCredits: monthlyLeft,
        purchasedCredits: 5,
        freeCredits: 2,
      }),
      subscriptions: subscriptionBody(planId),
      summary: { totalCost: 99 },
    });
    const result = await runQuota(server.fetchImpl, `p_${planId}`);
    assert.equal(result.ok, true, `${planId}: ${result.error}`);
    assert.equal(result.plan, label, planId);
    const tiers = tiersById(result);
    // 5h / weekly are unchanged.
    assert.equal(tiers.five_hour.used_percent, FIVE_HOUR_PERCENT, planId);
    assert.equal(tiers.weekly.used_percent, WEEKLY_PERCENT, planId);
    // Monthly is (allowance - left) / allowance; bought/free dollars and
    // the dollar summary never enter the credit pool.
    assert.equal(tiers.monthly.used_percent, (allowance - monthlyLeft) / allowance * 100, planId);
    assert.equal(tiers.monthly.reset_at, "2026-11-01T00:00:00Z", planId);
    assert.deepEqual(
      result.credits,
      { monthly: 0, purchased: 5, free: 2, spent: 99 },
      `${planId}: units credits must not be summed with dollars`,
    );
  }
});

test("more monthly credits than the plan allowance never produce negative usage", async () => {
  const server = controlPlaneServer({
    credits: creditsBody({ monthlyCredits: 90, purchasedCredits: 5, freeCredits: 0 }),
    subscriptions: subscriptionBody("individual-goat-monthly"),
  });
  const result = await runQuota(server.fetchImpl, "p_goat_extra");
  assert.equal(result.ok, true);
  assert.equal(tiersById(result).monthly.used_percent, 0);
});

test("Max, Ultra and Teams Pro keep the CLI dollar pool", async () => {
  const cases = [
    // planId, label, allowance, monthlyLeft, purchased, free, expectedUsed
    ["individual-max-monthly", "Max", 150, 100, 20, 10, 50 / 180 * 100],
    ["individual-ultra-monthly", "Ultra", 300, 400, 5, 0, 0],
    ["teams-pro", "Teams Pro", 40, 20, 0, 0, 50],
  ];
  for (const [planId, label, allowance, monthlyLeft, purchased, free, expectedUsed] of cases) {
    const server = controlPlaneServer({
      credits: creditsBody({ monthlyCredits: monthlyLeft, purchasedCredits: purchased, freeCredits: free }),
      subscriptions: subscriptionBody(planId),
      summary: { totalCost: 9999 },
    });
    const result = await runQuota(server.fetchImpl, `p_${planId}`);
    assert.equal(result.ok, true, `${planId}: ${result.error}`);
    assert.equal(result.plan, label, planId);
    const tiers = tiersById(result);
    assert.equal(tiers.five_hour.used_percent, FIVE_HOUR_PERCENT, planId);
    assert.equal(tiers.weekly.used_percent, WEEKLY_PERCENT, planId);
    const pool = Math.max(allowance, monthlyLeft) + purchased + free;
    assert.ok(Math.abs(tiers.monthly.used_percent - expectedUsed) < 1e-9, planId);
    assert.ok(Math.abs(tiers.monthly.used_percent - (pool - (monthlyLeft + purchased + free)) / pool * 100) < 1e-9);
    // Dollar plans may add their month to the bought/free dollars.
    assert.deepEqual(
      result.credits,
      { monthly: monthlyLeft, purchased, free, spent: 9999 },
      planId,
    );
  }
});

test("Provider, unknown and plan-less keys omit the monthly tier and never mix units", async () => {
  const cases = [
    ["individual-provider", "Provider"],
    ["individual-future-monthly", null],
    [undefined, null],
  ];
  for (const [planId, label] of cases) {
    const server = controlPlaneServer({
      credits: creditsBody({ monthlyCredits: 41.2, purchasedCredits: 5, freeCredits: 2 }),
      subscriptions: subscriptionBody(planId),
    });
    const result = await runQuota(server.fetchImpl, `p_unknown_${planId ?? "none"}`);
    assert.equal(result.ok, true, String(planId));
    assert.equal(result.plan, label, String(planId));
    assert.deepEqual(result.tiers.map((tier) => tier.id), ["five_hour", "weekly"], String(planId));
    assert.equal(tiersById(result).five_hour.used_percent, FIVE_HOUR_PERCENT);
    assert.equal(tiersById(result).weekly.used_percent, WEEKLY_PERCENT);
    assert.deepEqual(
      result.credits,
      { monthly: 0, purchased: 5, free: 2, spent: 12 },
      `${planId}: only known dollar plans add the month`,
    );
  }
});

test("a planId embedded in billing/credits wins over the subscription", async () => {
  const server = controlPlaneServer({
    credits: creditsBody({
      monthlyCredits: 41.2,
      purchasedCredits: 5,
      freeCredits: 0,
      planId: "individual-goat-monthly",
    }),
    subscriptions: subscriptionBody("individual-go"),
  });
  const result = await runQuota(server.fetchImpl, "p_embedded_plan");
  assert.equal(result.ok, true);
  assert.equal(result.plan, "GOAT");
  assert.equal(tiersById(result).monthly.used_percent, (70 - 41.2) / 70 * 100);
});

test("missing optional fields degrade the card without throwing", async () => {
  // credits block without any balance fields, subscription without a planId.
  const server = controlPlaneServer({
    credits: creditsBody({}),
    subscriptions: {},
  });
  const result = await runQuota(server.fetchImpl, "p_sparse_fields");
  assert.equal(result.ok, true, result.error);
  assert.equal(result.plan, null);
  assert.deepEqual(result.tiers.map((tier) => tier.id), ["five_hour", "weekly"]);
  assert.deepEqual(result.credits, { monthly: 0, purchased: 0, free: 0, spent: 12 });

  // A Go plan with a missing monthlyCredits value still uses the allowance.
  const zero = controlPlaneServer({
    credits: creditsBody({ purchasedCredits: 5 }),
    subscriptions: subscriptionBody("individual-go-monthly"),
  });
  const zeroResult = await runQuota(zero.fetchImpl, "p_go_missing_monthly");
  assert.equal(zeroResult.ok, true, zeroResult.error);
  assert.equal(tiersById(zeroResult).monthly.used_percent, 100, "a missing month on Go is all used");
  assert.deepEqual(zeroResult.credits, { monthly: 0, purchased: 5, free: 0, spent: 12 });

  // A known plan whose credits reply carries none of the three pools gets
  // no monthly tier (no invented 100%): the windows alone still render.
  const emptyPools = controlPlaneServer({
    credits: creditsBody({}),
    subscriptions: subscriptionBody("individual-go-monthly"),
  });
  const emptyResult = await runQuota(emptyPools.fetchImpl, "p_go_empty_pools");
  assert.equal(emptyResult.ok, true, emptyResult.error);
  assert.deepEqual(emptyResult.tiers.map((tier) => tier.id), ["five_hour", "weekly"]);
  assert.deepEqual(emptyResult.credits, { monthly: 0, purchased: 0, free: 0, spent: 12 });
});

test("a failing usage summary no longer drops the monthly tier or credits", async () => {
  const server = controlPlaneServer({
    credits: creditsBody({ monthlyCredits: 60, purchasedCredits: 5, freeCredits: 2 }),
    subscriptions: subscriptionBody("individual-pro-v1"),
    statusFor: (route) => (route === "/usage/summary" ? 500 : null),
  });
  const result = await runQuota(server.fetchImpl, "p_summary_down");
  assert.equal(result.ok, true, result.error);
  const tiers = tiersById(result);
  assert.equal(tiers.monthly.used_percent, 25);
  assert.deepEqual(result.credits, { monthly: 0, purchased: 5, free: 2, spent: 0 });

  // A summary body without totalCost degrades the spent field only.
  const noField = controlPlaneServer({
    credits: creditsBody({ monthlyCredits: 60, purchasedCredits: 5, freeCredits: 2 }),
    subscriptions: subscriptionBody("individual-pro-v1"),
    summary: {},
  });
  const second = await runQuota(noField.fetchImpl, "p_summary_sparse");
  assert.equal(second.ok, true, second.error);
  assert.equal(second.credits.spent, 0);
  assert.equal(tiersById(second).monthly.used_percent, 25);
});

// ---------------------------------------------------------------------------
// Item 2 — /v1 route with /alpha 404 fallback (Magpie 8c542fffbc6a)
// ---------------------------------------------------------------------------

test("/v1 is the primary control-plane route for both modules", async () => {
  const { home } = makeAuthHome();
  const limitsServer = controlPlaneServer({ prefixes: ["/v1"] });
  const limits = await fetchCommandcodeLimits({ home, env: {}, fetchImpl: limitsServer.fetchImpl });
  assert.equal(limits.configured, true);
  assert.equal(limits.plan_label, "Pro");
  assert.ok(limitsServer.calls.length > 0);
  for (const url of limitsServer.calls) {
    assert.match(url.pathname, /^\/v1\//);
  }
  assert.ok(limitsServer.calls.some((url) => url.pathname === "/v1/whoami" && url.search === "?limits=1"));
  assert.ok(limitsServer.calls.some((url) => url.pathname === "/v1/billing/credits" && url.search === "?orgId=org-1"));

  const quotaServer = controlPlaneServer({ prefixes: ["/v1"] });
  const result = await runQuota(quotaServer.fetchImpl, "p_v1_only");
  assert.equal(result.ok, true, result.error);
  assert.ok(quotaServer.calls.length > 0);
  for (const url of quotaServer.calls) {
    assert.match(url.pathname, /^\/v1\//);
  }
  assert.ok(quotaServer.calls.some((url) => url.pathname === "/v1/billing/subscriptions" && url.search === "?orgId=org-1"));
  assert.ok(quotaServer.calls.some((url) => url.pathname === "/v1/usage/summary" && url.search.includes("since=2026-10-01T00")));
});

test("an /alpha-only server still works through the 404 fallback in both modules", async () => {
  const { home } = makeAuthHome();
  const limitsServer = controlPlaneServer({ prefixes: ["/alpha"] });
  const limits = await fetchCommandcodeLimits({ home, env: {}, fetchImpl: limitsServer.fetchImpl });
  assert.equal(limits.configured, true);
  assert.equal(limits.primary_window.used_percent, FIVE_HOUR_PERCENT);
  const limitsPaths = limitsServer.calls.map((url) => url.pathname);
  assert.ok(limitsPaths.includes("/v1/whoami"));
  assert.ok(limitsPaths.includes("/alpha/whoami"));
  assert.ok(limitsPaths.includes("/alpha/billing/credits"));
  assert.ok(limitsPaths.includes("/alpha/billing/subscriptions"));
  assert.equal(limitsServer.calls[0].pathname, "/v1/whoami", "always probes /v1 before /alpha");
  // Every /v1 probe precedes its /alpha counterpart.
  for (const route of ["/whoami", "/billing/credits", "/billing/subscriptions"]) {
    assert.ok(
      limitsPaths.indexOf(`/v1${route}`) < limitsPaths.indexOf(`/alpha${route}`),
      route,
    );
  }

  const quotaServer = controlPlaneServer({ prefixes: ["/alpha"] });
  const result = await runQuota(quotaServer.fetchImpl, "p_alpha_only");
  assert.equal(result.ok, true, result.error);
  assert.equal(tiersById(result).five_hour.used_percent, FIVE_HOUR_PERCENT);
  const quotaPaths = quotaServer.calls.map((url) => url.pathname);
  for (const route of ["/whoami", "/billing/credits", "/billing/subscriptions", "/usage/summary"]) {
    assert.ok(quotaPaths.indexOf(`/v1${route}`) < quotaPaths.indexOf(`/alpha${route}`), route);
  }
});

test("401 and 403 never fall back to /alpha and keep AUTH_EXPIRED semantics", async () => {
  for (const status of [401, 403]) {
    const { home } = makeAuthHome();
    const limitsServer = controlPlaneServer({
      prefixes: ["/v1", "/alpha"],
      statusFor: (route, prefix) => (prefix === "/v1" && route === "/whoami" ? status : null),
    });
    await assert.rejects(
      fetchCommandcodeLimits({ home, env: {}, fetchImpl: limitsServer.fetchImpl }),
      (error) => error?.code === "AUTH_EXPIRED" && /cmd login/.test(error.message),
    );
    assert.deepEqual(
      limitsServer.calls.map((url) => url.pathname),
      ["/v1/whoami"],
      `${status}: no /alpha retry`,
    );

    const quotaServer = controlPlaneServer({
      prefixes: ["/v1", "/alpha"],
      statusFor: (route, prefix) => (prefix === "/v1" && route === "/whoami" ? status : null),
    });
    const result = await runQuota(quotaServer.fetchImpl, `p_auth_${status}`);
    assert.equal(result.ok, false);
    assert.equal(result.credentialStatus, "expired");
    assert.deepEqual(quotaServer.calls.map((url) => url.pathname), ["/v1/whoami"]);
  }
});

test("404 on /v1 falls back once and an /alpha 401 stays AUTH_EXPIRED", async () => {
  const { home } = makeAuthHome();
  const limitsServer = controlPlaneServer({
    prefixes: ["/alpha"],
    statusFor: (route) => (route === "/whoami" ? 401 : null),
  });
  await assert.rejects(
    fetchCommandcodeLimits({ home, env: {}, fetchImpl: limitsServer.fetchImpl }),
    (error) => error?.code === "AUTH_EXPIRED",
  );
  assert.deepEqual(limitsServer.calls.map((url) => url.pathname), ["/v1/whoami", "/alpha/whoami"]);

  const quotaServer = controlPlaneServer({
    prefixes: ["/alpha"],
    statusFor: (route) => (route === "/whoami" ? 401 : null),
  });
  const result = await runQuota(quotaServer.fetchImpl, "p_alpha_401");
  assert.equal(result.ok, false);
  assert.equal(result.credentialStatus, "expired");
  assert.deepEqual(quotaServer.calls.map((url) => url.pathname), ["/v1/whoami", "/alpha/whoami"]);
});

test("other failures never fall back to /alpha", async () => {
  const { home } = makeAuthHome();
  // 500 on /v1/whoami: /alpha would succeed, but must never be asked.
  const limitsServer = controlPlaneServer({
    prefixes: ["/v1", "/alpha"],
    statusFor: (route, prefix) => (prefix === "/v1" && route === "/whoami" ? 500 : null),
  });
  await assert.rejects(
    fetchCommandcodeLimits({ home, env: {}, fetchImpl: limitsServer.fetchImpl }),
    /HTTP 500/,
  );
  assert.deepEqual(limitsServer.calls.map((url) => url.pathname), ["/v1/whoami"]);

  const quotaServer = controlPlaneServer({
    prefixes: ["/v1", "/alpha"],
    statusFor: (route, prefix) => (prefix === "/v1" && route === "/whoami" ? 500 : null),
  });
  const failed = await runQuota(quotaServer.fetchImpl, "p_v1_500");
  assert.equal(failed.ok, false);
  assert.match(failed.error, /HTTP 500/);
  assert.deepEqual(quotaServer.calls.map((url) => url.pathname), ["/v1/whoami"]);

  // A transport failure on /v1 is surfaced as-is, without an /alpha retry.
  const transportCalls = [];
  const transportFetch = async (url) => {
    transportCalls.push(new URL(String(url)).pathname);
    throw new Error("ECONNRESET");
  };
  await assert.rejects(
    fetchCommandcodeLimits({ home, env: {}, fetchImpl: transportFetch }),
    /CommandCode account lookup request failed: ECONNRESET/,
  );
  assert.deepEqual(transportCalls, ["/v1/whoami"]);
  transportCalls.length = 0;
  const transportQuota = await runQuota(transportFetch, "p_transport");
  assert.equal(transportQuota.ok, false);
  assert.match(transportQuota.error, /ECONNRESET/);
  assert.deepEqual(transportCalls, ["/v1/whoami"]);

  // A later route returning 500 also stops there (no /alpha retry).
  const laterServer = controlPlaneServer({
    prefixes: ["/v1", "/alpha"],
    statusFor: (route, prefix) => (prefix === "/v1" && route === "/billing/credits" ? 502 : null),
  });
  const later = await runQuota(laterServer.fetchImpl, "p_credits_502");
  assert.equal(later.ok, false);
  assert.match(later.error, /HTTP 502/);
  assert.ok(
    !laterServer.calls.some((url) => url.pathname.startsWith("/alpha/")),
    "whoami succeeded on /v1, so billing must not drop to /alpha on 502",
  );
});

test("404 on both prefixes reports a readable error without leaking the key", async () => {
  const { home, apiKey } = makeAuthHome();
  const missing = async () => json(404, { error: "not found" });
  await assert.rejects(
    fetchCommandcodeLimits({ home, env: {}, fetchImpl: missing }),
    (error) => /HTTP 404/.test(error.message) && !error.message.includes(apiKey),
  );
  const result = await runQuota(missing, "p_both_404");
  assert.equal(result.ok, false);
  assert.match(result.error, /HTTP 404/);
  assert.ok(!result.error.includes(apiKey), "the bearer key is never echoed in errors");
});
