"use strict";

// Model-scoped quota windows follow Magpie ab245088a (MIT). Each card maps
// one provider-owned response, whose body is never persisted or returned.
const PATH_SEGMENT = /^[\w-]{1,80}$/;
const forbidden = new Set(["__proto__", "constructor", "prototype"]);
const MAX_GROUPS = 12;

function fieldPath(value, required) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text && !required) return "";
  const parts = text.split(".");
  if (parts.length > 10 || !parts.every(part => PATH_SEGMENT.test(part) && !forbidden.has(part))) {
    throw new Error("Quota groups require valid dot-separated JSON fields");
  }
  return text;
}

function normalize(config) {
  if (config == null) return null;
  const path = typeof config.path === "string" ? config.path.trim() : "";
  if (!/^\/(?!\/)[^\\\s#]*$/.test(path) || path.length > 512 || /[\x00-\x1f\x7f]/.test(path)) {
    throw new Error("Enter a quota endpoint path on the provider's origin");
  }
  if (!Array.isArray(config.groups) || !config.groups.length || config.groups.length > MAX_GROUPS) {
    throw new Error("Configure between 1 and 12 quota groups");
  }
  const labels = new Set();
  const groups = config.groups.map(group => {
    const label = typeof group?.label === "string" ? group.label.trim() : "";
    if (!label || label.length > 80 || /[\x00-\x1f\x7f]/.test(label) || labels.has(label)) throw new Error("Use a unique name for each quota group");
    labels.add(label);
    const models = [...new Set((Array.isArray(group.models) ? group.models : String(group.models ?? "").split(","))
      .map(value => typeof value === "string" ? value.trim() : "").filter(Boolean))];
    if (models.length > 40 || models.some(model => model.length > 256 || /[\x00-\x1f\x7f]/.test(model))) throw new Error("Invalid quota group model list");
    const rawLimit = group.limit;
    const limit = typeof rawLimit === "number" || /^\d+(?:\.\d+)?$/.test(String(rawLimit ?? "").trim())
      ? Number(rawLimit) : fieldPath(rawLimit, true);
    if (typeof limit === "number" && (!Number.isFinite(limit) || limit <= 0)) throw new Error("A fixed quota limit must be positive");
    return { label, models, usedPath: fieldPath(group.usedPath, true), limit, resetPath: fieldPath(group.resetPath, false) };
  });
  return { path, groups };
}

function endpoint(baseUrl, path) {
  const base = new URL(baseUrl);
  const url = new URL(path, base);
  if (url.origin !== base.origin || !["http:", "https:"].includes(base.protocol) || base.username || base.password) {
    throw new Error("Quota endpoint must share the provider's origin");
  }
  return url.href;
}

function get(body, path) {
  return path.split(".").reduce((value, part) => value && typeof value === "object" && Object.hasOwn(value, part) ? value[part] : undefined, body);
}

function amount(value) {
  const number = typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : value;
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function read(body, groups) {
  return groups.map(group => {
    const used = amount(get(body, group.usedPath));
    const limit = typeof group.limit === "number" ? group.limit : amount(get(body, group.limit));
    const reset = group.resetPath ? get(body, group.resetPath) : null;
    const parsedReset = typeof reset === "string" ? Date.parse(reset) : NaN;
    return { label: group.label, models: group.models, used, limit,
      resetAt: Number.isFinite(parsedReset) ? new Date(parsedReset).toISOString() : null };
  });
}

async function readBody(response) {
  if (!response.body) return response.json();
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 512 * 1024) throw new Error("Quota response exceeds 512 KiB");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

module.exports = { normalize, endpoint, read, readBody };
