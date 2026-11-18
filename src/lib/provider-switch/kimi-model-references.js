"use strict";

// Kimi Code 2.6.2: session/subagent/configSection.ts and model/thinking.ts.
// A configured pool requires default_model even when the legacy model exists.
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const normalized = value => typeof value === "string" ? value.trim().toLowerCase() : "";

function subagentModelPool(doc) {
  const section = doc.secondary_model;
  if (!object(section)) return undefined;
  if (section.models !== undefined) return { defaultModel: section.default_model, models: section.models };
  const alias = section.default_model ?? section.model;
  return alias === undefined ? undefined : { defaultModel: alias, models: { [alias]: "" } };
}

function collectModelReferences(doc) {
  const refs = [];
  if (typeof doc.default_model === "string") refs.push({ alias: doc.default_model, field: "default_model" });
  const pool = subagentModelPool(doc);
  if (pool) {
    if (typeof pool.defaultModel === "string") refs.push({ alias: pool.defaultModel, field: "secondary_model.default_model" });
    if (object(pool.models)) for (const alias of Object.keys(pool.models)) refs.push({ alias, field: "secondary_model.models" });
  }
  return refs;
}

function modelRuntimeFacts(model) {
  const merged = { ...model, ...(object(model?.overrides) ? model.overrides : {}) };
  const capabilities = Array.isArray(merged.capabilities) ? merged.capabilities.map(normalized) : [];
  const efforts = Array.isArray(merged.support_efforts) ? merged.support_efforts.map(value => typeof value === "string" ? value.trim() : "").filter(Boolean) : [];
  const alwaysThinking = capabilities.includes("always_thinking");
  return {
    capabilities, efforts, alwaysThinking,
    thinking: alwaysThinking || merged.adaptive_thinking === true || capabilities.includes("thinking"),
    defaultEffort: normalized(merged.default_effort),
    offEffort: normalized(merged.off_effort),
  };
}

function supportsEffort(model, effort) {
  const facts = modelRuntimeFacts(model);
  if (effort === "off") return !facts.alwaysThinking;
  return facts.thinking && (facts.efforts.length === 0 || effort === "on" || facts.efforts.includes(effort));
}

function canDisableThinking(doc, model) {
  const facts = modelRuntimeFacts(model), protocol = normalized(model?.overrides?.protocol || model?.protocol || doc.providers?.[model?.provider]?.type);
  // Kimi's OpenAI adapters need a declared wire value (e.g. none) to retract
  // default reasoning. Other native protocols have their own disabled shape.
  return !facts.alwaysThinking && (!facts.thinking || !["openai", "openai_responses"].includes(protocol) || Boolean(facts.offEffort));
}

function validateModelReferences(doc) {
  const models = object(doc.models) ? doc.models : {};
  const section = doc.secondary_model;
  if (section !== undefined && !object(section)) throw new Error("Kimi Code secondary_model must be a table");
  for (const [field, value] of [["default_model", doc.default_model], ["secondary_model.default_model", section?.default_model], ["secondary_model.model", section?.model]]) {
    if (value !== undefined && (typeof value !== "string" || !value.trim())) throw new Error(`Kimi Code ${field} must be a non-empty model alias`);
  }
  if (section?.default_effort !== undefined && typeof section.default_effort !== "string") {
    throw new Error("Kimi Code secondary_model.default_effort must be a string");
  }
  const pool = subagentModelPool(doc);
  if (pool) {
    if (!object(pool.models) || Object.values(pool.models).some(value => typeof value !== "string")) {
      throw new Error("Kimi Code secondary_model.models must map model aliases to descriptions");
    }
    if (typeof pool.defaultModel !== "string" || !Object.hasOwn(pool.models, pool.defaultModel)) {
      throw new Error("Kimi Code secondary_model.default_model is required and must belong to secondary_model.models");
    }
  }
  for (const { alias, field } of collectModelReferences(doc)) {
    if (!Object.hasOwn(models, alias) || !object(models[alias])) throw new Error(`Kimi Code ${field} refers to missing model '${alias}'`);
    const merged = { ...models[alias], ...(object(models[alias].overrides) ? models[alias].overrides : {}) };
    for (const key of ["capabilities", "support_efforts"]) {
      if (merged[key] !== undefined && (!Array.isArray(merged[key]) || merged[key].some(value => typeof value !== "string"))) {
        throw new Error(`Kimi Code models.${alias}.${key} must be a string list`);
      }
    }
    if (merged.adaptive_thinking !== undefined && typeof merged.adaptive_thinking !== "boolean") throw new Error(`Kimi Code models.${alias}.adaptive_thinking must be a boolean`);
    if (merged.default_effort !== undefined && typeof merged.default_effort !== "string") throw new Error(`Kimi Code models.${alias}.default_effort must be a string`);
    if (merged.off_effort !== undefined && typeof merged.off_effort !== "string") throw new Error(`Kimi Code models.${alias}.off_effort must be a string`);
  }
  const effort = normalized(section?.default_effort);
  const secondaryAliases = pool ? Object.keys(pool.models) : doc.default_model ? [doc.default_model] : [];
  if (effort) for (const alias of secondaryAliases) {
    if (!supportsEffort(models[alias], effort) || effort === "off" && !canDisableThinking(doc, models[alias])) {
      throw new Error(`Kimi Code secondary_model.default_effort '${effort}' is not supported by model '${alias}'`);
    }
  }
  if (doc.thinking !== undefined && !object(doc.thinking)) throw Object.assign(new Error("KIMI_OPTIONS_SHAPE"), { code: "KIMI_OPTIONS_SHAPE" });
  const thinking = doc.thinking || {}, main = models[doc.default_model];
  if (thinking.enabled !== undefined && typeof thinking.enabled !== "boolean" || thinking.effort !== undefined && typeof thinking.effort !== "string") throw Object.assign(new Error("KIMI_OPTIONS_SHAPE"), { code: "KIMI_OPTIONS_SHAPE" });
  if (main && thinking.enabled === false && !canDisableThinking(doc, main)) throw Object.assign(new Error("KIMI_OPTIONS_CANNOT_DISABLE"), { code: "KIMI_OPTIONS_CANNOT_DISABLE" });
  if (thinking.enabled !== false && normalized(thinking.effort) && (!main || !supportsEffort(main, normalized(thinking.effort)))) throw Object.assign(new Error("KIMI_OPTIONS_MAIN_EFFORT"), { code: "KIMI_OPTIONS_MAIN_EFFORT" });
  return doc;
}

module.exports = { subagentModelPool, collectModelReferences, modelRuntimeFacts, supportsEffort, canDisableThinking, validateModelReferences };
