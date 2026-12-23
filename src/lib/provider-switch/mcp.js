const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const YAML = require("yaml");
const { parse: tomlParse } = require("smol-toml");
const { readJson, updateJsonLocked, withFileLock, ensureDir, writeFileAtomic, chmod600IfPossible } = require("../fs");
const paths = require("./paths");
const toml = require("./toml");
const backup = require("./backup");
const envrefs = require("./mcp-envrefs");
const toolRules = require("./mcp-tool-rules");

// MCP server management, ported from cc-switch's mcp module (services/mcp.rs
// + mcp/*.rs). One SSOT list of server specs (mcp-servers.json) is projected
// into each tool's native MCP config:
//
//   claude     ~/.claude.json                 top-level `mcpServers` map
//   codex      ~/.codex/config.toml           [mcp_servers.<id>] tables
//   gemini     ~/.gemini/settings.json        `mcpServers` map
//   grokbuild  ~/.grok/config.toml            [mcp_servers.<id>] tables
//   opencode   ~/.config/opencode/opencode.json  `mcp` map (local/remote shape)
//   hermes     ~/.hermes/config.yaml          `mcp_servers` map
//   mcode      ~/.minimax/mcp.json            `mcpServers` map with per-entry
//                                             `enabled` flags (MiniMax's own
//                                             format — pre-existing unmanaged
//                                             entries are never removed by
//                                             projections, only by explicit
//                                             disable/delete)
//   pi         ~/.pi/agent/mcp.json           `mcpServers` map (Pi 1.0+ built-in
//                                             MCP, cc-switch #7862) with
//                                             per-entry `enabled` flags; writes
//                                             replace transport fields only and
//                                             a disable just marks
//                                             `enabled: false`, so Pi-owned
//                                             settings (timeout, exposure,
//                                             oauth, …) survive round-trips
//
// OpenClaw 2026.10.10 uses mcp.servers with native transport names;
// owned entries retain recovery receipts and remain direct when Hub is on.
//
// Codex's `[mcp_servers.*]` entries deliberately never get a `type` key —
// Codex infers the transport from `command` (stdio) vs `url` (streamable
// HTTP) and warns on unknown fields since 0.158 (cc-switch #7735). The SSOT
// spec keeps `type` so one spec serves every app. Transport-only fields of
// the other transport (url/headers vs command/args/env) are dropped on the
// TOML projection so a spec that carries both never writes a mixed entry
// (cc-switch 27e5282). Projection failures are collected per server, never
// abort the batch — live files are independent, and the caller sees every
// failure aggregated (cc-switch 81c0ff2).

const MCP_APPS = ["claude", "codex", "gemini", "agy", "grokbuild", "opencode", "hermes", "mcode", "pi", "kimi", "dsh", "omp", "openclaw"];

// The unified spec allows stdio/http/sse. Transport resolution follows
// cc-switch's spec_transport_type: an explicit type wins, and a spec with a
// url but no command is http (url-only entries are a real-world shape).
function validateServerSpec(spec) {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    throw new Error("MCP server spec must be an object");
  }
  const type = specTransportType(spec);
  if (type !== "stdio" && type !== "http" && type !== "sse") {
    throw new Error("MCP server type must be 'stdio', 'http' or 'sse' (or omit it for stdio)");
  }
  if (type === "stdio" && !String(spec.command || "").trim()) {
    throw new Error("stdio MCP server requires a command");
  }
  if ((type === "http" || type === "sse") && !String(spec.url || "").trim()) {
    throw new Error(`${type} MCP server requires a url`);
  }
  if (spec.args !== undefined && (!Array.isArray(spec.args) || spec.args.some(arg => typeof arg !== "string"))) throw new Error("MCP args must be a list of strings");
  const validName = value => typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
  if (spec.env_vars !== undefined && (!Array.isArray(spec.env_vars) || spec.env_vars.some(value => !validName(value)))) throw new Error("MCP env_vars must be a list of environment variable names");
  if (spec.bearer_token_env_var !== undefined && !validName(spec.bearer_token_env_var)) throw new Error("MCP bearer_token_env_var must be an environment variable name");
  for (const key of ["env", "headers", "env_http_headers"]) {
    if (spec[key] !== undefined && (!spec[key] || typeof spec[key] !== "object" || Array.isArray(spec[key]) || Object.values(spec[key]).some(value => typeof value !== "string"))) {
      throw new Error(`MCP ${key} must be a string map`);
    }
  }
  if (spec.env_http_headers && Object.values(spec.env_http_headers).some(value => !validName(value))) throw new Error("MCP env_http_headers must contain environment variable names");
  return spec;
}

// cc-switch spec_transport_type: an explicit type wins; a spec that carries a
// url but no command is HTTP even when type is absent or "stdio".
function specTransportType(spec) {
  const has = (key) => typeof spec?.[key] === "string" && spec[key].trim() !== "";
  const explicit = typeof spec?.type === "string" ? spec.type : null;
  if ((explicit === null || explicit === "stdio") && !has("command") && has("url")) return "http";
  return explicit || "stdio";
}

// ---------------------------------------------------------------------------
// SSOT store (mcp-servers.json)
// ---------------------------------------------------------------------------

function emptyStore() {
  return { version: 1, servers: [] };
}

function normalizeStore(current) {
  const store = current && Array.isArray(current.servers) ? current : emptyStore();
  const servers = store.servers.filter((s) => s && typeof s === "object" && typeof s.id === "string");
  return { version: 1, servers };
}

function defaultApps() {
  const apps = {};
  for (const app of MCP_APPS) apps[app] = false;
  return apps;
}

function normalizeApps(value) {
  const apps = defaultApps();
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const app of MCP_APPS) apps[app] = value[app] === true;
  }
  return apps;
}

function sanitizeServerId(id) {
  const trimmed = String(id || "").trim();
  if (!trimmed) throw new Error("MCP server id is required");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(trimmed)) {
    throw new Error("MCP server id may only contain letters, digits, '_' and '-' (max 64)");
  }
  return trimmed;
}

function sanitizeSpec(spec) {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    throw new Error("MCP server spec must be an object");
  }
  if (JSON.stringify(spec).length > 16 * 1024) throw new Error("MCP server spec is too large");
  const clone = JSON.parse(JSON.stringify(spec));
  validateServerSpec(clone);
  return clone;
}

function sanitizeServerInput(input) {
  if (!input || typeof input !== "object") throw new Error("MCP server payload required");
  const id = sanitizeServerId(input.id);
  if (input.hubMode != null && !["shared", "direct"].includes(input.hubMode)) throw new Error("MCP Hub mode must be shared or direct");
  const name = String(input.name || id).trim().slice(0, 100) || id;
  return {
    id,
    name,
    server: sanitizeSpec(input.server),
    hubMode: input.hubMode || "shared",
    ...(input.toolDefaults !== undefined ? { toolDefaults: require("./mcp-tool-defaults").clean(input.toolDefaults) } : {}),
    apps: normalizeApps(input.apps),
    description: String(input.description || "").slice(0, 500),
    homepage: String(input.homepage || "").slice(0, 300),
    docs: String(input.docs || "").slice(0, 300),
    tags: Array.isArray(input.tags) ? input.tags.map((tag) => String(tag).trim().slice(0, 32)).filter(Boolean).slice(0, 12) : [],
    ...(input.disabledTools ? { disabledTools: Object.fromEntries(MCP_APPS.filter(app => input.disabledTools?.[app] != null).map(app => {
      const tools = input.disabledTools[app];
      if (!Array.isArray(tools) || tools.length > 512 || tools.some(tool => typeof tool !== "string" || !tool || tool.length > 128 || /[\x00-\x1f]/.test(tool))) throw new Error("Invalid disabled MCP tool list");
      return [app, [...new Set(tools)]];
    })) } : {}),
  };
}

async function readMcpStore() {
  const store = await readJson(paths.mcpStorePath());
  return normalizeStore(store);
}

async function mutateMcpStore(update) {
  await ensureDir(path.dirname(paths.mcpStorePath()));
  return updateJsonLocked(paths.mcpStorePath(), (current) => {
    const store = normalizeStore(current);
    const next = update(store);
    return next === undefined ? store : normalizeStore(next);
  });
}

async function listServers() {
  return (await readMcpStore()).servers;
}

// Insertion-ordered upsert (cc-switch keeps an IndexMap; the array order is
// this port's insertion order).
async function saveServer(clean, { createdAt }) {
  await mutateMcpStore((store) => {
    const index = store.servers.findIndex((s) => s.id === clean.id);
    const now = new Date().toISOString();
    if (index === -1) {
      store.servers.push({ ...clean, createdAt: createdAt || now, updatedAt: now });
    } else {
      const existing = store.servers[index];
      store.servers[index] = { ...existing, ...clean, createdAt: existing.createdAt, updatedAt: now };
    }
    return store;
  });
}

// ---------------------------------------------------------------------------
// Live-file helpers
// ---------------------------------------------------------------------------

async function readText(filePath) {
  try {
    return await fsp.readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

// Read a JSON document, returning {} when missing. Throws on corrupt JSON —
// projections must not blind-overwrite a file they cannot parse.
async function readJsonDoc(filePath) {
  const text = await readText(filePath);
  if (text === null || text.trim() === "") return {};
  return JSON.parse(text);
}

async function writeOwnedFile(app, filePath, content) {
  await backup.createBackup(app, filePath);
  await ensureDir(path.dirname(filePath));
  await writeFileAtomic(filePath, content, { mode: 0o600, followSymlinks: true });
  await chmod600IfPossible(filePath);
}

async function updateJsonFile(app, filePath, mutate) {
  const doc = await readJsonDoc(filePath);
  const result = mutate(doc);
  await writeOwnedFile(app, filePath, `${JSON.stringify(doc, null, 2)}\n`);
  return result;
}

async function updateYamlFile(app, filePath, mutate) {
  const text = await readText(filePath);
  const doc = (text === null || text.trim() === "") ? {} : YAML.parse(text);
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
    throw new Error(`Unexpected YAML structure in ${filePath}`);
  }
  const result = mutate(doc);
  await writeOwnedFile(app, filePath, YAML.stringify(doc));
  return result;
}

function jsonMapGet(doc, key) {
  const map = doc[key];
  return map && typeof map === "object" && !Array.isArray(map) ? map : null;
}

async function upsertJsonMap(app, filePath, mapKey, id, value) {
  await updateJsonFile(app, filePath, (doc) => {
    const map = jsonMapGet(doc, mapKey);
    if (map) map[id] = value;
    else doc[mapKey] = { [id]: value };
  });
}

async function removeFromJsonMap(app, filePath, mapKey, id) {
  await updateJsonFile(app, filePath, (doc) => {
    const map = jsonMapGet(doc, mapKey);
    if (map && Object.prototype.hasOwnProperty.call(map, id)) delete map[id];
  });
}

// ---------------------------------------------------------------------------
// Per-app spec conversions
// ---------------------------------------------------------------------------

// OpenCode: stdio → {type:"local", command:[cmd, ...args], environment?},
// http/sse → {type:"remote", url, headers?}; always enabled:true. Transport
// comes from specTransportType, so a url-only spec becomes a remote entry
// rather than a local one with an empty command.
function toOpencodeSpec(spec) {
  const type = specTransportType(spec);
  if (type === "stdio") {
    const out = { type: "local", command: [String(spec.command || "")] };
    for (const arg of Array.isArray(spec.args) ? spec.args : []) out.command.push(arg);
    if (spec.env && typeof spec.env === "object" && !Array.isArray(spec.env) && Object.keys(spec.env).length) {
      out.environment = spec.env;
    }
    out.enabled = true;
    return out;
  }
  if (type === "http" || type === "sse") {
    const out = { type: "remote", url: String(spec.url || "") };
    if (spec.headers && typeof spec.headers === "object" && !Array.isArray(spec.headers) && Object.keys(spec.headers).length) {
      out.headers = spec.headers;
    }
    out.enabled = true;
    return out;
  }
  throw new Error(`Unknown MCP type: ${type}`);
}

// OpenCode v2 reserves `mcp.servers` (the native server map) and `mcp.timeout`
// (shared timeouts) in the flat `mcp` map. Either name is a legacy v1 server
// only when its value is one (cc-switch ee48eff0).
function opencodeReservedKey(id, value) {
  return (id === "servers" || id === "timeout") && !["local", "remote"].includes(value?.type);
}

// Native v2 takes precedence over v1, unless "servers" is a real v1 server.
// Reserved keys are settings, never servers.
function opencodeServerMaps(doc) {
  const v1 = jsonMapGet(doc, "mcp") || {};
  const candidate = jsonMapGet(v1, "servers");
  const v2 = candidate && opencodeReservedKey("servers", candidate) ? candidate : null;
  const flat = Object.fromEntries(Object.entries(v1).filter(([id, value]) => !opencodeReservedKey(id, value)));
  return { v1, v2, entries: { ...flat, ...(v2 || {}) } };
}

// A timeout setting can exist before the first v2 server. Reserve its sibling
// map for both special names so a batch import works in either order. A real
// v1 server called "servers" can make that location unavailable.
function opencodeWriteLayout({ v1, v2 }, id) {
  if (v2 && Object.hasOwn(v2, id)) return "v2";
  if (Object.hasOwn(v1, id) && !opencodeReservedKey(id, v1[id])) return "v1";
  if (v2) return "v2";
  if (id === "servers" || (id === "timeout" && Object.hasOwn(v1, id))) {
    return Object.hasOwn(v1, "servers") ? null : "v2";
  }
  return "v1";
}

function fromOpencodeSpec(id, spec) {
  if (!spec || typeof spec !== "object") throw new Error("OpenCode MCP entry must be an object");
  const type = typeof spec.type === "string" ? spec.type : "local";
  if (type === "local") {
    const command = Array.isArray(spec.command) ? spec.command.map(String) : [];
    if (!command.length) throw new Error(`OpenCode MCP server '${id}' has no command`);
    const out = { type: "stdio", command: command[0] };
    if (command.length > 1) out.args = command.slice(1);
    if (spec.environment && typeof spec.environment === "object" && !Array.isArray(spec.environment) && Object.keys(spec.environment).length) {
      out.env = spec.environment;
    }
    return out;
  }
  if (type === "remote") {
    if (!String(spec.url || "").trim()) throw new Error(`OpenCode MCP server '${id}' has no url`);
    const out = { type: "sse", url: String(spec.url) };
    if (spec.headers && typeof spec.headers === "object" && !Array.isArray(spec.headers) && Object.keys(spec.headers).length) {
      out.headers = spec.headers;
    }
    return out;
  }
  throw new Error(`Unknown OpenCode MCP type: ${type}`);
}

// Hermes: plain {command, args?, env?, enabled:true} / {url, headers?,
// enabled:true}; extra Hermes-side fields (timeout, tools, auth, …) survive
// updates via mergeHermesSpec.
const HERMES_EXTRA_FIELDS = ["enabled", "timeout", "connect_timeout", "tools", "sampling", "roots", "auth"];

function toHermesSpec(spec) {
  const type = specTransportType(spec);
  const out = {};
  if (type === "stdio") {
    out.command = String(spec.command || "");
    if (Array.isArray(spec.args) && spec.args.length) out.args = spec.args;
    if (spec.env && typeof spec.env === "object" && !Array.isArray(spec.env) && Object.keys(spec.env).length) out.env = spec.env;
  } else if (type === "http" || type === "sse") {
    out.url = String(spec.url || "");
    if (spec.headers && typeof spec.headers === "object" && !Array.isArray(spec.headers) && Object.keys(spec.headers).length) out.headers = spec.headers;
  } else {
    throw new Error(`Unknown MCP type: ${type}`);
  }
  if (spec.tools && typeof spec.tools === "object" && !Array.isArray(spec.tools)) out.tools = structuredClone(spec.tools);
  out.enabled = true;
  return out;
}

function mergeHermesSpec(existing, next) {
  const result = {};
  if (existing && typeof existing === "object") {
    for (const [key, value] of Object.entries(existing)) {
      if (HERMES_EXTRA_FIELDS.includes(key)) result[key] = value;
    }
  }
  for (const [key, value] of Object.entries(next)) result[key] = value;
  if (result.tools && !Object.keys(result.tools).length) delete result.tools;
  return result;
}

function fromHermesSpec(id, spec) {
  if (!spec || typeof spec !== "object") throw new Error("Hermes MCP entry must be an object");
  if (typeof spec.command === "string" && spec.command.trim()) {
    const out = { type: "stdio", command: spec.command };
    if (Array.isArray(spec.args) && spec.args.length) out.args = spec.args;
    if (spec.env && typeof spec.env === "object" && !Array.isArray(spec.env) && Object.keys(spec.env).length) out.env = spec.env;
    return out;
  }
  if (typeof spec.url === "string" && spec.url.trim()) {
    const out = { type: "sse", url: spec.url };
    if (spec.headers && typeof spec.headers === "object" && !Array.isArray(spec.headers) && Object.keys(spec.headers).length) out.headers = spec.headers;
    return out;
  }
  throw new Error(`Hermes MCP server '${id}' has neither 'command' nor 'url' field`);
}

// MiniMax mcp.json entries: {type, command/args/env | url/headers, enabled,
// …unknown fields preserved}. streamable-http and url-only entries normalize
// to http; command-only entries to stdio (cc-switch unified_spec).
function mcodeUnifiedSpec(native) {
  const spec = JSON.parse(JSON.stringify(native));
  if (spec.type === "streamable-http" || (typeof spec.type !== "string" && spec.url != null)) spec.type = "http";
  else if (typeof spec.type !== "string" && spec.command != null) spec.type = "stdio";
  return spec;
}

const MCODE_TRANSPORT_FIELDS = ["command", "args", "env", "url", "headers", "type"];

// Pi accepts stdio and HTTP (streamable) only — an SSE spec is rejected the
// way cc-switch's native_transport does, surfacing as a per-server failure.
function toPiSpec(spec) {
  const type = specTransportType(spec);
  if (type === "sse") {
    throw new Error("Pi does not support SSE MCP servers; use HTTP (streamable HTTP) instead");
  }
  if (type !== "stdio" && type !== "http") {
    throw new Error(`Unknown MCP type: ${type}`);
  }
  return JSON.parse(JSON.stringify(spec));
}

function validatePiName(id, names = []) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("Pi MCP names must contain only letters, digits, hyphens or underscores");
  const normalized = id.replaceAll("-", "_");
  if (names.some(name => name !== id && name.replaceAll("-", "_") === normalized)) throw new Error("Pi MCP names collide after hyphen/underscore normalization");
}

// Fields the Pi projection may write (cc-switch TRANSPORT_FIELDS). Everything
// else on a live entry belongs to Pi (timeout, exposure, oauth, …) and is
// never touched.
const PI_TRANSPORT_FIELDS = ["command", "args", "env", "cwd", "url", "headers", "type"];

// Kimi Code mcp.json entries: stdio {command,args,env} or remote {url} with
// the native transport field selecting SSE ("transport": "sse"); HTTP needs
// no transport field (cc-switch mcp/kimi.rs).
const KIMI_TRANSPORT_FIELDS = ["command", "args", "env", "cwd", "url", "headers", "transport"];
function toKimiSpec(spec) {
  const clean = {};
  for (const field of ["command", "args", "env", "cwd"]) {
    if (spec[field] !== undefined) clean[field] = spec[field];
  }
  if (typeof spec.url === "string" && spec.url) {
    clean.url = spec.url;
    if (specTransportType(spec) === "sse") clean.transport = "sse";
    if (spec.headers && typeof spec.headers === "object") clean.headers = spec.headers;
  }
  return clean;
}

// ---------------------------------------------------------------------------
// TOML projection (codex + grokbuild)
// ---------------------------------------------------------------------------

// Scalars, homogeneous scalar arrays and string-only objects become TOML
// values; anything richer (null, mixed/nested arrays) is dropped — same rule
// as cc-switch's json_value_to_toml_item.
function jsonValueToToml(value) {
  if (typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) {
    return value;
  }
  if (Array.isArray(value)) {
    if (!value.length) return null;
    return value.every((item) => typeof item === "string" || typeof item === "boolean" || (typeof item === "number" && Number.isFinite(item)))
      ? value
      : null;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    if (!entries.length || !entries.every(([, item]) => typeof item === "string")) return null;
    return Object.fromEntries(entries);
  }
  return null;
}

// Keep client-native knobs, filtering foreign fields only for Codex.

// Unified spec → flat entries for toml.setTable (the env/headers maps ride
// along as inline tables, which is valid TOML Codex accepts).
function specToTomlEntries(spec, { codexStyle }) {
  const type = specTransportType(spec);
  const skipped = new Set(type === "stdio"
    ? ["type", "command", "args", "env", "cwd", "url", "headers", "http_headers", "env_http_headers", "http_headers_helper", "bearer_token_env_var", "oauth_resource"]
    : ["type", "url", "headers", "http_headers", "command", "args", "env", "env_vars", "cwd"]);
  // The per-app toggle owns activation, including for previously imported
  // specs that still contain enabled:false.
  skipped.add("enabled");
  if (codexStyle) {
    skipped.add("timeout");
    skipped.add("autoApprove");
    skipped.add("toolCallTimeoutMs");
  }
  const entries = {};
  if (type === "stdio") {
    entries.command = String(spec.command || "");
    if (Array.isArray(spec.args) && spec.args.length) entries.args = spec.args.filter((arg) => typeof arg === "string");
    if (typeof spec.cwd === "string" && spec.cwd.trim()) entries.cwd = spec.cwd;
    if (spec.env && typeof spec.env === "object" && !Array.isArray(spec.env) && Object.keys(spec.env).length) {
      entries.env = spec.env;
    }
  } else if (type === "http" || type === "sse") {
    entries.url = String(spec.url || "");
    const headers = spec.headers && typeof spec.headers === "object" && !Array.isArray(spec.headers) ? spec.headers : null;
    if (headers && Object.keys(headers).length) {
      // Codex expects `http_headers`; Grok Build uses plain `headers`.
      if (codexStyle) entries.http_headers = headers;
      else entries.headers = headers;
    }
  }
  for (const [key, value] of Object.entries(spec)) {
    if (skipped.has(key)) continue;
    const tomlValue = jsonValueToToml(value);
    if (tomlValue !== null) entries[key] = tomlValue;
  }
  // Codex uses seconds (including fractions). An explicit native value wins.
  if (codexStyle && !Object.hasOwn(entries, "tool_timeout_sec")
      && Number.isFinite(spec.toolCallTimeoutMs) && spec.toolCallTimeoutMs > 0) {
    entries.tool_timeout_sec = spec.toolCallTimeoutMs / 1000;
  }
  return entries;
}

// Live TOML entry → unified spec (imports). Explicit type wins; a url with no
// command is http; otherwise stdio. Core fields are read strictly, extra
// fields pass through as scalars/string-maps.
function tomlEntryToSpec(entry, { codexStyle }) {
  if (!entry || typeof entry !== "object") throw new Error("MCP entry must be a table");
  let type = typeof entry.type === "string" ? entry.type : null;
  if (type === null && entry.url != null) type = "http";
  if (type === null) type = "stdio";
  const spec = type === "stdio" ? { type: "stdio" } : { type };
  if (type === "stdio") {
    if (typeof entry.command === "string") spec.command = entry.command;
    if (Array.isArray(entry.args)) spec.args = entry.args.map(String);
    if (typeof entry.cwd === "string" && entry.cwd.trim()) spec.cwd = entry.cwd;
    if (entry.env && typeof entry.env === "object" && !Array.isArray(entry.env)) {
      const env = Object.fromEntries(Object.entries(entry.env).filter(([, value]) => typeof value === "string"));
      if (Object.keys(env).length) spec.env = env;
    }
  } else if (type === "http" || type === "sse") {
    if (typeof entry.url === "string") spec.url = entry.url;
    const headers = entry.http_headers && typeof entry.http_headers === "object" && !Array.isArray(entry.http_headers)
      ? entry.http_headers
      : entry.headers && typeof entry.headers === "object" && !Array.isArray(entry.headers)
        ? entry.headers
        : null;
    if (headers) {
      const clean = Object.fromEntries(Object.entries(headers).filter(([, value]) => typeof value === "string"));
      if (Object.keys(clean).length) spec.headers = clean;
    }
  }
  const core = type === "stdio"
    ? ["type", "command", "args", "cwd", "env"]
    : ["type", "url", codexStyle ? "http_headers" : "headers", "headers"];
  for (const [key, value] of Object.entries(entry)) {
    if (key === "enabled" || core.includes(key)) continue;
    if (typeof value === "string" || typeof value === "boolean" || typeof value === "number") {
      spec[key] = value;
    } else if (Array.isArray(value)) {
      const filtered = value.filter((item) => typeof item === "string" || typeof item === "number" || typeof item === "boolean");
      if (filtered.length) spec[key] = filtered;
    } else if (value !== null && typeof value === "object") {
      const filtered = Object.fromEntries(Object.entries(value).filter(([, item]) => typeof item === "string"));
      if (Object.keys(filtered).length) spec[key] = filtered;
    }
  }
  return spec;
}

// ---------------------------------------------------------------------------
// Projections
// ---------------------------------------------------------------------------

function shouldSyncDir(app) {
  try {
    // Claude's MCP file lives in the config directory's parent, so test the
    // selected app root rather than deriving installation from the file path.
    const home = require("./config-environments").directory(app)
      || (app === "kimi" ? paths.kimiHome() : path.join(require("node:os").homedir(), HOME_SUBDIRS[app]));
    return fs.existsSync(home);
  } catch {
    return false;
  }
}

const HOME_SUBDIRS = {
  claude: ".claude",
  codex: ".codex",
  gemini: ".gemini",
  agy: ".gemini/config",
  grokbuild: ".grok",
  opencode: ".config/opencode",
  hermes: ".hermes",
  mcode: ".minimax",
  pi: ".pi/agent",
  kimi: ".kimi-code",
  dsh: ".dsh",
  omp: ".omp",
  openclaw: ".openclaw",
};

function mcpLiveFiles() {
  return Object.fromEntries(Object.entries(defaultMcpLiveFiles()).map(([app, file]) => [app, { ...file, path: paths.remapFile(app, file.path) }]));
}
function defaultMcpLiveFiles() {
  const os = require("node:os");
  const home = os.homedir();
  return {
    openclaw: { path: paths.targetFiles("openclaw")[0].path, mapKey: "mcp.servers" },
    claude: { path: path.join(home, ".claude.json"), mapKey: "mcpServers" },
    codex: { path: path.join(home, ".codex", "config.toml"), mapKey: "mcp_servers" },
    agy: { path: path.join(home, ".gemini", "config", "mcp_config.json"), mapKey: "mcpServers" },
    gemini: { path: path.join(home, ".gemini", "settings.json"), mapKey: "mcpServers" },
    grokbuild: { path: path.join(home, ".grok", "config.toml"), mapKey: "mcp_servers" },
    opencode: { path: path.join(home, ".config", "opencode", "opencode.json"), mapKey: "mcp" },
    hermes: { path: path.join(home, ".hermes", "config.yaml"), mapKey: "mcp_servers" },
    mcode: { path: path.join(home, ".minimax", "mcp.json"), mapKey: "mcpServers" },
    pi: { path: path.join(home, ".pi", "agent", "mcp.json"), mapKey: "mcpServers" },
    omp: { path: path.join(require("./omp").agentDir(process.env), "mcp.json"), mapKey: "mcpServers" },
    dsh: { path: require("./paths").targetFiles("dsh")[0].path, mapKey: "plugins" },
    kimi: { path: path.join(String(process.env.KIMI_CODE_HOME || "").trim() || path.join(home, ".kimi-code"), "mcp.json"), mapKey: "mcpServers" },
  };
}

async function upsertServerInApp(app, id, spec, options = {}) {
  const hubState = await require("./mcp-hub-config").read();
  if (app !== "openclaw" && (hubState.enabled || hubState.entries[app])) return require("./mcp-hub-config").syncApp(app, options);
  if (app === "dsh") { await require("./dsh").mcp(id, spec, options); return; }
  const file = mcpLiveFiles()[app];
  if (!["mcode", "omp"].includes(app) && !shouldSyncDir(app)) return;
  const projected = envrefs.projectReferences(app, spec);
  if (app === "openclaw") return require("./openclaw-mcp").project(file, id, projected, "off", options);
  const write = () => upsertServerWithRules(app, file, id, projected);
  if (options.alreadyLocked?.includes(file.path)) await write();
  else await require("./native-save-lock").withNativeSaveLock(app, file.path, write);
  await toolRules.projectExternal(app, id, true, { alreadyLocked: app === "opencode" && options.alreadyLocked?.includes(file.path) });
}

// Caller holds the native file lock; also used when restoring a Hub receipt.
async function upsertServerWithRules(app, file, id, projected) {
    let live;
    if (app === "codex") live = tomlParse((await readText(file.path)) || "").mcp_servers?.[id];
    if (app === "gemini") live = (await readJsonDoc(file.path)).mcpServers?.[id];
    if (app === "hermes") live = YAML.parse((await readText(file.path)) || "{}")?.mcp_servers?.[id];
    const rules = await toolRules.projectInSpec(app, id, projected, live);
    await upsertServerInFile(app, file, id, rules.spec);
    if (rules.owned !== null) await toolRules.commit(app, id, rules.owned);
}

async function upsertServerInFile(app, file, id, spec) {
  if (app === "openclaw") return require("./openclaw-mcp").project(file, id, spec);
  if (app === "dsh") {
    const text = (await readText(file.path)) ?? "[]\n";
    const next = require("./dsh").projectMcp(text, id, spec);
    if (next !== text) await writeOwnedFile(app, file.path, next);
    return;
  }
  if (app === "agy") {
    if (specTransportType(spec) === "sse") throw new Error("Antigravity does not support SSE MCP");
    await updateJsonFile(app, file.path, doc => {
      if (!doc.mcpServers) doc.mcpServers = {};
      const entry = { ...(doc.mcpServers[id] || {}) };
      for (const field of ["command", "args", "env", "url", "headers", "type", "serverUrl", "enabled"]) delete entry[field];
      Object.assign(entry, spec); delete entry.type; entry.disabled = false;
      doc.mcpServers[id] = entry;
    }); return;
  }
  if (app === "claude" || app === "gemini") {
    await upsertJsonMap(app, file.path, file.mapKey, id, spec);
    return;
  }
  if (app === "opencode") {
    await updateJsonFile(app, file.path, doc => {
      doc.mcp ??= {};
      if (!jsonMapGet(doc, "mcp")) throw new Error("Invalid OpenCode MCP configuration");
      const maps = opencodeServerMaps(doc);
      const layout = opencodeWriteLayout(maps, id);
      if (!layout) throw new Error("Cannot preserve the OpenCode setting because mcp.servers is occupied");
      const map = layout === "v2" ? (maps.v1.servers ??= {}) : maps.v1;
      const entry = { ...map[id] };
      for (const key of ["type", "command", "environment", "url", "headers", "enabled"]) delete entry[key];
      Object.assign(entry, toOpencodeSpec(spec));
      if (layout === "v2") delete entry.enabled;
      map[id] = entry;
    });
    return;
  }
  if (app === "mcode") {
    // Merge the transport spec over the existing entry so MiniMax-owned
    // fields (and anything unknown) survive; entries carry `enabled` inline.
    await updateJsonFile(app, file.path, (doc) => {
      const map = jsonMapGet(doc, file.mapKey);
      if (!map) doc[file.mapKey] = { [id]: {} };
      const servers = jsonMapGet(doc, file.mapKey);
      if (app === "pi") validatePiName(id, Object.keys(servers));
      const merged = servers[id] && typeof servers[id] === "object" && !Array.isArray(servers[id]) ? servers[id] : {};
      for (const field of MCODE_TRANSPORT_FIELDS) delete merged[field];
      Object.assign(merged, JSON.parse(JSON.stringify(spec)));
      merged.enabled = true;
      servers[id] = merged;
    });
    return;
  }
  if ((app === "pi" || app === "omp")) {
    // Transport fields only flow from the spec; Pi-owned fields on an
    // existing entry survive the merge (cc-switch native_transport retains
    // TRANSPORT_FIELDS).
    const clean = toPiSpec(spec);
    await updateJsonFile(app, file.path, (doc) => {
      const map = jsonMapGet(doc, file.mapKey);
      if (!map) doc[file.mapKey] = { [id]: {} };
      const servers = jsonMapGet(doc, file.mapKey);
      if (app === "pi") validatePiName(id, Object.keys(servers));
      const merged = servers[id] && typeof servers[id] === "object" && !Array.isArray(servers[id]) ? servers[id] : {};
      for (const field of PI_TRANSPORT_FIELDS) delete merged[field];
      for (const field of PI_TRANSPORT_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(clean, field)) merged[field] = clean[field];
      }
      merged.enabled = true;
      servers[id] = merged;
      if (app === "omp") for (const key of ["disabledServers", "enabledServers"]) {
        if (doc[key] != null && !Array.isArray(doc[key])) throw new Error(`OMP MCP ${key} must be an array`);
        if (doc[key]) doc[key] = doc[key].filter(name => name !== id);
      }
    });
    return;
  }
  if (app === "kimi") {
    const clean = toKimiSpec(spec);
    await updateJsonFile(app, file.path, (doc) => {
      if (!doc.mcpServers || typeof doc.mcpServers !== "object") doc.mcpServers = {};
      const merged = doc.mcpServers[id] && typeof doc.mcpServers[id] === "object" && !Array.isArray(doc.mcpServers[id]) ? doc.mcpServers[id] : {};
      for (const field of KIMI_TRANSPORT_FIELDS) delete merged[field];
      Object.assign(merged, clean);
      doc.mcpServers[id] = merged;
    });
    return;
  }
  if (app === "hermes") {
    await updateYamlFile(app, file.path, (doc) => {
      const servers = jsonMapGet(doc, "mcp_servers");
      if (!servers) doc.mcp_servers = { [id]: {} };
      const map = jsonMapGet(doc, "mcp_servers");
      const existing = map[id];
      map[id] = mergeHermesSpec(existing, toHermesSpec(spec));
    });
    return;
  }
  // codex + grokbuild: line-preserving [mcp_servers.<id>] tables.
  const text = (await readText(file.path)) ?? "";
  const entries = specToTomlEntries(spec, { codexStyle: app === "codex" });
  const next = toml.setTable(stripInlineMcpEntry(text, id), `mcp_servers.${id}`, entries);
  await writeOwnedFile(app, file.path, next);
}

// A hand-written config may hold the entry inline — `fetch = { command = … }`
// under [mcp_servers], or a dotted `mcp_servers.fetch = { … }` at top level —
// instead of as its own [mcp_servers.<id>] block. setTable only replaces the
// block form, so appending one next to an inline key would define the same
// table twice and leave a config.toml that Codex/Grok refuse to load. Drop
// the inline form first; the block that follows takes its place.
function stripInlineMcpEntry(text, id) {
  return toml.removeTopLevelKey(toml.removeTableKey(text, "mcp_servers", id), `mcp_servers.${id}`);
}

async function removeServerFromApp(app, id, { mode = "off" } = {}) {
  const hubState = await require("./mcp-hub-config").read();
  if (app !== "openclaw" && (hubState.enabled || hubState.entries[app])) return require("./mcp-hub-config").syncApp(app);
  if (app === "dsh") { await require("./dsh").mcp(id, null); return; }
  const file = mcpLiveFiles()[app];
  if (!["mcode", "omp"].includes(app) && !shouldSyncDir(app)) return;
  if (app === "openclaw") return require("./openclaw-mcp").project(file, id, null, mode);
  await require("./native-save-lock").withNativeSaveLock(app, file.path, () => removeServerFromFile(app, file, id, { mode }));
  await toolRules.projectExternal(app, id, false);
  if (["codex", "gemini", "hermes"].includes(app)) await toolRules.commit(app, id, []);
}

// mode "off" (default) is what toggles and projections use; "delete" is the
// SSOT delete. They differ for entries with an inline `enabled` flag owned by
// the app: pi keeps the entry (marked disabled) so re-enabling restores the
// user's own settings, while a delete removes it outright.
async function removeServerFromFile(app, file, id, { mode = "off" } = {}) {
  if (app === "openclaw") return require("./openclaw-mcp").project(file, id, null, mode);
  if (app === "dsh") {
    const text = await readText(file.path);
    if (text === null) return;
    const next = require("./dsh").projectMcp(text, id, null);
    if (next !== text) await writeOwnedFile(app, file.path, next);
    return;
  }
  if (app === "agy") {
    if (mode === "delete") { await removeFromJsonMap(app, file.path, file.mapKey, id); return; }
    const doc = await readJsonDoc(file.path);
    if (!doc?.mcpServers?.[id]) return;
    await updateJsonFile(app, file.path, current => { if (current.mcpServers?.[id]) current.mcpServers[id].disabled = true; }); return;
  }
  if (app === "opencode") {
    await updateJsonFile(app, file.path, doc => {
      const { v1, v2 } = opencodeServerMaps(doc);
      if (!opencodeReservedKey(id, v1[id])) delete v1[id];
      if (v2) delete v2[id];
    });
    return;
  }
  if (app === "claude" || app === "gemini" || app === "kimi") {
    await removeFromJsonMap(app, file.path, file.mapKey, id);
    return;
  }
  if ((app === "pi" || app === "omp")) {
    if (mode === "delete") {
      await updateJsonFile(app, file.path, doc => {
        if (doc[file.mapKey]) delete doc[file.mapKey][id];
        if (app === "omp") for (const key of ["disabledServers", "enabledServers"]) {
          if (doc[key] != null && !Array.isArray(doc[key])) throw new Error(`OMP MCP ${key} must be an array`);
          if (doc[key]) doc[key] = doc[key].filter(name => name !== id);
        }
      });
      return;
    }
    // Disable: mark `enabled: false` on an existing entry (cc-switch
    // PiChange::Disable). Missing file or entry → nothing to mark.
    const doc = await readJsonDoc(file.path);
    const map = jsonMapGet(doc, file.mapKey);
    const entry = map ? map[id] : null;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return;
    await updateJsonFile(app, file.path, (current) => {
      const servers = jsonMapGet(current, file.mapKey);
      if (servers && servers[id] && typeof servers[id] === "object" && !Array.isArray(servers[id])) {
        servers[id].enabled = false;
        if (app === "omp") {
          for (const key of ["disabledServers", "enabledServers"]) if (current[key] != null && !Array.isArray(current[key])) throw new Error(`OMP MCP ${key} must be an array`);
          current.disabledServers = [...new Set([...(current.disabledServers || []), id])];
          if (current.enabledServers) current.enabledServers = current.enabledServers.filter(name => name !== id);
        }
      }
    });
    return;
  }
  if (app === "mcode") {
    const text = await readText(file.path);
    if (text === null) return;
    await removeFromJsonMap(app, file.path, file.mapKey, id);
    return;
  }
  if (app === "hermes") {
    await updateYamlFile(app, file.path, (doc) => {
      const map = jsonMapGet(doc, "mcp_servers");
      if (map) delete map[id];
    });
    return;
  }
  const text = await readText(file.path);
  if (text === null || !text.trim()) return;
  // Disabling must clear the inline form too, or the server stays live in the
  // app while the dashboard shows it off.
  const next = toml.setTable(stripInlineMcpEntry(text, id), `mcp_servers.${id}`, null);
  await writeOwnedFile(app, file.path, next);
}

// Project every SSOT server into one app's live config (cc-switch's
// project_servers_to_app): enabled servers are upserted, disabled ones are
// removed — except mcode, whose pre-existing unmanaged entries may only be
// removed by an explicit disable/delete. Per-server failures are aggregated
// instead of aborting the batch.
async function projectServersToApp(app, servers) {
  const hubState = await require("./mcp-hub-config").read();
  if (app !== "openclaw" && (hubState.enabled || hubState.entries[app])) { try { await require("./mcp-hub-config").syncApp(app); return []; } catch (error) { return [error.message]; } }
  const failures = [];
  for (const server of servers) {
    const enabled = server.apps?.[app] === true;
    if (!enabled && app === "mcode") continue;
    try {
      if (enabled) await upsertServerInApp(app, server.id, server.server);
      else await removeServerFromApp(app, server.id);
    } catch (error) {
      failures.push(`${app}/${server.id}: ${error?.message || String(error)}`);
    }
  }
  return failures;
}

// ---------------------------------------------------------------------------
// Operations (used by the API layer)
// ---------------------------------------------------------------------------

async function upsertServer(input) {
  const clean = sanitizeServerInput(input);
  const existing = await readMcpStore();
  const prev = existing.servers.find((s) => s.id === clean.id);
  const prevApps = prev ? normalizeApps(prev.apps) : defaultApps();
  if (clean.apps.pi) { toPiSpec(clean.server); validatePiName(clean.id, existing.servers.filter(row => row.apps?.pi && row.id !== clean.id).map(row => row.id)); }
  await saveServer(clean, {});
  const failures = [];
  for (const app of MCP_APPS) {
    const enabled = clean.apps[app];
    if (!enabled && !prevApps[app]) continue;
    try {
      if (enabled) await upsertServerInApp(app, clean.id, clean.server);
      else await removeServerFromApp(app, clean.id);
    } catch (error) {
      failures.push(`${app}/${clean.id}: ${error?.message || String(error)}`);
    }
  }
  return { servers: await listServers(), failures };
}

async function deleteServer(id) {
  const cleanId = sanitizeServerId(id);
  const store = await readMcpStore();
  const server = store.servers.find((s) => s.id === cleanId);
  await mutateMcpStore((current) => {
    current.servers = current.servers.filter((s) => s.id !== cleanId);
    return current;
  });
  const failures = [];
  if (server) {
    for (const app of MCP_APPS) {
      if (server.apps?.[app] !== true) continue;
      try {
        await removeServerFromApp(app, cleanId, { mode: "delete" });
      } catch (error) {
        failures.push(`${app}/${cleanId}: ${error?.message || String(error)}`);
      }
    }
  }
  return { servers: await listServers(), failures };
}

async function toggleServerApp(id, app, enabled) {
  if (!MCP_APPS.includes(app)) throw new Error(`MCP is not supported for app: ${app}`);
  const cleanId = sanitizeServerId(id);
  const before = await readMcpStore();
  if (!before.servers.some((s) => s.id === cleanId)) throw new Error(`MCP server not found: ${cleanId}`);
  if (app === "pi" && enabled) { const row = before.servers.find(row => row.id === cleanId); toPiSpec(row.server); validatePiName(cleanId, before.servers.filter(row => row.apps?.pi && row.id !== cleanId).map(row => row.id)); }
  let server = null;
  await mutateMcpStore((store) => {
    const index = store.servers.findIndex((s) => s.id === cleanId);
    if (index !== -1) {
      store.servers[index].apps = { ...store.servers[index].apps, [app]: enabled === true };
      store.servers[index].updatedAt = new Date().toISOString();
      server = store.servers[index];
    }
    return store;
  });
  const failures = [];
  if (server) {
    try {
      if (enabled) await upsertServerInApp(app, cleanId, server.server);
      else await removeServerFromApp(app, cleanId);
    } catch (error) {
      failures.push(`${app}/${cleanId}: ${error?.message || String(error)}`);
    }
  }
  return { servers: await listServers(), failures };
}

async function toggleServerTool(id, app, tool, enabled, revision) {
  if (!toolRules.APPS.includes(app)) throw new Error(`MCP tool filtering is not supported for app: ${app}`);
  const cleanId = sanitizeServerId(id);
  const server = (await listServers()).find(row => row.id === cleanId);
  if (!server) throw new Error("MCP server not found");
  const health = require("./mcp-check").snapshot(server);
  if (health?.status !== "healthy" || health.revision !== revision || !health.tools.some(row => row.name === tool)) {
    throw new Error("MCP tools changed; check the server again before changing a tool");
  }
  if (["claude", "opencode"].includes(app)) {
    const rule = toolRules.nativeRules(app, cleanId, [tool])[0];
    if (health.tools.some(row => row.name !== tool && toolRules.nativeRules(app, cleanId, [row.name])[0] === rule)) {
      throw new Error("MCP tool names collide in this client's native rules; the rules were kept");
    }
  }
  await mutateMcpStore(store => {
    const row = store.servers.find(item => item.id === cleanId);
    if (!row || require("./mcp-check").fingerprint(row) !== revision) throw new Error("MCP configuration changed");
    const disabled = new Set(row.disabledTools?.[app] || []);
    if (enabled) disabled.delete(tool); else disabled.add(tool);
    row.disabledTools = { ...row.disabledTools, [app]: [...disabled] };
    row.updatedAt = new Date().toISOString();
    return store;
  });
  const fresh = (await listServers()).find(row => row.id === cleanId);
  const failures = [];
  if (fresh.apps?.[app]) {
    try { await upsertServerInApp(app, cleanId, fresh.server); }
    catch (error) { failures.push(`${app}/${cleanId}: ${error.message}`); }
  }
  return { servers: await listServers(), failures };
}

// Import MCP entries from one app's live config (or all apps) into the SSOT.
// Existing servers only get the app flag synced to the live state; their spec
// stays user-owned. Returns the change count and the per-entry skip reasons.
async function importFromApps(apps) {
  const targets = Array.isArray(apps) && apps.length ? apps.filter((app) => MCP_APPS.includes(app)) : MCP_APPS.slice();
  let changed = 0;
  const skipped = [];
  for (const app of targets) {
    try {
      const result = await importFromApp(app);
      changed += result.changed;
      skipped.push(...result.skipped);
    } catch (error) {
      skipped.push(`${app}: ${error?.message || String(error)}`);
    }
  }
  return { changed, skipped, servers: await listServers() };
}

async function strictMcpText(filePath) {
  await require("./agy-fs").privateFile(filePath);
  return fsp.readFile(filePath, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; });
}

async function readOpencodeMaps(file, strict) {
  const doc = strict ? JSON.parse((await strictMcpText(file.path)) || "{}") : await readJsonDoc(file.path).catch(() => null);
  if (strict && (!doc || typeof doc !== "object" || Array.isArray(doc) || (doc.mcp != null && !jsonMapGet(doc, "mcp")))) {
    throw new Error("Kept the native file because the OpenCode MCP configuration is invalid");
  }
  return opencodeServerMaps(doc || {});
}

async function readServersFromApp(app, { file = mcpLiveFiles()[app], strict = false } = {}) {
  const loadText = strict ? strictMcpText : readText;
  const mapFrom = (doc, key) => {
    if (strict && (doc === null || typeof doc !== "object" || Array.isArray(doc) || (doc[key] != null && !jsonMapGet(doc, key)))) throw new Error(`Invalid ${app} MCP configuration; the native file was kept`);
    return doc ? jsonMapGet(doc, key) : null;
  };
  let entries = null;
  if (app === "openclaw") {
    const { doc } = await require("./openclaw-mcp").read(file.path);
    if (strict) { mapFrom(doc, "mcp"); if (doc.mcp) mapFrom(doc.mcp, "servers"); }
    entries = Object.entries(doc.mcp?.servers || {}).map(([id, value]) => ({ id, value, enabled: value.enabled !== false }));
  } else if (app === "dsh") {
    const rows = require("./dsh").mcpEntries((await loadText(file.path)) || "[]");
    entries = rows.map(row => ({ id: row.config?.serverName, value: row.config, enabled: row.disabled !== true }));
  } else if (app === "opencode") {
    const maps = await readOpencodeMaps(file, strict);
    entries = Object.entries(maps.entries).map(([id, value]) => ({ id, value, enabled: value?.enabled !== false && value?.disabled !== true }));
  } else if (app === "agy" || app === "claude" || app === "gemini" || app === "mcode" || (app === "pi" || app === "omp") || app === "kimi") {
    const doc = strict ? JSON.parse((await loadText(file.path)) || "{}") : await readJsonDoc(file.path).catch(() => null);
    const map = mapFrom(doc, file.mapKey);
    if (!map) return [];
    // mcode and pi entries carry their own `enabled` flag; claude
    // and gemini have none, so presence means enabled.
    const hasEnabledFlag = app === "mcode" || app === "pi" || app === "omp";
    entries = Object.entries(map).map(([id, value]) => ({ id, value, enabled: app === "omp" ? !doc.disabledServers?.includes(id) && (value?.enabled !== false || doc.enabledServers?.includes(id)) : app === "agy" ? value?.disabled !== true : hasEnabledFlag ? value?.enabled !== false && value?.disabled !== true : true }));
  } else if (app === "hermes") {
    const text = await loadText(file.path);
    if (text === null || !text.trim()) return [];
    const doc = YAML.parse(text);
    const map = mapFrom(doc, "mcp_servers");
    if (!map) return [];
    entries = Object.entries(map).map(([id, value]) => ({ id, value, enabled: value?.enabled !== false }));
  } else {
    const text = await loadText(file.path);
    if (text === null || !text.trim()) return [];
    let doc;
    try {
      doc = tomlParse(text);
    } catch (error) {
      throw new Error(`Parsing ${file.path} failed: ${error?.message || String(error)}`);
    }
    const map = mapFrom(doc, "mcp_servers");
    if (!map) return [];
    entries = Object.entries(map).map(([id, value]) => ({ id, value, enabled: value?.enabled !== false }));
  }

  return entries;
}

async function importFromApp(app) {
  const entries = await readServersFromApp(app);
  let changed = 0;
  const skipped = [];
  const store = await readMcpStore();
  for (const { id, value, enabled } of entries) {
    if (id === "aitool-hub" && (await require("./mcp-hub-config").read()).entries[app]) continue;
    let spec = null;
    try {
      if (app === "openclaw") spec = require("./openclaw-mcp").fromNative(value);
      else if (app === "dsh") { spec = { ...value, type: value.transport === "stdio" ? "stdio" : "http" }; delete spec.serverName; delete spec.transport; }
      else if (app === "agy") { spec = { ...value }; delete spec.disabled; if (spec.serverUrl && !spec.url) spec.url = spec.serverUrl; delete spec.serverUrl; }
      else if (app === "claude" || app === "gemini") spec = value;
      else if (app === "opencode") spec = fromOpencodeSpec(id, value);
      else if (app === "hermes") spec = fromHermesSpec(id, value);
      else if (app === "mcode") spec = mcodeUnifiedSpec(value);
      else if ((app === "pi" || app === "omp")) {
        // Transport fields only: Pi-owned fields stay in the live file, where
        // the merge-based projection preserves them.
        const unified = mcodeUnifiedSpec(value);
        spec = {};
        for (const field of PI_TRANSPORT_FIELDS) {
          if (Object.prototype.hasOwnProperty.call(unified, field)) spec[field] = unified[field];
        }
      }
      else if (app === "kimi") {
        const unified = mcodeUnifiedSpec(value);
        spec = { ...unified };
        if (value?.transport === "sse") spec.type = "sse";
        delete spec.transport;
      }
      else spec = tomlEntryToSpec(value, { codexStyle: app === "codex" });
      spec = envrefs.importReferences(app, JSON.parse(JSON.stringify(spec)));
      // Gemini's legacy httpUrl selects streamable HTTP ahead of url/type.
      // Normalize it before validating or projecting into other apps.
      if (app === "gemini" && typeof spec?.httpUrl === "string" && spec.httpUrl.trim()) {
        spec.url = spec.httpUrl;
        spec.type = "http";
        delete spec.httpUrl;
      }
      if (app === "mcode" || (app === "pi" || app === "omp")) delete spec.enabled;
      validateServerSpec(spec);
      if (app === "pi") { toPiSpec(spec); validatePiName(id, entries.map(row => row.id)); }
    } catch (error) {
      skipped.push(`${app}/${id}: ${error?.message || String(error)}`);
      continue;
    }
    const existing = store.servers.find((s) => s.id === id);
    if (existing) {
      // Mirror the live flag, including off: an entry the user disabled in the
      // app must not come back enabled on the next projection.
      if (existing.apps?.[app] !== enabled) {
        await mutateMcpStore((current) => {
          const index = current.servers.findIndex((s) => s.id === id);
          if (index !== -1) {
            current.servers[index].apps = { ...normalizeApps(current.servers[index].apps), [app]: enabled };
            current.servers[index].updatedAt = new Date().toISOString();
          }
          return current;
        });
        changed += 1;
      }
    } else {
      const now = new Date().toISOString();
      await mutateMcpStore((current) => {
        current.servers.push({
          id,
          name: id,
          server: spec,
          apps: { ...defaultApps(), [app]: enabled },
          description: "",
          homepage: "",
          docs: "",
          tags: [],
          createdAt: now,
          updatedAt: now,
        });
        return current;
      });
      changed += 1;
    }
  }
  return { changed, skipped };
}

// Re-project every enabled server (one app or all). Used after external
// rewrites of a live config.
async function syncServers(apps) {
  const targets = Array.isArray(apps) && apps.length ? apps.filter((app) => MCP_APPS.includes(app)) : MCP_APPS.slice();
  const servers = await listServers();
  const failures = [];
  for (const app of targets) {
    failures.push(...await projectServersToApp(app, servers));
  }
  return { failures };
}

function exchangeRevision(servers) { return require("node:crypto").createHash("sha256").update(JSON.stringify(servers)).digest("hex"); }
function importNativeFiles(app) {
  return app === "dsh" ? paths.targetFiles(app).filter(file => file.id !== "credentials") : [mcpLiveFiles()[app]];
}
async function nativeImportConflicts(servers) {
  const conflicts = new Set(), hub = await require("./mcp-hub-config").read();
  for (const app of MCP_APPS) {
    const ids = servers.filter(row => row.apps[app]).map(row => row.id);
    if (!ids.length) continue;
    for (const file of importNativeFiles(app)) {
      const receipt = hub.entries[app === "dsh" && file.id !== "config" ? `dsh-${file.id.slice(7)}` : app];
      // Shared Hub entries can be absent from the live file but still exist
      // in its recovery copy. Never claim those names through JSON import.
      for (const source of [file, ...(receipt?.backup ? [{ ...file, path: receipt.backup }] : [])]) {
        if (app === "opencode") {
          const maps = await readOpencodeMaps(source, true);
          for (const id of ids) {
            if (Object.hasOwn(maps.entries, id) || !opencodeWriteLayout(maps, id)) conflicts.add(`${app}/${id}`);
          }
          continue;
        }
        for (const row of await readServersFromApp(app, { file: source, strict: true })) if (ids.includes(row.id)) conflicts.add(`${app}/${row.id}`);
      }
    }
  }
  return [...conflicts];
}
async function withImportLocks(servers, action) {
  // Use the Hub writer's existing lock order: Hub state, native files, then
  // the short SSOT mutation. Keep native locks until projection completes.
  return require("./mcp-hub-config").withSyncLock(async () => {
    const hub = await require("./mcp-hub-config").read();
    // Select installed targets before taking locks, which create parent
    // directories. Import must retain the normal skip for absent clients.
    const apps = MCP_APPS.filter(app => servers.some(row => row.apps[app]) && (
      ["dsh", "mcode", "omp"].includes(app) || shouldSyncDir(app) || (app !== "openclaw" && (hub.enabled || hub.entries[app]))
    ));
    const files = apps.flatMap(app => importNativeFiles(app).map(file => ({ ...file, app })));
    const unique = require("./native-file-identity").uniqueFiles(files).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    const lock = index => index === unique.length ? action({ apps, alreadyLocked: files.map(file => file.path), hubLocked: true })
      : require("./native-save-lock").withNativeSaveLock(unique[index].app, unique[index].path, () => lock(index + 1));
    return lock(0);
  });
}
function redactExportUrl(value) {
  if (/\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(value)) {
    // Keep reference names without reading their values. Parse the template's
    // structure so literal credentials beside a reference are still removed.
    const base = value.match(/^(\$\{[A-Za-z_][A-Za-z0-9_]*\})(\/[^\\?#]*)?(?:[?#][\s\S]*)?$/);
    if (base) return base[1] + (base[2] || "");
    const url = value.match(/^((?:https?|\$\{[A-Za-z_][A-Za-z0-9_]*\}):\/\/)([^/\\?#]+)([^\\?#]*)(?:[?#][\s\S]*)?$/i);
    if (url) return url[1] + url[2].slice(url[2].lastIndexOf("@") + 1) + url[3];
    return "<redacted>";
  }
  try {
    const url = new URL(value);
    if (!url.username && !url.password && !url.search) return value;
    url.username = ""; url.password = ""; url.search = "";
    return url.toString();
  } catch { return "<redacted>"; }
}
async function exportJson(includeSecrets = false) {
  const servers = (await listServers()).map(row => sanitizeServerInput(row));
  if (!includeSecrets) for (const row of servers) {
    const spec = row.server;
    delete row.toolDefaults;
    // Literal env/header/argv values may contain secrets. Env references retain their names.
    const safeReference = value => typeof value === "string" && /^(?:Bearer )?\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(value);
    for (const key of ["env", "headers"]) if (spec[key]) spec[key] = Object.fromEntries(Object.entries(spec[key]).map(([name, value]) => [name, safeReference(value) ? value : "<redacted>"]));
    if (spec.args?.length) spec.args = spec.args.map(() => "<redacted>");
    if (spec.url) spec.url = redactExportUrl(spec.url);
  }
  return { version: 1, redacted: !includeSecrets, servers };
}
async function importJson(document, revision) {
  if (!document || document.version !== 1 || !Array.isArray(document.servers) || document.servers.length > 128 || JSON.stringify(document).length > 2 * 1024 * 1024) throw new Error("Use a version 1 MCP export with up to 128 servers");
  const clean = document.servers.map(sanitizeServerInput), ids = clean.map(row => row.id);
  if (new Set(ids).size !== ids.length) throw new Error("Duplicate MCP server IDs in import");
  if (JSON.stringify(clean).includes("<redacted>")) throw new Error("Replace redacted credentials and arguments before importing");
  const before = await listServers(), conflicts = [...clean.filter(row => before.some(existing => existing.id === row.id)).map(row => row.id), ...await nativeImportConflicts(clean)];
  const currentRevision = exchangeRevision(before);
  if (!revision) return { revision: currentRevision, conflicts, additions: clean.map(row => ({ id: row.id, name: row.name, transport: specTransportType(row.server), apps: Object.keys(row.apps).filter(app => row.apps[app]) })) };
  if (conflicts.length) throw Object.assign(new Error("MCP import conflicts: " + conflicts.join(", ")), { statusCode: 409 });
  for (const row of clean) if (row.apps.pi) { toPiSpec(row.server); validatePiName(row.id, [...before, ...clean.filter(other => other.id !== row.id)].filter(other => other.apps?.pi).map(other => other.id)); }
  return withImportLocks(clean, async options => {
    const nativeConflicts = await nativeImportConflicts(clean);
    if (nativeConflicts.length) throw Object.assign(new Error("MCP import conflicts: " + nativeConflicts.join(", ")), { statusCode: 409 });
    await mutateMcpStore(store => {
      if (exchangeRevision(store.servers) !== revision) throw Object.assign(new Error("MCP store changed; preview the import again"), { statusCode: 409 });
      const now = new Date().toISOString();
      store.servers.push(...clean.map(row => ({ ...row, createdAt: now, updatedAt: now })));
    });
    const failures = [];
    for (const row of clean) for (const app of options.apps) if (row.apps[app]) {
      try { await upsertServerInApp(app, row.id, row.server, options); } catch (error) { failures.push(`${app}/${row.id}: ${error.message}`); }
    }
    return { servers: await listServers(), changed: clean.length, failures };
  });
}

module.exports = {
  exportJson, importJson,
  MCP_APPS,
  validateServerSpec,
  validatePiName,
  specTransportType,
  listServers,
  upsertServer,
  deleteServer,
  toggleServerApp,
  toggleServerTool,
  importFromApps,
  syncServers,
  readServersFromApp,
  upsertServerInFile,
  upsertServerWithRules,
  removeServerFromFile,
  // exported for tests
  toOpencodeSpec,
  fromOpencodeSpec,
  opencodeServerMaps,
  toHermesSpec,
  fromHermesSpec,
  toPiSpec,
  mcodeUnifiedSpec,
  specToTomlEntries,
  tomlEntryToSpec,
  mcpLiveFiles,
};
