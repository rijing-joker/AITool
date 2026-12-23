"use strict";
// Command Code's Provider API serves GOAT, Pro and Max through
// /v1/chat/completions, /v1/responses and /v1/messages only with one stable
// conversation id per conversation. Since 2026-12-23 00:00 UTC a request
// without one fails with 400 session_id_required and is not charged
// (https://commandcode.ai/docs/provider#session-id). AiTool meets that in
// three places: a core rule for proxied traffic, a private value for the
// isolated cores of fixed-task checks, and a fresh id for direct probes.
const crypto = require("node:crypto");

const HEADER = "CommandCode-Session-Id";
const ERROR_CODE = "session_id_required";
const HOST = "api.commandcode.ai";
const MAX_ID_LENGTH = 256;
// Key families that can point at Command Code: its OpenAI, Anthropic and
// Responses planes. openai-compatibility carries headers on the group alone.
// Claude and Codex inherit the group map unless a key supplies its own map.
const FAMILIES = ["openai-compatibility", "claude", "codex"];
// The core drops client headers it does not know, so an agent's own session
// header never reaches Command Code through the proxy. This rule makes the
// core send the conversation identity it derived from the client's session
// headers or body instead. Dynamic header values arrived in core 8.1.8;
// older builds would send the literal text and file every conversation under
// one shared id, so the rule is written only for cores that understand it.
const CORE_RULE = "$CPA-SESSION-ID";
const CORE_MIN_VERSION = [8, 1, 8];

function isCommandCodeUrl(value) {
  let url;
  try { url = new URL(String(value ?? "").trim()); } catch { return false; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  const host = url.hostname.toLowerCase();
  return host === HOST || host.endsWith(`.${HOST}`);
}

// 1-256 printable ASCII. The literal words are what an unset variable sends.
function validSessionId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_ID_LENGTH
    && /^[\x20-\x7e]+$/.test(value) && !["null", "undefined"].includes(value.trim());
}

function newSessionId() {
  return crypto.randomUUID();
}

// Header names are case-insensitive; underscores are read as the same name so
// an operator's own spelling is respected rather than duplicated.
const canonicalName = name => String(name).toLowerCase().replace(/_/g, "-");

function headerValue(headers, name = HEADER) {
  if (!headers || typeof headers !== "object" || Array.isArray(headers)) return null;
  const key = Object.keys(headers).find(candidate => canonicalName(candidate) === canonicalName(name));
  return key ? String(headers[key]) : null;
}

function withoutHeader(headers, name = HEADER) {
  const source = headers && typeof headers === "object" && !Array.isArray(headers) ? headers : {};
  const rest = Object.fromEntries(Object.entries(source).filter(([key]) => canonicalName(key) !== canonicalName(name)));
  return Object.keys(rest).length ? rest : undefined;
}

// Direct requests carry a plain id, one per conversation.
function withSessionHeader(headers, sessionId = newSessionId()) {
  if (!validSessionId(sessionId)) throw new TypeError("Command Code session id must be 1-256 printable ASCII characters");
  return { ...withoutHeader(headers), [HEADER]: sessionId };
}

function groupBaseUrl(group) {
  if (!group || typeof group !== "object" || Array.isArray(group)) return null;
  const value = group["base-url"] ?? group.baseUrl ?? group.base_url;
  return typeof value === "string" ? value : null;
}

// Set defaults at the level that owns the effective headers. Creating a map
// on an inheriting key would hide all current and future group headers.
function groupWithRule(family, group) {
  if (!isCommandCodeUrl(groupBaseUrl(group))) return null;
  const groupOnly = family === "openai-compatibility";
  let inherits = groupOnly, changed = false;
  let keys = group.keys;
  if (!groupOnly && Array.isArray(keys)) {
    keys = keys.map(key => {
      if (!key || typeof key !== "object") return key;
      if (key.headers == null) {
        inherits = true;
        return key;
      }
      if (headerValue(key.headers) != null) return key;
      changed = true;
      return { ...key, headers: { ...key.headers, [HEADER]: CORE_RULE } };
    });
  }
  const addDefault = inherits && headerValue(group.headers) == null;
  if (!addDefault && !changed) return null;
  return {
    ...group,
    ...(addDefault ? { headers: { ...group.headers, [HEADER]: CORE_RULE } } : {}),
    ...(changed ? { keys } : {}),
  };
}

// `value` is the body of a write to config/api-keys/<family>: the whole
// family (an array of groups) or a single group.
function withGroupRules(family, value) {
  if (Array.isArray(value)) {
    let changed = 0;
    const groups = value.map(group => {
      const next = groupWithRule(family, group);
      if (!next) return group;
      changed++;
      return next;
    });
    return changed ? { value: groups, changed } : { value, changed: 0 };
  }
  const next = groupWithRule(family, value);
  return next ? { value: next, changed: 1 } : { value, changed: 0 };
}

// An unknown version never qualifies: the cost of skipping the rule is a
// refused request, while the cost of writing it on an old core is every
// conversation silently sharing one id.
function coreSupportsRule(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(version ?? "").trim());
  if (!match) return false;
  for (let index = 0; index < CORE_MIN_VERSION.length; index++) {
    const part = Number(match[index + 1]);
    if (part !== CORE_MIN_VERSION[index]) return part > CORE_MIN_VERSION[index];
  }
  return true;
}

// Brings existing Command Code upstreams under the rule once the core is up.
// Reads and writes go through the v8 API with ETag/If-Match, so the rest of
// config.yaml keeps its formatting and a moved revision is left for the next
// start rather than overwritten.
async function reconcileCore({ request = require("./proxy/management").request } = {}) {
  let supported = false, changed = 0;
  for (const family of FAMILIES) {
    const route = `/v8/management/config/api-keys/${family}`;
    const read = await request("GET", route, { timeoutMs: 10_000 });
    // The core that answers decides: it may differ from the installed binary.
    if (!coreSupportsRule(read.serverVersion)) continue;
    supported = true;
    // A family the config never used is reported as missing.
    if (!read.ok || !/^"[^"\r\n]+"$/.test(read.etag || "")) continue;
    const next = withGroupRules(family, read.data);
    if (!next.changed) continue;
    const write = await request("PUT", route, { body: next.value, ifMatch: read.etag, timeoutMs: 15_000 });
    if (write.ok) changed += next.changed;
  }
  return { supported, changed };
}

// An isolated core serves one check job, so the conversation id is a plain
// value there and the job's calls share it. The dynamic rule is removed so
// the two can never disagree, and no particular core version is required.
function withStaticSession(family, group, sessionId) {
  if (!validSessionId(sessionId) || !isCommandCodeUrl(groupBaseUrl(group))) return group;
  const base = { ...group, headers: withoutHeader(group.headers) };
  if (family === "openai-compatibility") return { ...base, headers: withSessionHeader(base.headers, sessionId) };
  return { ...base, keys: (Array.isArray(group.keys) ? group.keys : []).map(key => key && typeof key === "object"
    ? { ...key, headers: withSessionHeader(key.headers ?? group.headers, sessionId) } : key) };
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

// The error is `{ error: { type: "invalid_request_error", code: "session_id_required" } }`
// on the OpenAI planes and wrapped in `{ type: "error" }` on /v1/messages.
function isSessionRequired(status, body) {
  const parsed = typeof body === "string" ? parseJson(body) : body;
  if (!parsed || typeof parsed !== "object") return false;
  const error = parsed.error && typeof parsed.error === "object" ? parsed.error : parsed;
  return error.code === ERROR_CODE || error.type === ERROR_CODE
    || (Number(status) === 400 && String(error.message ?? "").includes(ERROR_CODE));
}

module.exports = {
  HEADER,
  ERROR_CODE,
  CORE_RULE,
  CORE_MIN_VERSION,
  FAMILIES,
  isCommandCodeUrl,
  validSessionId,
  newSessionId,
  headerValue,
  withSessionHeader,
  groupWithRule,
  withGroupRules,
  coreSupportsRule,
  reconcileCore,
  withStaticSession,
  isSessionRequired,
};
