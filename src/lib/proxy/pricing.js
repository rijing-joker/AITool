const { cacheCreation1h } = require("../cache-tokens");
const { knownPricingAliases, blocksFamilyFallback, supportsOneHourCache } = require("../pricing/lookup-aliases");
// models.dev pricing sync + per-request cost estimation (cc-switch port,
// minimal): src/lib/modelsDev.ts / src/lib/modelsDevPricing.ts for the fetch,
// flattening and id normalization, proxy/usage/calculator.rs for the formula.
//
// https://models.dev/api.json maps provider ids to their models with per-
// million USD costs. Text models with a cost are kept under a normalized id
// (vendor prefix / `:variant` suffix / `[1m]` markers stripped) so the same
// model under different provider spellings resolves to one entry; the newest
// release wins within the same evidence class; maker-owned canonical records
// outrank reseller declarations.
//
// Token semantics mirror the CLIProxyAPI core executors: Claude/Anthropic
// reports fresh input tokens with independent cache fields, while OpenAI and
// Gemini report input already including cache reads (and creation) — those are
// subtracted before billing. Callers who know the semantics (session readers)
// pass inputInclusive explicitly; otherwise it is inferred from the model id.

const fsp = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const pricingRevision = models => createHash("sha256").update(JSON.stringify(models)).digest("hex");

const MODELS_DEV_API_URL = "https://models.dev/api.json";
const PRICING_TTL_MS = 24 * 60 * 60 * 1000;
const PRICING_FETCH_TIMEOUT_MS = 15_000;
// v2 adds contextWindow / maxOutputTokens / reasoningEfforts per model (used
// by the provider-switch codex catalog fill); old v1 files re-sync on demand.
const STORE_VERSION = 2;

const NON_TEXT_MODEL_MARKERS = [
  "audio",
  "deprecated",
  "embedding",
  "image",
  "moderation",
  "realtime",
  "transcribe",
  "tts",
  "video",
];
const NON_TEXT_OUTPUT_MODALITIES = new Set(["audio", "image", "video"]);

/** Missing/invalid rates are unknown. Only an explicit finite zero is free. */
function clampPrice(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value >= 1e12) return null;
  return value;
}

/** Positive integer (numbers or numeric strings); undefined otherwise. */
function positiveInt(value) {
  const parsed = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0
    ? Math.trunc(parsed)
    : undefined;
}

/** Effort-type reasoning option values from models.dev reasoning_options. */
function reasoningEffortValues(options) {
  if (!Array.isArray(options)) return undefined;
  const values = options
    .filter((option) => option?.type === "effort" && Array.isArray(option.values))
    .flatMap((option) => option.values)
    .filter((value) => typeof value === "string" && value.trim())
    .map((value) => value.trim().toLowerCase());
  return values.length > 0 ? [...new Set(values)] : undefined;
}

// Public models.dev context tiers carry complete input/output rates and a
// per-request input threshold. Preserve them independently of model limits.
function contextPriceTiers(cost) {
  return (Array.isArray(cost?.tiers) ? cost.tiers.slice(0, 16) : []).flatMap(value => {
    const size = positiveInt(value?.tier?.size);
    if (value?.tier?.type !== "context" || !size || !Number.isFinite(value.input) || !Number.isFinite(value.output)
      || value.input < 0 || value.output < 0) return [];
    return [{ inputThreshold: size, input: value.input, output: value.output,
      ...(Number.isFinite(value.cache_read) && value.cache_read >= 0 ? { cacheRead: value.cache_read } : {}),
      ...(Number.isFinite(value.cache_write) && value.cache_write >= 0 ? { cacheWrite: value.cache_write } : {}) }];
  });
}

/** Strip vendor/ prefix, :variant suffix, [1m] markers; `@` → `-`; lowercase. */
function normalizeModelId(modelId) {
  const raw = String(modelId ?? "");
  const afterSlash = raw.slice(raw.lastIndexOf("/") + 1);
  const beforeColon = afterSlash.split(":")[0] ?? "";
  let normalized = beforeColon.trim().replace(/@/g, "-").toLowerCase();
  if (normalized.endsWith("[1m]")) {
    normalized = normalized.slice(0, -4).trim();
  }
  return normalized;
}

function isTextPricingModel(modelId, model) {
  if (String(model?.status ?? "").toLowerCase() === "deprecated") return false;
  const outputModalities = Array.isArray(model?.modalities?.output)
    ? model.modalities.output.filter((modality) => typeof modality === "string").map((modality) => modality.toLowerCase())
    : null;
  if (outputModalities?.length && (!outputModalities.includes("text") || outputModalities.some((modality) => NON_TEXT_OUTPUT_MODALITIES.has(modality)))) {
    return false;
  }
  const searchableName = `${modelId} ${model?.name ?? ""}`.toLowerCase();
  return !NON_TEXT_MODEL_MARKERS.some((marker) => searchableName.includes(marker));
}

/** Flatten the models.dev payload into one entry per normalized model id. */
function flattenModelsDev(data) {
  const entries = [];
  if (data == null || typeof data !== "object") return entries;
  for (const [providerId, provider] of Object.entries(data)) {
    if (provider == null || typeof provider !== "object") continue;
    for (const [modelId, model] of Object.entries(provider.models ?? {})) {
      if (model == null || typeof model !== "object") continue;
      if (!isTextPricingModel(modelId, model)) continue;
      const cost = model.cost;
      let input = typeof cost?.input === "number" ? cost.input : null;
      let output = typeof cost?.output === "number" ? cost.output : null;
      if (input === null && output === null) continue;
      input = clampPrice(input);
      output = clampPrice(output);
      const normalizedId = normalizeModelId(modelId);
      if (!normalizedId) continue;
      entries.push({
        normalizedId,
        canonicalId: typeof model.canonical_model_id === "string" &&
          model.canonical_model_id.split("/")[0].toLowerCase() === providerId.toLowerCase()
          ? normalizeModelId(model.canonical_model_id) : null,
        providerId,
        modelId,
        modelName: String(model.name ?? modelId),
        releaseDate: typeof model.release_date === "string" ? model.release_date : "",
        input,
        output,
        cacheRead: clampPrice(cost?.cache_read),
        cacheWrite: clampPrice(cost?.cache_write),
        contextTiers: contextPriceTiers(cost),
        contextWindow: positiveInt(model.limit?.context),
        maxOutputTokens: positiveInt(model.limit?.output),
        reasoningEfforts: reasoningEffortValues(model.reasoning_options),
        reasoning: typeof model.reasoning === "boolean" ? model.reasoning : null,
        inputModalities: Array.isArray(model.modalities?.input) ? model.modalities.input.filter(value => ["text", "image"].includes(value)) : [],
      });
    }
  }
  // Maker-owned canonical declarations establish the reference price. A
  // reseller's newer listing cannot silently replace that maker's bare ID.
  // Within the same evidence class retain the newest-release contract.
  entries.sort((a, b) => Number(Boolean(b.canonicalId)) - Number(Boolean(a.canonicalId))
    || b.releaseDate.localeCompare(a.releaseDate) || a.modelName.localeCompare(b.modelName));
  const models = new Map();
  for (const entry of entries) {
    if (!models.has(entry.normalizedId)) {
      models.set(entry.normalizedId, {
        name: entry.modelName,
        provider: entry.providerId,
        input: entry.input,
        output: entry.output,
        cacheRead: entry.cacheRead,
        cacheWrite: entry.cacheWrite,
        ...(entry.contextTiers.length ? { contextTiers: entry.contextTiers } : {}),
        contextWindow: entry.contextWindow,
        maxOutputTokens: entry.maxOutputTokens,
        reasoningEfforts: entry.reasoningEfforts,
        reasoning: entry.reasoning,
        inputModalities: entry.inputModalities,
      });
    }
  }
  // Maker-declared canonical aliases never override an explicitly listed ID.
  // Keep the dated alias too; only its undated spelling may follow a newer
  // maker snapshot. Relays cannot declare aliases for another maker's prices.
  for (const entry of entries) {
    if (!entry.canonicalId) continue;
    const price = models.get(entry.normalizedId);
    if (price?.provider !== entry.providerId) continue;
    for (const alias of [entry.canonicalId, canonicalWithoutDate(entry.canonicalId)]) {
      if (alias && !models.has(alias)) models.set(alias, { ...price, pricingAlias: true });
    }
  }
  return models;
}

function canonicalWithoutDate(id) {
  const match = /-(\d{4}|\d{8}|\d{4}-\d{2}-\d{2})$/.exec(id);
  if (!match) return id;
  const digits = match[1].replaceAll("-", "");
  const month = Number(digits.slice(-4, -2)), day = Number(digits.slice(-2));
  return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? id.slice(0, match.index) : id;
}

async function fetchModelsDevIndex({ fetchImpl = globalThis.fetch, timeoutMs = PRICING_FETCH_TIMEOUT_MS } = {}) {
  if (typeof fetchImpl !== "function") throw new Error("fetch is not available");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(MODELS_DEV_API_URL, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return flattenModelsDev(await response.json());
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Store: usage/models-dev-pricing.json, written atomically, kept in a process
// memo so records reads do not re-parse the file per request.
// ---------------------------------------------------------------------------

const storeMemo = new Map();
const inflightSyncs = new Map();
const syncFailureMemo = new Map();
// Bound the retry cadence on offline machines: the dashboard polls records
// every 10s and each poll would otherwise re-kick a models.dev fetch.
const SYNC_RETRY_DELAY_MS = 5 * 60 * 1000;

function memoKey(pricingPath) {
  return path.resolve(pricingPath);
}

async function loadPricingStore(pricingPath) {
  const key = memoKey(pricingPath);
  const memo = storeMemo.get(key);
  if (memo) return memo;
  let store = null;
  try {
    const parsed = JSON.parse(await fsp.readFile(pricingPath, "utf8"));
    if (parsed?.version === STORE_VERSION && parsed.models && typeof parsed.models === "object") {
      // Old v2 flattening coerced missing/invalid rates into numeric zero.
      // Keep its lower-evidence legacy estimates, but do not promote such a
      // zero into actual-tier price proof until a verified refresh replaces it.
      const models = parsed.rateEvidenceVersion === 1 ? parsed.models : Object.fromEntries(Object.entries(parsed.models).map(([id, price]) => [id,
        price && typeof price === "object" ? { ...price, legacyCoercedRates: true } : price]));
      store = { fetchedAt: Number(parsed.fetchedAt) || 0, models, revision: pricingRevision(models) };
    }
  } catch {
    store = null;
  }
  if (store) storeMemo.set(key, store);
  return store;
}

async function savePricingStore(pricingPath, models, fetchedAt) {
  const store = { version: STORE_VERSION, rateEvidenceVersion: 1, fetchedAt, models, revision: pricingRevision(models) };
  await fsp.mkdir(path.dirname(pricingPath), { recursive: true });
  const tmpPath = `${pricingPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    await fsp.writeFile(tmpPath, JSON.stringify(store));
    await fsp.rename(tmpPath, pricingPath);
  } catch (error) {
    await fsp.unlink(tmpPath).catch(() => {});
    throw error;
  }
  storeMemo.set(memoKey(pricingPath), store);
  return store;
}

/** Fetch models.dev and persist. Concurrent calls share one fetch. */
async function syncPricingStore(pricingPath, { fetchImpl } = {}) {
  const key = memoKey(pricingPath);
  const existing = inflightSyncs.get(key);
  if (existing) return existing;
  const promise = (async () => {
    try {
      const models = await fetchModelsDevIndex({ fetchImpl });
      if (models.size === 0) throw new Error("models.dev payload contained no priced text models");
      syncFailureMemo.delete(key);
      return await savePricingStore(pricingPath, Object.fromEntries(models), Date.now());
    } catch (error) {
      syncFailureMemo.set(key, Date.now());
      throw error;
    } finally {
      inflightSyncs.delete(key);
    }
  })();
  inflightSyncs.set(key, promise);
  return promise;
}

/**
 * Load the pricing index for read paths; when the store is missing or older
 * than the TTL a background re-sync is kicked off (errors swallowed so read
 * paths degrade to the stale index). Returns models:null while nothing is on
 * disk yet.
 */
async function getPricingSnapshot(pricingPath, { fetchImpl, now = Date.now, ttlMs = PRICING_TTL_MS } = {}) {
  const store = await loadPricingStore(pricingPath);
  const age = store ? now() - store.fetchedAt : Number.POSITIVE_INFINITY;
  if (!store || age > ttlMs) {
    const key = memoKey(pricingPath);
    const lastFailedAt = syncFailureMemo.get(key) ?? 0;
    if (!inflightSyncs.has(key) && now() - lastFailedAt > SYNC_RETRY_DELAY_MS) {
      syncPricingStore(pricingPath, { fetchImpl }).catch(() => {});
    }
    return {
      models: store?.models ?? null,
      modelCount: store ? Object.keys(store.models).length : 0,
      fetchedAt: store?.fetchedAt ?? null,
      revision: store?.revision ?? null,
      stale: true,
      syncing: inflightSyncs.has(key),
    };
  }
  return {
    models: store.models,
    modelCount: Object.keys(store.models).length,
    fetchedAt: store.fetchedAt,
    revision: store.revision,
    stale: false,
    syncing: false,
  };
}

async function refreshPricingSnapshot(pricingPath, { fetchImpl } = {}) {
  const store = await syncPricingStore(pricingPath, { fetchImpl });
  return {
    models: store.models,
    modelCount: Object.keys(store.models).length,
    fetchedAt: store.fetchedAt,
    revision: store.revision,
    stale: false,
    syncing: false,
  };
}

// ---------------------------------------------------------------------------
// Token semantics (mirror the CLIProxyAPI core executors)
// ---------------------------------------------------------------------------

function tokenNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

/**
 * Whether a row's input tokens already include the cache reads/creation.
 * Upstream executor semantics: Claude/Anthropic reports fresh input with
 * independent cache fields; OpenAI and Gemini include the cached amounts in
 * input. Records carry the core's Go executor type name (e.g. "ClaudeExecutor")
 * which is the authoritative signal; the model id is the fallback heuristic.
 */
function isInputInclusive(executorType, model) {
  if (executorType && typeof executorType === "string") {
    return !/claude|anthropic/i.test(executorType);
  }
  return !/^claude/i.test(String(model ?? ""));
}

/**
 * Whether a row's reasoning tokens are reported separately from output.
 * Gemini-family upstreams report thoughts independently (they must be billed
 * at output price on top); Claude and OpenAI include reasoning in output.
 */
function isReasoningSeparate(executorType, model) {
  if (executorType && typeof executorType === "string") {
    return /gemini|aistudio|antigravity|dsh-disjoint-reasoning/i.test(executorType);
  }
  return /^gemini/i.test(String(model ?? ""));
}

/**
 * Cache-read tokens for a normalized row. Core rows alias cache reads into
 * `cachedTokens` for the inclusive (OpenAI/Gemini) families, so fall back to
 * it only there — on a Claude row `cachedTokens` can carry cache *creation*
 * instead, and billing it at the read rate would be wrong.
 *
 * Both the queue fold and the cost estimate must resolve this the same way:
 * the fold subtracts this amount from input and files it under
 * `cached_input_tokens`, and `computeRowCost` on the Tokens page then bills
 * the same split the Requests tab shows.
 */
function cacheReadTokensFor(tokens, { executorType, model, inputInclusive } = {}) {
  const inclusive = typeof inputInclusive === "boolean" ? inputInclusive : isInputInclusive(executorType, model);
  return tokenNumber(tokens?.cacheReadTokens) || (inclusive ? tokenNumber(tokens?.cachedTokens) : 0);
}

/** Fresh (billable) input for a normalized token row. */
function freshInputTokens(tokens, { executorType, model, inputInclusive } = {}) {
  const inclusive = tokens?.accountingVersion === 2 || (typeof inputInclusive === "boolean" ? inputInclusive : isInputInclusive(executorType, model));
  const input = tokenNumber(tokens?.inputTokens);
  if (!inclusive) return input;
  const cacheRead = cacheReadTokensFor(tokens, { executorType, model, inputInclusive: inclusive });
  return Math.max(0, input - cacheRead - tokenNumber(tokens?.cacheCreationTokens));
}

// ---------------------------------------------------------------------------
// Cost estimation
// ---------------------------------------------------------------------------

/**
 * Lookup candidates for a model id: the normalized id, then date-suffixed
 * snapshot ids (claude-sonnet-4-5-20250929, gpt-4o-2024-08-06) reduced to
 * their base id, then claude dot ids mapped to the dash ids models.dev uses.
 */
function pricingLookupCandidates(model) {
  const normalized = normalizeModelId(model);
  if (!normalized) return [];
  const candidates = [normalized];
  const withoutDate = normalized.replace(/-\d{8}$/, "").replace(/-\d{4}-\d{2}-\d{2}$/, "");
  if (withoutDate && !candidates.includes(withoutDate)) candidates.push(withoutDate);
  if (/^claude/.test(withoutDate)) {
    const dashed = withoutDate.replace(/(\d)\.(\d)/g, "$1-$2");
    if (dashed !== withoutDate && !candidates.includes(dashed)) candidates.push(dashed);
  }
  for (const candidate of [...candidates]) {
    const base = candidate.replace(/-(?:extra-high|extra-low|minimal|low|medium|high|xhigh)$/, "");
    if (base !== candidate && /\d/.test(base) && !candidates.includes(base)) candidates.push(base);
  }
  return candidates;
}

function findPricing(models, model) {
  if (!models || typeof models !== "object") return null;
  const candidates = pricingLookupCandidates(model);
  const literal = candidates[0] && models[candidates[0]];
  if (literal) return literal;
  if (blocksFamilyFallback(model)) return null;
  for (const candidate of [...candidates, ...knownPricingAliases(model)]) {
    const pricing = models[candidate];
    if (pricing) return pricing;
  }
  return null;
}

/**
 * Estimated USD cost for one request, or null when the model is unpriced or
 * the row carries no billable tokens. `tokens` uses the normalized camelCase
 * token fields; `inputInclusive` marks rows whose input already contains the
 * cache reads/creation, `executorType` carries the core executor name — the
 * explicit flag wins, then the executor, then the model-id heuristic.
 */
function estimateCostUsd(models, model, tokens, { inputInclusive, executorType } = {}) {
  const pricing = findPricing(models, model);
  if (!pricing) return null;
  const inclusive = tokens?.accountingVersion === 2 || (typeof inputInclusive === "boolean" ? inputInclusive : isInputInclusive(executorType, model));
  const inputTokens = tokenNumber(tokens?.inputTokens);
  const outputTokens = tokenNumber(tokens?.outputTokens);
  const reasoningTokens = tokenNumber(tokens?.reasoningTokens);
  // Core rows alias cache reads into cachedTokens for the inclusive families;
  // resolved by cacheReadTokensFor so the queue fold bills the same split.
  const cacheReadTokens = cacheReadTokensFor(tokens, { executorType, model, inputInclusive: inclusive });
  const cacheCreationTokens = tokenNumber(tokens?.cacheCreationTokens);
  if (inputTokens + outputTokens + reasoningTokens + cacheReadTokens + cacheCreationTokens === 0) return null;
  const billableInput = inclusive
    ? Math.max(0, inputTokens - cacheReadTokens - cacheCreationTokens)
    : inputTokens;
  const billableReasoning = tokens?.accountingVersion !== 2 && isReasoningSeparate(executorType, model) ? reasoningTokens : 0;
  const oneHourWrites = supportsOneHourCache(model) ? cacheCreation1h(tokens) : 0;
  const component = (count, rate) => count === 0 ? 0
    : typeof rate === "number" && Number.isFinite(rate) && rate >= 0 ? count * rate : NaN;
  const cost = (component(billableInput, pricing.input)
    + component(outputTokens + billableReasoning, pricing.output)
    + component(cacheReadTokens, pricing.cacheRead)
    + component(cacheCreationTokens - oneHourWrites, pricing.cacheWrite)
    + component(oneHourWrites, pricing.input) * 2) / 1_000_000;
  return Number.isFinite(cost) ? cost : null;
}

module.exports = {
  MODELS_DEV_API_URL,
  PRICING_TTL_MS,
  SYNC_RETRY_DELAY_MS,
  normalizeModelId,
  flattenModelsDev,
  fetchModelsDevIndex,
  loadPricingStore,
  syncPricingStore,
  getPricingSnapshot,
  refreshPricingSnapshot,
  isInputInclusive,
  isReasoningSeparate,
  isReasoningSeparate,
  cacheReadTokensFor,
  freshInputTokens,
  pricingLookupCandidates,
  findPricing,
  estimateCostUsd,
  // exposed for tests
  __test: {
    clearMemo() {
      storeMemo.clear();
      inflightSyncs.clear();
      syncFailureMemo.clear();
    },
  },
};
