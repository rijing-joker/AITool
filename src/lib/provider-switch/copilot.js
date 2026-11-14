"use strict";
// cc-switch 23c57e8d8982 (MIT), adapted to AiTool's projection transactions.
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const providerKeys = ["name", "type", "wireApi", "transport", "baseUrl", "apiKey", "bearerToken", "azure", "headers", "modelProvider", "hasBearerTokenProvider"];
const modelKeys = ["id", "provider", "wireModel", "modelId", "name", "maxPromptTokens", "maxContextWindowTokens", "maxOutputTokens", "capabilities", "systemMessage", "metadata"];
function invalid(message) { throw new Error(`Invalid Copilot providers.json: ${message}`); }
function kinds(row, fields, predicate) { for (const field of fields) if (Object.hasOwn(row, field) && !predicate(row[field])) invalid(field); }
function unknown(row, keys) { for (const key of Object.keys(row)) if (!keys.includes(key)) invalid(`unknown field ${key}`); }
function enumOf(row, field, choices) { if (Object.hasOwn(row, field) && !choices.includes(row[field])) invalid(field); }
function systemMessage(row) {
  const mode = row.mode ?? "append";
  if (!["append", "replace", "customize"].includes(mode)) invalid("systemMessage.mode");
  unknown(row, mode === "customize" ? ["mode", "content", "sections"] : ["mode", "content"]);
  kinds(row, ["content"], value => value === null || typeof value === "string");
  if (mode === "replace" && typeof row.content !== "string") invalid("systemMessage.content");
  if (row.sections != null) {
    if (!object(row.sections)) invalid("systemMessage.sections");
    for (const section of Object.values(row.sections)) {
      if (!object(section)) invalid("systemMessage section");
      unknown(section, ["action", "content"]);
      if (!["append", "prepend", "replace", "remove"].includes(section.action)) invalid("systemMessage section action");
      kinds(section, ["content"], value => value === null || typeof value === "string");
    }
  }
}
function validate(doc, own) {
  if (!object(doc)) invalid("root must be an object");
  for (const key of ["providers", "models"]) if (doc[key] !== undefined && !Array.isArray(doc[key])) invalid(`${key} must be an array`);
  const names = new Set(), models = new Set();
  for (const row of doc.providers || []) {
    if (!object(row) || typeof row.name !== "string" || !row.name || row.name.includes("/") || names.has(row.name)) invalid("provider name is missing, duplicated or contains /");
    names.add(row.name); if (own === row.name) unknown(row, providerKeys);
    enumOf(row, "type", ["openai", "azure", "anthropic"]); enumOf(row, "wireApi", ["completions", "responses"]); enumOf(row, "transport", ["http", "websockets"]);
    if (row.transport === "websockets" && row.wireApi !== "responses") invalid("websockets requires responses");
    if (typeof row.baseUrl !== "string" || !row.baseUrl.trim()) invalid("baseUrl is required");
    kinds(row, ["apiKey", "bearerToken", "modelProvider"], value => typeof value === "string");
    kinds(row, ["hasBearerTokenProvider"], value => typeof value === "boolean"); kinds(row, ["azure"], object);
    kinds(row, ["headers"], value => object(value) && Object.values(value).every(item => typeof item === "string"));
  }
  for (const row of doc.models || []) {
    const key = JSON.stringify([row?.provider, row?.id]);
    if (!object(row) || typeof row.id !== "string" || !row.id.trim() || !names.has(row.provider) || models.has(key)) invalid("model id or provider is missing or duplicated");
    models.add(key); if (own === row.provider) unknown(row, modelKeys);
    kinds(row, ["wireModel", "modelId", "name"], value => typeof value === "string");
    kinds(row, ["maxPromptTokens", "maxContextWindowTokens", "maxOutputTokens"], value => Number.isInteger(value) && value >= 0 && value <= 4294967295);
    kinds(row, ["capabilities", "systemMessage", "metadata"], object);
    if (row.provider === own) {
      if (row.maxContextWindowTokens !== undefined && row.maxOutputTokens !== undefined && row.maxOutputTokens >= row.maxContextWindowTokens) invalid("output must leave room for input");
      if (row.systemMessage) systemMessage(row.systemMessage);
    }
  }
  return doc;
}
function parse(text) { return validate(text?.trim() ? JSON.parse(text) : {}); }
function modelDefaults(models) {
  return models.map(model => model.maxPromptTokens === undefined && model.maxContextWindowTokens !== undefined && model.maxOutputTokens !== undefined
    ? { ...model, maxPromptTokens: model.maxContextWindowTokens - model.maxOutputTokens } : model);
}
function sanitize(config, name) {
  const slotKey = String(config.slotKey || name || "").trim();
  if (!slotKey || slotKey.length > 64 || /[/\x00-\x1f\x7f]/.test(slotKey)) invalid("provider name");
  if (!object(config.provider) || !Array.isArray(config.models) || !config.models.length) invalid("provider and at least one model are required");
  const provider = structuredClone(config.provider), models = structuredClone(config.models);
  let url; try { url = new URL(provider.baseUrl); } catch {}
  if (!url || !["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) invalid("baseUrl must be an http(s) endpoint without embedded credentials");
  const controls = (value, location = []) => {
    if (typeof value === "string") {
      const prompt = location[0] === "models" && location[2] === "systemMessage"
        && ((location.length === 4 && location[3] === "content")
          || (location.length === 6 && location[3] === "sections" && location[5] === "content"));
      return (prompt ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/).test(value);
    }
    if (Array.isArray(value)) return value.some((item, index) => controls(item, [...location, index]));
    if (object(value)) return Object.entries(value).some(([key, item]) => controls(key) || controls(item, [...location, key]));
    return false;
  };
  if (controls({ provider, models })) invalid("card fields must not contain control characters");
  if (Object.hasOwn(provider, "name") || models.some(row => !object(row) || Object.hasOwn(row, "provider"))) invalid("name and provider references are managed by AiTool");
  const normalizedModels = modelDefaults(models);
  validate({ providers: [{ ...provider, name: slotKey }], models: normalizedModels.map(row => ({ ...row, provider: slotKey })) }, slotKey);
  return { slotKey, provider, models: normalizedModels };
}
function extract(doc, slot) {
  validate(doc); const row = (doc.providers || []).find(row => row.name === slot) || (!slot && doc.providers?.[0]);
  if (!row) return null;
  const { name, ...provider } = row;
  return { slotKey: name, provider, models: (doc.models || []).filter(row => row.provider === name).map(({ provider: _provider, ...model }) => model) };
}
const equal = require("./three-way-document").equalDocument;
// Native imports can omit the derived input capacity. Compare both sides with
// that default applied, while retaining explicit capacities and unknown fields.
const sameProjection = (left, right) => equal({ ...left, models: modelDefaults(left.models) }, { ...right, models: modelDefaults(right.models) });
function project(doc, target, previous) {
  validate(doc); const config = sanitize(target.settingsConfig, target.name), next = structuredClone(doc);
  const existing = extract(doc, config.slotKey);
  if (existing && (!previous || previous.settingsConfig?.slotKey !== config.slotKey || !sameProjection(existing, sanitize(previous.settingsConfig, previous.name)))) invalid("native provider changed or belongs to another card; reload");
  const provider = { ...config.provider, name: config.slotKey }, models = config.models.map(model => ({ ...model, provider: config.slotKey }));
  const index = (next.providers || []).findIndex(row => row.name === config.slotKey);
  next.providers ||= []; if (index < 0) next.providers.push(provider); else next.providers[index] = provider;
  const oldModels = next.models || [], first = oldModels.findIndex(row => row.provider === config.slotKey);
  next.models = oldModels.filter(row => row.provider !== config.slotKey); next.models.splice(first < 0 ? next.models.length : first, 0, ...models);
  return validate(next, config.slotKey);
}
function disconnect(doc, row) {
  validate(doc); const config = sanitize(row.settingsConfig, row.name);
  const existing = extract(doc, config.slotKey); if (!existing) return doc;
  if (!sameProjection(existing, config)) invalid("native provider changed; remove it in Copilot or restore the managed entry");
  return validate({ ...structuredClone(doc), providers: (doc.providers || []).filter(item => item.name !== config.slotKey), models: (doc.models || []).filter(item => item.provider !== config.slotKey) });
}
module.exports = { parse, validate, sanitize, extract, project, disconnect };
