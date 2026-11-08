"use strict";
const defaults = require("./opencode-packages.json");
const text = value => typeof value === "string" ? value.trim() : "";
function resolve(entry = {}, meta = {}) {
  const format = ["v1", "v2"].includes(meta.opencodeConfigFormat) ? meta.opencodeConfigFormat : entry.package != null || entry.settings != null ? "v2" : "v1";
  const section = format === "v2" ? "settings" : "options", alternate = format === "v2" ? "options" : "settings";
  const packageName = text(entry[format === "v2" ? "package" : "npm"]) || text(entry[format === "v2" ? "npm" : "package"]);
  return { format, section, packageName, baseURL: text(entry[section]?.baseURL) || text(entry[alternate]?.baseURL) || defaults[packageName.replace(/^aisdk:/, "")] || "", apiKey: text(entry[section]?.apiKey) || text(entry[alternate]?.apiKey) };
}
const settingsKeys = new Set(["apiKey", "baseURL", "headers", "body", "extraBody", "timeout", "chunkTimeout", "headerTimeout", "disabled", "reasoningEffort", "textVerbosity", "user", "strictJsonSchema"]);
function nativeVariant(id, options = {}) {
  const settings = {}, body = {};
  for (const [key, value] of Object.entries(options)) (settingsKeys.has(key) ? settings : body)[key] = value;
  return { id, settings, ...(Object.keys(body).length ? { body } : {}) };
}
function withAttachments(entry = {}) {
  const next = structuredClone(entry);
  // v2 represents input abilities in capabilities; attachment is a v1 flag.
  if (next.package != null || next.settings != null) return next;
  for (const model of Object.values(next.models || {})) {
    if (!model || typeof model !== "object" || Array.isArray(model)) continue;
    const input = model.modalities?.input;
    if (model.attachment === undefined && Array.isArray(input) && input.some(value => ["image", "pdf", "audio", "video"].includes(value))) model.attachment = true;
  }
  return next;
}
function toNative(entry = {}) {
  if (entry.package != null || entry.settings != null) return structuredClone(entry);
  const { npm, options, models, ...extra } = entry;
  const settings = options ? structuredClone(options) : null;
  const compatibility = structuredClone(extra.compatibility || {});
  if (settings && typeof settings.setCacheKey === "boolean") {
    if (compatibility.supportsPromptCacheKey === undefined) compatibility.supportsPromptCacheKey = settings.setCacheKey;
    delete settings.setCacheKey;
  }
  return { ...extra, ...(npm ? { package: npm.startsWith("aisdk:") ? npm : `aisdk:${npm}` } : {}),
    ...(settings ? { settings } : {}), ...(Object.keys(compatibility).length ? { compatibility } : {}), ...(models ? { models: Object.fromEntries(Object.entries(models).map(([id, model]) => {
      const { modalities, reasoning, attachment, cost, variants, ...rest } = model;
      return [id, { ...rest, ...(modalities ? { capabilities: { tools: true, ...modalities, ...rest.capabilities } } : {}),
        ...(cost ? { cost: Array.isArray(cost) ? cost : [{ input: cost.input, output: cost.output, cache: { read: cost.cache_read, write: cost.cache_write } }] } : {}),
        ...(variants ? { variants: Array.isArray(variants) ? variants : Object.entries(variants).map(([name, value]) => nativeVariant(name, value)) } : {}) }];
    })) } : {}) };
}
module.exports = { resolve, toNative, nativeVariant, withAttachments };
