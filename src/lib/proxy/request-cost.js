"use strict";
// One read-time estimate for every proxy consumer. No prices or request flags
// are promoted into proof of an actual upstream billing tier.
const pricing = require("./pricing");
const { supportsOneHourCache } = require("../pricing/lookup-aliases");
const { cacheCreation1h } = require("../cache-tokens");
const token = value => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
function tierOf(row) {
  const details = row?.usageDetails;
  const value = details?.responseServiceTier ?? details?.upstreamServiceTier ?? details?.speed;
  return typeof value === "string" && value.trim() ? value.trim().toLowerCase() : null;
}
function validPrice(value) {
  return value && [value.input, value.output].every(n => typeof n === "number" && Number.isFinite(n) && n >= 0);
}
function exactFastSku(model) {
  return /^(?:claude-opus-5(?:[.-][56])?|claude-fable-5-2|composer-2(?:\.5)?)-fast$/i.test(pricing.normalizeModelId(model));
}
// cc-switch fe60b3a3: these Codex GPT-6 families bill above 272K request input
// (cache included) at long-context rates — input and cache 2x, output 1.5x.
const GPT6_LONG_CONTEXT = /^gpt-6(?:\.3-astra(?:-healthcare|-law)?|\.2-astra(?:-healthcare|-law)?|\.2-sol(?:-healthcare)?|\.1-sol|\.1-terra(?:-healthcare)?|-astra|-sol|-luna(?:-healthcare)?|(?:\.2)?-cyber)$/;
function gpt6LongContext(model) {
  return pricing.pricingLookupCandidates(model).some(id => GPT6_LONG_CONTEXT.test(id));
}
function scaledRate(value, factor) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value * factor : value;
}
function estimateRecordCost(models, row, { revision = null, fetchedAt = null, at = Date.now() } = {}) {
  const model = String(row?.response_model || row?.model || "").trim();
  const tier = tierOf(row);
  const evidence = { model, tier, revision, priceFetchedAt: fetchedAt, estimatedAt: at, legacy: tier === null };
  const unknown = reason => ({ ...evidence, status: "unpriced", reason, costUsd: null });
  if (row?.usage_known === false) return unknown("missing-usage");
  if (!models || !model) return unknown("missing-pricing");
  let selected = pricing.findPricing(models, model);
  if (!validPrice(selected)) return unknown("model-unpriced");
  const baseContexts = selected.contextTiers || [];
  let tierPrice = false;
  if (tier && !["default", "standard", "auto"].includes(tier)) {
    const explicit = selected.serviceTiers?.[tier];
    if (validPrice(explicit)) {
      if ((token(row?.tokens?.cacheReadTokens) > 0 && !Number.isFinite(explicit.cacheRead))
        || (token(row?.tokens?.cacheCreationTokens) > 0 && !Number.isFinite(explicit.cacheWrite))) return unknown("tier-cache-unpriced");
      selected = { ...selected, ...explicit, contextTiers: explicit.contextTiers || [] }; tierPrice = true;
    }
    else if (tier === "fast" && exactFastSku(model)) { /* Already the fully priced SKU. */ }
    else if (tier === "fast") {
      const sku = pricing.normalizeModelId(model) + "-fast";
      // Only reviewed, independently priced Fast model families may use this
      // name transformation; arbitrary tiers never fall through to Standard.
      if (!exactFastSku(sku) || !validPrice(models[sku])) return unknown("tier-unpriced");
      selected = models[sku]; evidence.priceModel = sku;
    } else return unknown("tier-unpriced");
  }
  const inclusive = row?.tokens?.accountingVersion === 2 || pricing.isInputInclusive(row?.executor_type, model);
  const tokens = row?.tokens || {};
  const contextInput = inclusive ? token(tokens.inputTokens) : token(tokens.inputTokens)
    + pricing.cacheReadTokensFor(tokens, { executorType: row?.executor_type, model, inputInclusive: false }) + token(tokens.cacheCreationTokens);
  const contexts = Array.isArray(selected.contextTiers) ? selected.contextTiers : [];
  if (tierPrice && !contexts.length && baseContexts.some(item => contextInput > item.inputThreshold)) return unknown("tier-context-unpriced");
  if (!contexts.length && /^gpt-5\.[45](?:-pro)?$/.test(pricing.normalizeModelId(model)) && contextInput > 272000) return unknown("context-unpriced");
  let longContext = false;
  if (!contexts.length && contextInput > 272000 && gpt6LongContext(model)) {
    selected = { ...selected, input: scaledRate(selected.input, 2), output: scaledRate(selected.output, 1.5),
      cacheRead: scaledRate(selected.cacheRead, 2), cacheWrite: scaledRate(selected.cacheWrite, 2) };
    longContext = true;
  }
  const contextPrice = contexts.filter(item => token(item.inputThreshold) > 0 && contextInput > item.inputThreshold && validPrice(item)).sort((a,b) => b.inputThreshold - a.inputThreshold)[0];
  if (contextPrice) {
    if ((pricing.cacheReadTokensFor(tokens, { executorType: row?.executor_type, model, inputInclusive: inclusive }) > 0 && !Number.isFinite(contextPrice.cacheRead))
      || (token(tokens.cacheCreationTokens) > 0 && !Number.isFinite(contextPrice.cacheWrite))) return unknown("context-cache-unpriced");
    selected = { ...selected, ...contextPrice };
  }
  const oneHourWrites = supportsOneHourCache(model) ? cacheCreation1h(tokens) : 0;
  const billable = {
    input: pricing.freshInputTokens(tokens, { executorType: row?.executor_type, model, inputInclusive: inclusive }) + oneHourWrites,
    output: token(tokens.outputTokens) + (tokens.accountingVersion !== 2 && pricing.isReasoningSeparate(row?.executor_type, model) ? token(tokens.reasoningTokens) : 0),
    cacheRead: pricing.cacheReadTokensFor(tokens, { executorType: row?.executor_type, model, inputInclusive: inclusive }),
    cacheWrite: token(tokens.cacheCreationTokens) - oneHourWrites,
  };
  for (const [component, count] of Object.entries(billable)) if (count > 0) {
    if (typeof selected[component] !== "number" || !Number.isFinite(selected[component]) || selected[component] < 0) return unknown("component-unpriced");
    if (tier !== null && selected.legacyCoercedRates && selected[component] === 0) return unknown("rate-evidence-unavailable");
  }
  const key = pricing.normalizeModelId(model);
  const costUsd = pricing.estimateCostUsd({ [key]: selected }, model, tokens, { executorType: row?.executor_type });
  if (costUsd === null) return unknown("missing-usage");
  return { ...evidence, status: "estimated", costUsd, ...(contextPrice ? { contextThreshold: contextPrice.inputThreshold } : longContext ? { contextThreshold: 272000 } : {}) };
}
module.exports = { estimateRecordCost, tierOf };
