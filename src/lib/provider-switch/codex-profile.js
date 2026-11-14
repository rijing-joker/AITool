"use strict";
// Keep the selected native profile active, changing only its route overrides.
// The private login stash carries the receipt through switches and restarts.
const { parse } = require("smol-toml");
const { isDeepStrictEqual: equal } = require("node:util");
const toml = require("./toml");
const ROUTE_KEYS = ["model_provider", "model", "review_model", "model_reasoning_effort", "plan_mode_reasoning_effort", "model_catalog_json"];
const AUTH_KEYS = ["forced_login_method", "cli_auth_credentials_store"];
const read = (doc, parts) => parts.reduce((node, key) => node?.[key], doc);
const snapshot = value => value === undefined ? { exists: false } : { exists: true, value };
const valueOf = item => item.exists ? item.value : undefined;
function validate(receipt) {
  if (receipt == null) return null;
  if (receipt.version !== 1 || !Array.isArray(receipt.entries) || receipt.entries.length > 512) throw new Error("Codex profile recovery state is unreadable");
  const seen = new Set();
  for (const entry of receipt.entries) {
    const p = entry.path;
    if (!Array.isArray(p) || !((p.length === 1 && AUTH_KEYS.includes(p[0])) ||
      (p.length === 3 && p[0] === "profiles" && typeof p[1] === "string" && p[1].length <= 256 && [...ROUTE_KEYS, ...AUTH_KEYS].includes(p[2]))) ||
      ![entry.before, entry.after].every(v => v && typeof v.exists === "boolean" && (!v.exists || ["string", "boolean", "number"].includes(typeof v.value)))) throw new Error("Invalid Codex profile recovery field");
    const key = JSON.stringify(p);
    if (seen.has(key)) throw new Error("Duplicate Codex profile recovery field");
    seen.add(key);
  }
  return structuredClone(receipt);
}
function write(text, parts, value) {
  return parts.length === 1
    ? value === undefined ? toml.removeTopLevelKey(text, parts[0]) : toml.setTopLevelKey(text, parts[0], value)
    : toml.setTableValue(text, parts.slice(0, -1).map(key => JSON.stringify(key)).join("."), parts.at(-1), value);
}
function project({ before, after, official, receipt, ownedKeys = [] }) {
  const saved = validate(receipt) || { version: 1, entries: [] };
  const original = parse(before || "");
  let text = after;
  if (official) {
    for (const entry of saved.entries) {
      // A failed earlier write still equals before; outside edits equal neither.
      if (equal(snapshot(read(original, entry.path)), entry.after)) text = write(text, entry.path, valueOf(entry.before));
    }
    return { text, receipt: null };
  }
  const set = (parts, value) => {
    const current = snapshot(read(original, parts)), next = snapshot(value);
    const key = JSON.stringify(parts), existing = saved.entries.find(row => JSON.stringify(row.path) === key);
    if (equal(current, next)) return;
    if (existing) {
      if (!equal(current, existing.after) && !equal(current, existing.before)) existing.before = current;
      existing.after = next;
    } else saved.entries.push({ path: parts, before: current, after: next });
    text = write(text, parts, value);
  };
  for (const key of AUTH_KEYS) if (Object.hasOwn(original, key)) set([key], key === "forced_login_method" ? "api" : "file");
  const profile = original.profile;
  if (profile != null && profile !== "") {
    if (typeof profile !== "string" || profile.length > 256 || !original.profiles || !Object.hasOwn(original.profiles, profile) || !original.profiles[profile] || typeof original.profiles[profile] !== "object" || Array.isArray(original.profiles[profile])) throw new Error("The selected Codex profile is missing or invalid");
    const root = parse(text || "");
    for (const key of ROUTE_KEYS) {
      const parts = ["profiles", profile, key];
      const existing = saved.entries.find(row => equal(row.path, parts));
      if (Object.hasOwn(original.profiles[profile], key) || existing) {
        if (ownedKeys.includes(key)) set(parts, root[key]);
        else if (existing && equal(snapshot(read(original, parts)), existing.after)) set(parts, valueOf(existing.before));
      }
    }
    for (const key of AUTH_KEYS) if (Object.hasOwn(original.profiles[profile], key)) set(["profiles", profile, key], key === "forced_login_method" ? "api" : "file");
  }
  validate(saved);
  return { text, receipt: saved.entries.length ? saved : null };
}
module.exports = { project, validate };
