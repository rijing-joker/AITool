"use strict";

// Qoder's settings and model contracts follow cc-switch v4.0.50 (MIT).
const JSON5 = require("json5");
const apps = ["qoder", "qoder-cn"];
const isQoder = app => apps.includes(app);
const slotPattern = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
const reserved = new Set(["qoder", "__proto__", "constructor", "prototype"]);
const object = value => value && typeof value === "object" && !Array.isArray(value);

// JSON5 validates the document and decodes keys. These offsets let us update
// selected leaves in the original text, including files with single quotes
// and unquoted keys that a JSONC writer would reject.
function objectFields(text, start = 0) {
  const lexer = /[\s\uFEFF]+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[{}\[\]:,]|[^\s{}\[\]:,'"/]+/uy;
  lexer.lastIndex = start;
  function token() {
    for (let match; (match = lexer.exec(text));) {
      if (/^\s|^\//.test(match[0])) continue;
      return { text: match[0], start: match.index, end: lexer.lastIndex };
    }
    throw new Error("Invalid Qoder settings document");
  }
  if (token().text !== "{") throw new Error("Qoder settings must be an object");
  const fields = new Map();
  for (;;) {
    const name = token();
    if (name.text === "}") return { fields, end: name.start };
    const key = Object.keys(JSON5.parse(`{${name.text}:0}`))[0];
    if (!key || fields.has(key) || ["__proto__", "constructor", "prototype"].includes(key)) throw new Error("Qoder settings contain a duplicate or reserved key");
    if (token().text !== ":") throw new Error("Invalid Qoder settings property");
    const begin = token();
    let last = begin;
    let depth = ["{", "["].includes(begin.text) ? 1 : 0;
    while (depth) {
      last = token();
      if (["{", "["].includes(last.text)) depth++;
      else if (["}", "]"].includes(last.text)) depth--;
    }
    const delimiter = token();
    fields.set(key, { start: name.start, value: begin.start, end: last.end, comma: delimiter.text === "," ? delimiter.start : null });
    if (delimiter.text === "}") return { fields, end: delimiter.start };
    if (delimiter.text !== ",") throw new Error("Invalid Qoder settings delimiter");
  }
}

function parse(text) {
  const source = String(text || "").trim() || "{}";
  if (Buffer.byteLength(source) > 2 * 1024 * 1024) throw new Error("Qoder settings exceed 2 MiB");
  const doc = JSON5.parse(source);
  if (!object(doc)) throw new Error("Qoder settings must be an object");
  for (const key of ["providers", "model"]) if (doc[key] !== undefined && !object(doc[key])) throw new Error(`Qoder ${key} must be an object`);
  const { fields } = objectFields(source);
  for (const name of ["providers", "model"]) if (fields.has(name)) objectFields(source, fields.get(name).value);
  return doc;
}

function change(text, path, value) {
  const parents = path.slice(0, -1);
  let current = objectFields(text);
  for (const parent of parents) current = objectFields(text, current.fields.get(parent).value);
  const key = path.at(-1), field = current.fields.get(key);
  if (value === undefined) {
    const before = [...current.fields.values()].filter(row => row.start < field.start).at(-1);
    if (field.comma !== null) return text.slice(0, field.start) + text.slice(field.comma + 1);
    if (before) return text.slice(0, before.comma) + text.slice(before.comma + 1, field.start) + text.slice(field.end);
    return text.slice(0, field.start) + text.slice(field.end);
  }
  const indentation = "  ".repeat(path.length);
  const json = JSON.stringify(value, null, 2).replaceAll("\n", `\n${indentation}`);
  if (field) return text.slice(0, field.value) + json + text.slice(field.end);
  const last = [...current.fields.values()].at(-1);
  const property = `\n${indentation}${JSON.stringify(key)}: ${json}\n${"  ".repeat(parents.length)}`;
  if (last?.comma === null) return text.slice(0, last.end) + "," + text.slice(last.end, current.end) + property + text.slice(current.end);
  return text.slice(0, current.end) + property + text.slice(current.end);
}

function serialize(raw, next) {
  let text = raw.trim() ? raw : "{}\n";
  const before = parse(text);
  const diff = (oldValue, newValue, at) => {
    if (JSON.stringify(oldValue) === JSON.stringify(newValue)) return;
    if (object(oldValue) && object(newValue)) {
      for (const key of new Set([...Object.keys(oldValue), ...Object.keys(newValue)])) {
        diff(Object.hasOwn(oldValue, key) ? oldValue[key] : undefined, Object.hasOwn(newValue, key) ? newValue[key] : undefined, [...at, key]);
      }
    } else text = change(text, at, newValue);
  };
  diff(before, next, []);
  parse(text);
  return text;
}

const modelId = provider => typeof provider?.model === "string" && provider.model.trim() ? provider.model : provider?.models?.[0]?.model || "";
function putProvider(doc, slot, provider) {
  const prefix = `${slot}/`;
  const current = typeof doc.model?.name === "string" && doc.model.name.startsWith(prefix) ? doc.model.name.slice(prefix.length) : null;
  if (current !== null && current !== provider.model && !provider.models?.some(row => row.model === current)) {
    doc.model.name = prefix + modelId(provider);
  }
  doc.providers = { ...doc.providers, [slot]: provider };
}

function validateProvider(slot, provider) {
  if (!slotPattern.test(slot) || reserved.has(slot.toLowerCase()) || slot.toLowerCase().startsWith("qoder-official-")) throw new Error("Choose a valid Qoder provider ID");
  if (!object(provider)) throw new Error("Qoder provider must be an object");
  let endpoint;
  try { endpoint = new URL(provider.baseUrl); } catch {}
  if (!endpoint || !["https:", "http:"].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error("Enter a Qoder base URL without credentials, query or fragment");
  if (typeof provider.apiKey !== "string" || /[\x00-\x1f\x7f]/.test(provider.apiKey)) throw new Error("Enter a Qoder API key or a native environment reference");
  for (const [field, allowed] of Object.entries({ type: ["openai-compatible", "alibaba", "aliyun-bailian"], protocol: ["openai", "openai-responses", "anthropic"], authType: ["bearer", "api-key"] })) {
    if (provider[field] != null && !allowed.includes(provider[field])) throw new Error(`Select a supported Qoder ${field}`);
  }
  const models = provider.models ?? [];
  const validId = id => typeof id === "string" && id === id.trim() && id.length > 0 && id.length <= 256 && !/[\x00-\x1f\x7f]/.test(id);
  if (!validId(modelId(provider)) || !Array.isArray(models) || models.length > 256 || models.some(row => !validId(row?.model)) || new Set(models.map(row => row.model)).size !== models.length) throw new Error("Add valid, unique Qoder model IDs");
  for (const model of models) for (const key of ["contextWindow", "maxOutputTokens"]) {
    if (model[key] != null && (!Number.isSafeInteger(model[key]) || model[key] <= 0)) throw new Error("Qoder model limits must be positive integers");
  }
}

module.exports = { apps, isQoder, parse, serialize, modelId, slotPattern, validateProvider, putProvider };
