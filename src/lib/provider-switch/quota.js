// Provider quota queries — the Node port of cc-switch's coding_plan service
// (793e67d): detect a plan provider from the relay base URL stored on a
// provider row, then query its balance, rolling windows and subscription
// period with THAT row's API key.
//
// Only Command Code is covered, matching cc-switch's injection scope: the
// control-plane routes (/v1, with an /alpha fallback for older servers) are
// undocumented but stable (they back the official CLI's /usage overlay) and
// the shape parsers are shared with src/lib/commandcode-limits.js, which
// reads the same API with the CLI's own login. The control plane always
// lives on the root domain — never reuse the provider's /provider data-plane
// base for control-plane calls.

const {
  COMMANDCODE_API_BASE_URL,
  commandcodePlanInfo,
  normalizeCommandcodeWindowLimits,
  resolveCommandcodeOrigin,
  fetchCommandcodeRoute,
} = require("../commandcode-limits");

const QUOTA_TIMEOUT_MS = 15_000;
const CACHE_TTL_MS = 60_000;

// Base-URL matchers per provider. Command Code: Claude uses /provider, Codex
// /provider/v1 — the shared path prefix is what matters (cc-switch's
// codingPlanProviders.ts pattern).
//
// Matching is on the parsed hostname, never a substring of the whole URL: a
// detected row gets its own API key sent to the provider's control plane, so
// `https://relay.example/api.commandcode.ai/provider` (marker in the PATH)
// must not be mistaken for Command Code and leak the key to a host the user
// never pointed that row at.
const QUOTA_PROVIDERS = [
  { id: "ollama_cloud", label: "Ollama Cloud", apps: ["claude", "codex", "gemini", "kimi"], hostname: "ollama.com", pathPrefix: "/" },
  { id: "zhipu", label: "Zhipu GLM", apps: ["claude", "codex", "gemini"], hostname: "open.bigmodel.cn", pathPrefix: "/" },
  { id: "zhipu_dev", label: "Zhipu GLM", apps: ["claude", "codex", "gemini"], hostname: "dev.bigmodel.cn", pathPrefix: "/" },
  { id: "zhipu_en", label: "Z.ai", apps: ["claude", "codex", "gemini"], hostname: "api.z.ai", pathPrefix: "/" },
  { id: "volcengine", label: "Volcengine", apps: ["claude", "codex", "gemini"], hostname: "volces.com", pathPrefix: "/" },
  {
    id: "command_code",
    label: "Command Code",
    apps: ["claude", "codex"],
    apiBase: COMMANDCODE_API_BASE_URL,
    hostname: "api.commandcode.ai",
    pathPrefix: "/provider",
  },
  { id: "kimi_coding", label: "Kimi Coding Plan", apps: ["claude", "codex", "kimi"], hostname: "api.kimi.com", pathPrefix: "/coding" },
  { id: "kimi_coding_global", label: "Kimi Coding Plan", apps: ["claude", "codex", "kimi"], hostname: "api.kimi.ai", pathPrefix: "/coding" },
];

// Exact host, or a subdomain of it — `api.commandcode.ai.evil.example` shares
// the prefix but is a different registrable domain, so the dot matters.
function hostMatches(hostname, expected) {
  return hostname === expected || hostname.endsWith(`.${expected}`);
}

function pathMatches(pathname, prefix) {
  return prefix === "/" || pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function detectQuotaProvider(baseUrl, app) {
  const raw = String(baseUrl || "").trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const hostname = url.hostname.toLowerCase();
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const provider = QUOTA_PROVIDERS.find((entry) =>
    (entry.id === "ollama_cloud" ? require("../ollama-cloud-quota").matches(raw) : hostMatches(hostname, entry.hostname)) && pathMatches(pathname, entry.pathPrefix));
  if (!provider) return null;
  if (app && !provider.apps.includes(app)) return null;
  return provider;
}

// Pull (base URL, API key) out of a stored provider row. Key location differs
// per app: claude keeps the token in env, codex in auth.json's slot or as the
// provider block's experimental_bearer_token (resolveCodexAuth semantics).
function resolveProviderCredential(app, provider) {
  const settings = provider?.settingsConfig;
  if (!settings || typeof settings !== "object") return null;
  if (app === "claude") {
    const env = settings.env ?? {};
    return {
      baseUrl: String(env.ANTHROPIC_BASE_URL ?? "").trim(),
      apiKey: String(env.ANTHROPIC_AUTH_TOKEN ?? "").trim()
        || String(env.ANTHROPIC_API_KEY ?? "").trim(),
    };
  }
  if (app === "codex") {
    const config = settings.config ?? {};
    const slot = String(config.model_provider ?? "custom").trim();
    const block = config.model_providers?.[slot] ?? {};
    return {
      baseUrl: String(block.base_url ?? "").trim(),
      // Same resolution order and empty-string semantics as codexRowKey in
      // targets.js: auth key → route-table bearer → top-level config bearer.
      apiKey: String(
        settings.auth?.OPENAI_API_KEY ||
        block.experimental_bearer_token ||
        config.experimental_bearer_token ||
        "",
      ).trim(),
    };
  }
  if (app === "gemini") {
    const env = settings.env ?? {};
    return {
      baseUrl: String(env.GOOGLE_GEMINI_BASE_URL ?? "").trim(),
      apiKey: String(env.GEMINI_API_KEY ?? "").trim(),
    };
  }
  if (app === "kimi") {
    const provider = settings.provider ?? {};
    return {
      baseUrl: String(provider.base_url ?? "").trim(),
      apiKey: String(provider.api_key ?? "").trim(),
    };
  }
  return null;
}

function quotaTimeoutFetch(fetchImpl = fetch) {
  return (url, options) => fetchImpl(url, {
    ...options,
    signal: AbortSignal.timeout(QUOTA_TIMEOUT_MS),
  });
}

// ---------------------------------------------------------------------------
// Balance probing (cc-switch services/balance.rs): DeepSeek, StepFun,
// SiliconFlow (cn + en), OpenRouter and Novita AI expose a small account
// balance endpoint keyed by the same API key the relay uses. Detection is on
// the hostname (upstream substring-matches the whole URL; hostname matching
// keeps the module's marker-in-path rule so a row pointing at
// https://relay.example/api.deepseek.com/... never leaks its key).
// ---------------------------------------------------------------------------

const BALANCE_PROVIDERS = [
  {
    id: "deepseek",
    label: "DeepSeek",
    hostname: "api.deepseek.com",
    url: "https://api.deepseek.com/user/balance",
    unit: "CNY",
  },
  {
    id: "stepfun",
    label: "StepFun",
    hostname: "api.stepfun.ai",
    altHostnames: ["api.stepfun.com"],
    url: "https://api.stepfun.com/v1/accounts",
    unit: "CNY",
  },
  {
    id: "siliconflow",
    label: "SiliconFlow",
    hostname: "api.siliconflow.cn",
    url: "https://api.siliconflow.cn/v1/user/info",
    unit: "CNY",
  },
  {
    id: "siliconflow_en",
    label: "SiliconFlow (EN)",
    hostname: "api.siliconflow.com",
    url: "https://api.siliconflow.com/v1/user/info",
    unit: "USD",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    hostname: "openrouter.ai",
    url: "https://openrouter.ai/api/v1/credits",
    unit: "USD",
  },
  {
    id: "novita",
    label: "Novita AI",
    hostname: "api.novita.ai",
    url: "https://api.novita.ai/v3/user/balance",
    unit: "USD",
  },
];

// JSON number or numeric string (upstream parse_f64_field).
function balanceNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value === 0 ? 0 : value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed === 0 ? 0 : parsed;
  }
  return null;
}

function hostContains(hostname, expected) {
  // Exact host or a subdomain of it — `api.deepseek.com.evil.example` shares
  // the prefix but is a different registrable domain, so the dot matters
  // (same rule as the coding-plan hostMatches).
  return hostname === expected || hostname.endsWith(`.${expected}`);
}

function detectBalanceProvider(baseUrl) {
  const raw = String(baseUrl || "").trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const hostname = url.hostname.toLowerCase();
  return BALANCE_PROVIDERS.find((entry) =>
    hostContains(hostname, entry.hostname) ||
    (entry.altHostnames || []).some((alt) => hostContains(hostname, alt))) || null;
}

// Parse a vendor-specific body into the unified balance line. Returns null
// when the shape is unrecognizable (deterministic failure).
function parseBalanceBody(entry, body) {
  if (entry.id === "deepseek") {
    const infos = Array.isArray(body?.balance_infos) ? body.balance_infos : [];
    // `is_available` only says whether the balance covers calls; an expired
    // key is 401/403 above. Zero or negative balances stay valid and render
    // as a red amount instead of "Account unavailable" (cc-switch b9f317a).
    const lines = infos.map((info) => ({
      label: entry.label,
      remaining: balanceNumber(info?.total_balance),
      ...(balanceNumber(info?.granted_balance) != null ? { granted: balanceNumber(info.granted_balance) } : {}),
      ...(balanceNumber(info?.topped_up_balance) != null ? { toppedUp: balanceNumber(info.topped_up_balance) } : {}),
      total: null,
      used: null,
      unit: String(info?.currency ?? entry.unit),
      isValid: true,
      invalidMessage: null,
    }));
    return lines.length > 0 && lines.every(line => line.remaining != null && /^[A-Z]{3}$/.test(line.unit)) ? lines : null;
  }
  if (entry.id === "stepfun") {
    const remaining = balanceNumber(body?.balance);
    if (remaining === null) return null;
    return [{ label: entry.label, remaining, total: null, used: null, unit: entry.unit, isValid: true, invalidMessage: null }];
  }
  if (entry.id === "siliconflow" || entry.id === "siliconflow_en") {
    const data = body?.data && typeof body.data === "object" ? body.data : null;
    if (!data) return null;
    const remaining = balanceNumber(data.totalBalance);
    if (remaining === null) return null;
    return [{ label: entry.label, remaining, total: null, used: null, unit: entry.unit, isValid: true, invalidMessage: null }];
  }
  if (entry.id === "openrouter") {
    const data = body?.data && typeof body.data === "object" ? body.data : body;
    const total = balanceNumber(data?.total_credits);
    const used = balanceNumber(data?.total_usage);
    if (total === null || used === null) return null;
    const remaining = total - used;
    if (!Number.isFinite(remaining)) return null;
    return [{
      label: entry.label,
      remaining,
      total,
      used,
      unit: entry.unit,
      // Account credit is independent of key validity; free models can still
      // work with a zero balance (cc-switch 96d636ca).
      isValid: true,
      invalidMessage: null,
    }];
  }
  if (entry.id === "novita") {
    const available = balanceNumber(body?.availableBalance);
    if (available === null) return null;
    // Novita reports in 0.0001 USD units.
    const remaining = available / 10000;
    return [{
      label: entry.label,
      remaining,
      total: null,
      used: null,
      unit: entry.unit,
      isValid: remaining > 0,
      invalidMessage: remaining <= 0 ? "No balance remaining" : null,
    }];
  }
  return null;
}

async function queryBalanceProvider({ entry, apiKey, fetchImpl }) {
  const fetcher = quotaTimeoutFetch(fetchImpl);
  let response, keyScoped = false;
  const request = url => fetcher(url, {
    headers: { Authorization: 'Bearer ' + apiKey, Accept: "application/json" },
    redirect: "manual",
  });
  try {
    response = await request(entry.url);
    // OpenRouter only grants account credit access to admins. A regular
    // inference key may still read its own limit and usage.
    if (entry.id === "openrouter" && response.status === 403) {
      await response.body?.cancel?.().catch(() => {});
      keyScoped = true;
      response = await request("https://openrouter.ai/api/v1/key");
    }
  } catch (error) {
    // Transient transport failure — surface the message, no deterministic state.
    throw new Error(`Network error: ${error?.message || String(error)}`);
  }
  if (response.status === 401 || response.status === 403) {
    const error = new Error(`Authentication failed (HTTP ${response.status})`);
    error.code = "AUTH_EXPIRED";
    throw error;
  }
  if (response.status === 429) {
    const error = new Error("Balance endpoint is rate limited (HTTP 429)");
    error.code = "RATE_LIMITED";
    error.retryAfter = response.headers?.get?.("Retry-After");
    await response.body?.cancel?.().catch(() => {});
    throw error;
  }
  if (!response.ok) {
    await response.body?.cancel?.().catch(() => {});
    throw new Error(`API error (HTTP ${response.status})`);
  }
  let body;
  try {
    body = await require("./balance-groups").readBody(response);
  } catch (error) {
    throw new Error(`Failed to parse response: ${error?.message || String(error)}`);
  }
  if (entry.groups) return { balanceGroups: require("./balance-groups").read(body, entry.groups) };
  if (keyScoped) {
    const data = body?.data ?? body;
    const usage = balanceNumber(data?.usage);
    const total = balanceNumber(data?.limit);
    const remaining = balanceNumber(data?.limit_remaining);
    const capped = data?.limit != null || data?.limit_remaining != null;
    const used = capped ? total - remaining : usage;
    if (usage === null || (capped && (total === null || remaining === null)) || !Number.isFinite(used)) {
      throw new Error("Unrecognized OpenRouter key usage");
    }
    return { balances: [{
      label: entry.label, unit: entry.unit, isValid: true, invalidMessage: null,
      remainingKind: capped ? "keyLimit" : "keyUsage", total, remaining, used,
    }] };
  }
  const balances = parseBalanceBody(entry, body);
  if (!balances) throw new Error("Unrecognized balance response shape");
  return { balances };
}

// Balance query with the same cache/error semantics as queryProviderQuota:
// deterministic failures come back as ok:false with credentialStatus, and
// successful answers are cached for the page's polling cadence.
async function queryProviderBalance({ app, provider, fetchImpl, bypassCache = false, now = Date.now() } = {}) {
  const credential = resolveProviderCredential(app, provider);
  if (!credential) return { ok: false, error: "unsupported app for balance queries" };
  const custom = require("./balance-groups");
  let config, entry;
  try {
    config = custom.normalize(provider.meta?.balanceGroups);
    entry = config ? { id: "balance_groups", url: custom.endpoint(credential.baseUrl, config.path), groups: config.groups }
      : detectBalanceProvider(credential.baseUrl);
  } catch (error) {
    return { ok: false, provider: "balance_groups", kind: "balance", credentialStatus: "error", error: error.message };
  }
  if (!entry) return { ok: false, error: "no balance provider matches this base URL" };
  if (!credential.apiKey) return { ok: false, error: "provider row has no API key", provider: entry.id };

  const cacheKey = credentialCacheKey("balance", app, provider, { ...credential, config });
  const generation = cacheGeneration;
  const cached = cache.get(cacheKey);
  const cooldown = balanceCooldowns.get(cacheKey);
  const lastGood = cached && now - cached.queriedAt <= 24 * 60 * 60 * 1000 ? cached : null;
  const stale = (failure) => lastGood
    ? { ...lastGood.quota, ...failure, ok: true, stale: true, cached: true, checkedAt: new Date(lastGood.queriedAt).toISOString() }
    : { ok: false, kind: "balance", provider: entry.id, credentialStatus: "error", ...failure };
  if (cooldown?.until > now) return stale({ error: cooldown.error, retryAt: new Date(cooldown.until).toISOString() });
  if (!bypassCache && cached && now - cached.queriedAt < CACHE_TTL_MS) {
    return { ...cached.quota, cached: true };
  }
  if (balancePending.has(cacheKey)) return balancePending.get(cacheKey);

  const pending = (async () => {
    try {
      const facts = await queryBalanceProvider({ entry, apiKey: credential.apiKey, fetchImpl });
      const quota = { ok: true, kind: "balance", provider: entry.id, credentialStatus: "valid", ...facts };
      if (generation === cacheGeneration) {
        balanceCooldowns.delete(cacheKey);
        cache.set(cacheKey, { queriedAt: now, quota });
        while (cache.size > 256) cache.delete(cache.keys().next().value);
      }
      return quota;
    } catch (error) {
      if (error.code === "AUTH_EXPIRED") {
        if (generation === cacheGeneration) {
          cache.delete(cacheKey);
          balanceCooldowns.delete(cacheKey);
        }
        return { ok: false, kind: "balance", provider: entry.id, credentialStatus: "expired", error: error.message };
      }
      const failure = { error: error.message };
      if (error.code === "RATE_LIMITED") {
        const delay = require("../upload-throttle").parseRetryAfterMs(error.retryAfter, now);
        const until = now + Math.min(7 * 86400000, delay || CACHE_TTL_MS);
        failure.retryAt = new Date(until).toISOString();
        if (generation === cacheGeneration) {
          balanceCooldowns.set(cacheKey, { until, error: error.message });
          while (balanceCooldowns.size > 256) balanceCooldowns.delete(balanceCooldowns.keys().next().value);
        }
      }
      return stale(failure);
    }
  })();
  balancePending.set(cacheKey, pending);
  try { return await pending; }
  finally { if (balancePending.get(cacheKey) === pending) balancePending.delete(cacheKey); }
}

// The subscription body's currentPeriodStart scopes the usage summary to the
// running billing period (cc-switch's query_command_code). The monthly tier
// follows Magpie's cmdQuotaOf: Go, GOAT and Pro spend usage-value credits,
// so only their monthly credits (against the plan's credit allowance) form
// the pool; Max, Ultra and Teams Pro keep a dollar pool shared with bought
// and free dollars. A plan whose unit is unknown gets no monthly tier and
// its monthly credits never join the dollar balance.
function parseCommandCodeQuota({ creditsBody, subscriptionBody, summaryBody }) {
  const creditRoot = creditsBody?.credits;
  if (!creditRoot || typeof creditRoot !== "object") {
    throw new Error("Missing 'credits' field in response");
  }
  const number = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  };
  const nonEmptyString = (value) => typeof value === "string" && value.trim().length > 0;
  const numeric = (value) => typeof value === "number"
    ? Number.isFinite(value)
    : typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value));
  // Upstream's cmdLeft: a reply naming none of the three pools has no known
  // credit balance, so it gets no monthly tier instead of an invented 100%.
  const hasBalance = numeric(creditRoot.monthlyCredits)
    || numeric(creditRoot.purchasedCredits)
    || numeric(creditRoot.freeCredits);
  const monthlyLeft = number(creditRoot.monthlyCredits);
  const purchased = number(creditRoot.purchasedCredits);
  const free = number(creditRoot.freeCredits);
  const totalSpent = Math.max(0, number(summaryBody?.totalCost));

  const subscription = subscriptionBody?.data ?? subscriptionBody ?? null;
  const planId = nonEmptyString(creditRoot.planId)
    ? creditRoot.planId.trim()
    : nonEmptyString(subscription?.planId) ? subscription.planId.trim() : null;
  const plan = commandcodePlanInfo(planId);
  const windows = normalizeCommandcodeWindowLimits(
    creditsBody.windowLimits ?? creditRoot.windowLimits,
  );
  const tiers = [];
  if (windows) {
    if (windows.fiveHour) tiers.push({ id: "five_hour", label: "5h", ...windows.fiveHour });
    if (windows.weekly) tiers.push({ id: "weekly", label: "Weekly", ...windows.weekly });
  }
  let monthlyDollars = 0;
  if (hasBalance && plan.monthly > 0 && plan.units) {
    // Usage-value plans: the month's credits are their own pool; bought and
    // free dollars are a different unit and stay out of it.
    const pool = Math.max(plan.monthly, monthlyLeft);
    tiers.push({
      id: "monthly",
      label: "Monthly",
      used_percent: pool > 0 ? Math.min(100, Math.max(0, (pool - monthlyLeft) / pool * 100)) : 0,
      reset_at: subscription?.currentPeriodEnd ?? null,
    });
  } else if (hasBalance && plan.monthly > 0) {
    // Dollar plans: the plan's month (or what is left of it if more), plus
    // the bought and free dollars.
    const extra = purchased + free;
    const pool = Math.max(plan.monthly, monthlyLeft) + extra;
    const left = monthlyLeft + extra;
    tiers.push({
      id: "monthly",
      label: "Monthly",
      used_percent: pool > 0 ? Math.min(100, Math.max(0, (pool - left) / pool * 100)) : 0,
      reset_at: subscription?.currentPeriodEnd ?? null,
    });
    monthlyDollars = monthlyLeft;
  }

  return {
    plan: plan.label,
    status: typeof subscription?.status === "string" ? subscription.status.trim() : null,
    tiers,
    // Only a known dollar plan's month is dollars; elsewhere the card's
    // "Credits" sum must not add usage-value credits to bought/free dollars.
    credits: { monthly: monthlyDollars, purchased, free, spent: totalSpent },
  };
}

async function queryQuotaProvider({ provider: quotaProvider, baseUrl, apiKey, fetchImpl, row, signal }) {
  // Validate the row's base URL (https / loopback-only) even though the
  // /alpha calls below go to the fixed control-plane host.
  resolveCommandcodeOrigin(baseUrl);
  if (quotaProvider.id === "ollama_cloud") return require("./plan-quota").ollama({ baseUrl, apiKey, fetchImpl, signal });
  if (quotaProvider.id === "volcengine") return require("./plan-quota").volc({ baseUrl, provider: row, fetchImpl });
  if (["zhipu", "zhipu_dev", "zhipu_en"].includes(quotaProvider.id)) return require("./plan-quota").zhipu({ baseUrl, apiKey, fetchImpl });
  if (["kimi_coding", "kimi_coding_global"].includes(quotaProvider.id)) return require("./plan-quota").kimi({ baseUrl, apiKey, fetchImpl });
  // Resolve the org off the control plane, not the data-plane origin. The
  // shared route helper tries /v1 and falls back to /alpha on a 404.
  const fetcher = async (path, params) => fetchCommandcodeRoute({
    origin: quotaProvider.apiBase,
    path: `${path}${params?.length ? `?${new URLSearchParams(params)}` : ""}`,
    apiKey,
    fetchImpl: quotaTimeoutFetch(fetchImpl),
    label: path,
  });

  const whoami = await fetcher("/whoami", [["limits", "1"]]);
  const orgId = whoami?.data?.org?.id ?? whoami?.org?.id ?? null;
  const orgParams = orgId ? [["orgId", String(orgId)]] : [];

  const [creditsBody, subscriptionBody] = await Promise.all([
    fetcher("/billing/credits", orgParams),
    fetcher("/billing/subscriptions", orgParams),
  ]);
  const periodStart = subscriptionBody?.data?.currentPeriodStart;
  const summaryParams = [];
  if (typeof periodStart === "string" && periodStart) summaryParams.push(["since", periodStart]);
  if (orgId) summaryParams.push(["orgId", String(orgId)]);
  let summaryBody = null;
  try {
    summaryBody = await fetcher("/usage/summary", summaryParams);
  } catch {
    // The summary only feeds the informational `spent` amount; a failure
    // there degrades that field instead of failing the whole query.
    summaryBody = null;
  }
  return parseCommandCodeQuota({ creditsBody, subscriptionBody, summaryBody });
}

// Small TTL cache so page re-renders and multiple cards don't re-query the
// control plane (cc-switch shares one quota cache between tray and card).
const cache = new Map();
const balancePending = new Map();
const balanceCooldowns = new Map();
let cacheGeneration = 0;
function credentialCacheKey(kind, app, provider, credential) {
  const digest = require("node:crypto").createHash("sha256").update(JSON.stringify([credential, provider.meta?.quotaCredentials])).digest("hex");
  return `${require("./paths").providerSwitchRoot()}/${kind}/${app}/${provider.id}/${digest}`;
}

function providerRevision(app, provider) {
  return require("node:crypto").createHash("sha256").update(JSON.stringify([require("./paths").providerSwitchRoot(), app, provider.id, resolveProviderCredential(app, provider)])).digest("hex");
}

async function queryProviderQuota({ app, provider, fetchImpl, bypassCache = false, now = Date.now(), explicit = false, signal } = {}) {
  const credential = resolveProviderCredential(app, provider);
  if (!credential) return { ok: false, error: "unsupported app for quota queries" };
  const quotaProvider = detectQuotaProvider(credential.baseUrl, app);
  if (!quotaProvider) return { ok: false, error: "no quota provider matches this base URL" };
  if (quotaProvider.id === "ollama_cloud" && !explicit) return { ok: false, provider: quotaProvider.id, error: "CLOUD_PLAN_OPT_IN", errorCode: "CLOUD_PLAN_OPT_IN" };
  if (!credential.apiKey) return { ok: false, error: "provider row has no API key", provider: quotaProvider.id };

  const cacheKey = credentialCacheKey("quota", app, provider, credential);
  const generation = cacheGeneration;
  const cached = bypassCache ? null : cache.get(cacheKey);
  if (cached && now - cached.queriedAt < CACHE_TTL_MS) {
    return { ...cached.quota, cached: true };
  }

  let quota;
  try {
    const parsed = await queryQuotaProvider({
      provider: quotaProvider,
      baseUrl: credential.baseUrl,
      apiKey: credential.apiKey,
      fetchImpl,
      row: provider,
      signal,
    });
    signal?.throwIfAborted();
    quota = { ok: true, provider: quotaProvider.id, credentialStatus: "valid", ...parsed,
      ...(parsed.tiers ? { tiers: parsed.tiers.map(tier => ({ ...tier, used_percent: tier.used_percent ?? tier.usedPercent, reset_at: tier.reset_at ?? tier.resetsAt })) } : {}) };
  } catch (error) {
    const expired = error?.code === "AUTH_EXPIRED";
    quota = {
      ok: false,
      provider: quotaProvider.id,
      credentialStatus: expired ? "expired" : "error",
      error: error?.message || String(error),
      ...(quotaProvider.id === "ollama_cloud" ? { errorCode: /^(?:AUTH_|OLLAMA_QUOTA_)[A-Z_]+$/.test(error.code || "") ? error.code : "CLOUD_PLAN_NETWORK" } : {}),
    };
  }
  if (quota.ok && generation === cacheGeneration) {
    cache.set(cacheKey, { queriedAt: now, quota });
    while (cache.size > 256) cache.delete(cache.keys().next().value);
  }
  return quota;
}

function clearQuotaCache() {
  cacheGeneration++;
  cache.clear();
  balancePending.clear();
  balanceCooldowns.clear();
}

module.exports = {
  detectQuotaProvider,
  resolveProviderCredential,
  queryProviderQuota,
  queryProviderBalance,
  detectBalanceProvider,
  parseBalanceBody,
  clearQuotaCache,
  providerRevision,
  QUOTA_PROVIDERS,
  BALANCE_PROVIDERS,
};
