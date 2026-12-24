"use strict";

// EasyCLIProxyAPI v0.3.73/main v8 settings, adapted to the Node conditional writer.
const aliases = {
  "proxy-url": "requests.proxy-url",
  "routing.retry.streaming-bootstrap-retries": "requests.streaming.bootstrap-retries",
  debug: "observability.logs.debug",
  "logging-to-file": "observability.logs.logging-to-file",
};
const definitions = {};
function add(type, paths, options = {}) {
  for (const path of paths.split(" ")) definitions[path] = { type, ...options };
}
add("boolean", "routing.session-affinity routing.session-affinity-subagents routing.force-model-prefix routing.cooldown.disable-cooling routing.cooldown.save-cooldown-status observability.logs.debug observability.logs.logging-to-file observability.usage.usage-statistics-enabled client.codex.enable-apply-patch client.codex.optimize-multi-agent-v2 client.codex.web-search-result-cache.enabled requests.passthrough-headers requests.streaming.send-keepalive-before-ft server.response-compression.enabled upstream.codex.upstream-request-compression upstream.codex.websocket-compression upstream.codex.response-steering upstream.codex.disable-codex-cloaking upstream.codex.stream-bootstrap-buffering upstream.codex.orphan-delegation-compatibility upstream.codex.model-level-cooling upstream.claude.tool-search upstream.claude.model-level-cooling upstream.claude.disable-claude-cloak-mode upstream.claude.disable-cloaking-model-list upstream.claude.header-defaults.stabilize-device-profile upstream.xai.inject-x-search");
add("integer", "routing.retry.request-retry routing.retry.max-retry-credentials routing.retry.max-retry-interval requests.streaming.bootstrap-retries requests.tls-handshake-timeout-seconds server.response-compression.min-bytes server.max-request-body-bytes client.codex.web-search-result-cache.limit upstream.codex.upstream-request-compression-min-bytes upstream.claude.session-date-pin-days oauth.auth-auto-refresh-workers", { min: 0, max: 2147483647 });
add("integer", "requests.streaming.keepalive-seconds requests.nonstream-keepalive-interval", { min: -2147483648, max: 2147483647 });
add("integer", "routing.cooldown.transient-error-cooldown-seconds", { min: -1, max: 2147483647 });
add("integer", "server.port", { min: 1, max: 65535, restart: true });
add("integer", "server.shutdown-timeout", { min: 0, max: 120 });
add("integer", "observability.usage.redis-usage-queue-retention-seconds", { min: 1, max: 3600 });
add("string", "server.host", { restart: true });
add("string", "requests.proxy-url");
add("string", "upstream.claude.header-defaults.user-agent upstream.claude.header-defaults.package-version upstream.claude.header-defaults.runtime-version upstream.claude.header-defaults.os upstream.claude.header-defaults.arch upstream.claude.header-defaults.timeout upstream.claude.header-defaults.timezone");
add("duration", "routing.session-affinity-ttl");
add("duration", "upstream.codex.stream-bootstrap-timeout", { disabled: true });
add("duration", "client.codex.web-search-result-cache.ttl", { seconds: true });
add("enum", "routing.strategy", { choices: ["round-robin", "fill-first"] });
add("enum", "routing.session-affinity-rebind-on", { choices: ["any", "quota", "never"] });
add("boolean", "upstream.claude.server-side-fallback");
add("strings", "upstream.claude.header-defaults.native-entrypoints");

function validDuration(value, { seconds = false, disabled = false } = {}) {
  if (typeof value !== "string" || value.length > 128) return false;
  if (disabled && ["0", "0s", "none", "unlimited", "disabled", "off", "never"].includes(value.toLowerCase())) return true;
  if (seconds && /^\d+$/.test(value)) return Number.isSafeInteger(Number(value)) && Number(value) > 0 && Number(value) <= 9223372036;
  const units = { ns: 1, us: 1000, "µs": 1000, "μs": 1000, ms: 1e6, s: 1e9, m: 6e10, h: 3.6e12 };
  const parts = value.matchAll(/(\d+(?:\.\d*)?|\.\d+)(ns|us|µs|μs|ms|s|m|h)/g);
  let end = 0, total = 0;
  for (const part of parts) {
    if (part.index !== end) return false;
    end += part[0].length; total += Number(part[1]) * units[part[2]];
  }
  return end === value.length && end > 0 && total >= 1 && total <= 9223372036854775807;
}
function get(doc, path) { return path.split(".").reduce((node, key) => node && typeof node === "object" ? node[key] : undefined, doc); }
function set(doc, path, value) {
  const parts = path.split("."); let node = doc;
  for (const key of parts.slice(0, -1)) {
    if (!node[key] || typeof node[key] !== "object" || Array.isArray(node[key])) {
      if (value === null) return;
      node[key] = {};
    }
    node = node[key];
  }
  if (value === null) delete node[parts.at(-1)]; else node[parts.at(-1)] = value;
}
function readFields(doc) {
  const out = {};
  for (const path of Object.keys(definitions)) {
    const old = Object.keys(aliases).find(key => aliases[key] === path);
    out[path] = get(doc, path) ?? (old ? get(doc, old) : undefined);
  }
  // Older dashboards can finish an in-flight edit after the server upgrades.
  for (const [old, path] of Object.entries(aliases)) out[old] = out[path];
  return out;
}
function invalid(path) { return Object.assign(new Error(`Invalid config field: ${path}`), { code: "PROXY_CONFIG_FIELD_INVALID", field: path, statusCode: 400 }); }
function normalize(path, supplied) {
  if (!Object.hasOwn(definitions, path)) throw invalid(path);
  const spec = definitions[path];
  if (supplied === null) return null;
  let value = supplied;
  if (["string", "duration", "enum"].includes(spec.type)) {
    if (typeof value !== "string" || value.length > 4096 || /[\x00-\x1f\x7f]/.test(value)) throw invalid(path);
    value = value.trim();
  }
  if (spec.type === "boolean" && typeof value !== "boolean") throw invalid(path);
  if (spec.type === "integer" && (!Number.isSafeInteger(value) || value < spec.min || value > spec.max)) throw invalid(path);
  if (spec.type === "duration" && !validDuration(value, spec)) throw invalid(path);
  if (spec.type === "enum" && !spec.choices.includes(value)) throw invalid(path);
  if (spec.type === "strings") {
    if (!Array.isArray(value) || value.length > 64 || value.some(item => typeof item !== "string" || item.length > 128 || /[\x00-\x1f\x7f]/.test(item))) throw invalid(path);
    value = [...new Set(value.map(item => item.trim().toLowerCase()).filter(Boolean))];
  }
  if (path === "server.host" && (!value || /[\s/]/.test(value))) throw invalid(path);
  if (path === "requests.proxy-url" && value && value !== "direct") {
    let url; try { url = new URL(value); } catch { throw invalid(path); }
    if (!["http:", "https:", "socks5:", "socks5h:"].includes(url.protocol) || !url.hostname) throw invalid(path);
  }
  return value;
}
function applyPatch(doc, fields) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields) || Object.keys(fields).length > 128) throw invalid("fields");
  const values = new Map();
  for (const [key, supplied] of Object.entries(fields)) {
    const path = Object.hasOwn(aliases, key) ? aliases[key] : key, value = normalize(path, supplied);
    if (values.has(path) && JSON.stringify(values.get(path)) !== JSON.stringify(value)) throw invalid(path);
    values.set(path, value);
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw invalid("config");
  const next = structuredClone(doc);
  for (const [path, value] of values) {
    for (const [old, target] of Object.entries(aliases)) if (target === path) set(next, old, null);
    set(next, path, value);
  }
  return next;
}

// v8 PATCH recursively merges objects, retains null and replaces lists. A
// reset therefore needs DELETE. Do those first and keep their old values
// for a single conditional rollback if a later operation fails. No full
// document is ever sent back or replayed against a newer external revision.
async function saveFields(request, snapshot, fields) {
  const current = snapshot.data;
  const next = applyPatch(current, fields);
  const before = readFields(current), after = readFields(next);
  const patch = {}, removals = [], patchKeys = [];
  for (const key of Object.keys(definitions)) {
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
    if (after[key] === undefined) removals.push(key);
    else { set(patch, key, after[key]); patchKeys.push(key); }
  }

  const route = "/v8/management/config";
  const strong = etag => typeof etag === "string" && /^"[^"\r\n]+"$/.test(etag);
  let etag = snapshot.etag;
  const conflict = () => ({ ok: false, status: 412, error: "PROXY_CONFIG_CONFLICT" });
  // Only confirmed server-side steps belong here. PATCH cannot delete newly
  // added fields (null is retained), so restore prior values and DELETE new ones.
  const touched = new Map();
  function record(keys) {
    for (const key of keys) {
      if (!touched.has(key)) touched.set(key, { existed: before[key] !== undefined, value: before[key] });
    }
  }
  async function freshEtag() {
    if (strong(etag)) return true;
    const latest = await request("GET", route, {});
    if (!latest.ok || !strong(latest.etag)) return false;
    etag = latest.etag;
    return true;
  }
  async function restore() {
    if (!touched.size) return true;
    const undo = {}, added = [];
    for (const [key, entry] of touched) {
      if (entry.existed) set(undo, key, entry.value);
      else added.push(key);
    }
    if (Object.keys(undo).length) {
      if (!(await freshEtag())) return false;
      const rollback = await request("PATCH", route, { body: undo, ifMatch: etag });
      if (!rollback.ok) return false;
      etag = rollback.etag;
    }
    for (const key of added) {
      if (!(await freshEtag())) return false;
      const rollback = await request("DELETE", route + "/" + key.replaceAll(".", "/"), { ifMatch: etag });
      if (!rollback.ok) return false;
      etag = rollback.etag;
    }
    return true;
  }
  async function write(method, suffix, body, keys) {
    if (!strong(etag)) return conflict();
    const result = await request(method, route + suffix, { ifMatch: etag, ...(body ? { body } : {}) });
    if (!result.ok) {
      if (!(await restore())) return conflict();
      // A successful rollback can still change the file's byte revision.
      return { ...result, etag: strong(etag) ? etag : result.etag };
    }
    etag = result.etag;
    if (strong(etag)) {
      record(keys);
      return null;
    }
    // Server confirmed the write, but without a strong revision we cannot chain
    // further writes. Read a fresh revision and undo this step as well.
    record(keys);
    if (!(await restore())) return conflict();
    return { ...conflict(), etag: strong(etag) ? etag : undefined };
  }
  for (const key of removals) {
    const failed = await write("DELETE", "/" + key.replaceAll(".", "/"), undefined, [key]);
    if (failed) return failed;
  }
  if (Object.keys(patch).length) {
    const failed = await write("PATCH", "", patch, patchKeys);
    if (failed) return failed;
  }
  return { ok: true, etag, fields: after };
}
module.exports = { saveFields, definitions, aliases, validDuration, readFields, applyPatch };
