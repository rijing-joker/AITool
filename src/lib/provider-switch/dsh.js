"use strict";
// DeepSeek Harness web profile, cc-switch 9403960f (MIT). Other plugin
// overrides remain native-owned. API keys can be inline or native env refs.
const YAML = require("yaml");
function entries(text) {
  const value = YAML.parse(text || "[]", { logLevel: "silent" }) || [];
  if (!Array.isArray(value)) throw new Error("DSH profile must be a YAML sequence");
  if (value.filter(row => row?.id === "llm-pi-ai").length > 1) throw new Error("Duplicate DSH llm-pi-ai overrides");
  return value;
}
function parse(text) {
  const rows = entries(text);
  const config = rows.find(row => row?.id === "llm-pi-ai")?.config || { providers: {} };
  if (!config || typeof config !== "object" || Array.isArray(config) || (config.providers && (typeof config.providers !== "object" || Array.isArray(config.providers)))) throw new Error("DSH providers must be an object");
  return config;
}
function serialize(text, config) {
  const before = entries(text), next = structuredClone(before), index = next.findIndex(row => row?.id === "llm-pi-ai");
  if (index >= 0) { next[index].config = config; return require("./yaml-text").patch(text || "[]", next); }
  if (!Array.isArray(config.providers) && !Object.keys(config.providers || {}).length) return text || "[]\n";
  const row = { id: "llm-pi-ai", config };
  if (!before.length) return (text.match(/^\s*(?:#[^\n]*\n)*/)?.[0] || "") + YAML.stringify([row]);
  const result = text.trimEnd() + "\n" + YAML.stringify([row]);
  if (!require("node:util").isDeepStrictEqual(YAML.parse(result, { logLevel: "silent" }), [...before, row])) throw new Error("Use block-style YAML for this DSH profile");
  return result;
}
function stage(profileText, credentialsText, config, previous, { deferCredentialCleanup = false, headless = false } = {}) {
  const next = structuredClone(config);
  const credentials = credentialDocument(credentialsText);
  const native = parse(profileText);
  if (typeof credentials !== "object" || Array.isArray(credentials)) throw new Error("Invalid DSH credentials YAML");
  credentials.refs ||= {};
  if (typeof credentials.refs !== "object" || Array.isArray(credentials.refs)) throw new Error("Invalid DSH credential refs");
  for (const [slot, provider] of Object.entries(next.providers || {})) {
    if (typeof provider.apiKey !== "string" || !provider.apiKey.trim()) { delete provider.apiKey; continue; }
    const key = provider.apiKey.trim(); delete provider.apiKey;
    const existingRef = provider.apiKeyEnv || native.providers?.[slot]?.apiKeyEnv;
    if (existingRef && (credentials.refs[existingRef] === key || process.env[existingRef] === key)) { provider.apiKeyEnv = existingRef; continue; }
    const ref = `AITOOL_DSH_${slot.replaceAll("-", "_").toUpperCase()}`;
    const previousKey = previous?.settingsConfig?.slotKey === slot ? previous.settingsConfig.provider?.apiKey : null;
    if (credentials.refs[ref] && credentials.refs[ref] !== key && credentials.refs[ref] !== previousKey) throw new Error("DSH credential reference changed outside AiTool; it was kept");
    credentials.refs[ref] = key; provider.apiKeyEnv = ref;
  }
  if (!deferCredentialCleanup) removeUnusedPreviousRef(credentials, Object.values(next.providers || {}), previous);
  let projected = serialize(profileText, next);
  if (headless && Object.values(next.providers || {}).some(provider => typeof credentials.refs[provider.apiKeyEnv] === "string")
    && !entries(projected).some(row => row?.id === "credentials")) {
    const rows = entries(projected);
    rows.push({ id: "credentials", disabled: false });
    projected = require("./yaml-text").patch(projected, rows);
  }
  return { profileText: projected, credentialsText: require("./yaml-text").patch(credentialsText || "", credentials) };
}
function removeUnusedPreviousRef(credentials, providers, previous) {
  const slot = previous?.settingsConfig?.slotKey;
  const ref = slot && `AITOOL_DSH_${slot.replaceAll("-", "_").toUpperCase()}`;
  const oldKey = previous?.settingsConfig?.provider?.apiKey;
  if (ref && oldKey && credentials.refs?.[ref] === oldKey && !providers.some(provider => provider.apiKeyEnv === ref)) delete credentials.refs[ref];
}
function credentialDocument(text) {
  if (!text.trim()) return { version: 1, refs: {}, records: {} };
  const doc = YAML.parse(text, { logLevel: "silent" });
  if (!doc || doc.version !== 1 || (doc.refs != null && (typeof doc.refs !== "object" || Array.isArray(doc.refs)))) throw new Error("Unsupported DSH credential document; migrate it in DSH first");
  return doc;
}
function hydrate(config, credentialsText, env = process.env) {
  const result = structuredClone(config), credentials = credentialDocument(credentialsText);
  for (const provider of Object.values(result.providers || {})) {
    const key = credentials.refs?.[provider.apiKeyEnv] ?? env[provider.apiKeyEnv];
    if (typeof key === "string" && key) provider.apiKey = key;
  }
  return result;
}
function sameProvider(a, b) {
  const normalize = value => { const next = structuredClone(value); if (next?.apiKey) delete next.apiKeyEnv; return next; };
  return require("node:util").isDeepStrictEqual(normalize(a), normalize(b));
}
function mcpEntries(text) {
  return entries(text).flatMap(row => row?.insert ? row.insert : [row]).filter(row => row?.name === "@deepseek-ai/dsh-mcp-client");
}
function projectMcp(text, id, spec) {
  if (spec && require("./mcp").specTransportType(spec) === "sse") throw new Error("DSH supports stdio and Streamable HTTP; use HTTP instead of SSE");
  if (spec && id.length > 32) throw new Error("DSH MCP names must have at most 32 characters");
  const before = entries(text), next = structuredClone(before), locations = [];
  next.forEach((patch, index) => {
    (patch?.insert || [patch]).forEach((row, inner) => {
      if (row?.name === "@deepseek-ai/dsh-mcp-client" && row?.config?.serverName === id) locations.push({ index, inner: patch.insert ? inner : null, row });
    });
  });
  if (locations.length > 1) throw new Error("Duplicate DSH MCP overrides");
  const found = locations[0];
  if (!spec && !found) return text;
  const pluginId = `aitool-mcp-${id}`;
  if (!found && next.flatMap(row => row.insert || [row]).some(row => row.id === pluginId)) throw new Error("DSH plugin id conflicts with a native entry");
  if (spec) {
    const config = { ...(found?.row.config || {}) };
    for (const field of ["command", "args", "env", "cwd", "url", "headers", "type", "transport"]) delete config[field];
    Object.assign(config, spec, { serverName: id, transport: require("./mcp").specTransportType(spec) === "stdio" ? "stdio" : "streamable-http" });
    delete config.type;
    const row = { ...(found?.row || { id: pluginId, name: "@deepseek-ai/dsh-mcp-client" }), config };
    delete row.disabled;
    if (!found) next.push({ insert: [row] });
    else if (found.inner == null) next[found.index] = row;
    else next[found.index].insert[found.inner] = row;
  } else if (found.inner == null) next.splice(found.index, 1);
  else {
    next[found.index].insert.splice(found.inner, 1);
    if (!next[found.index].insert.length) next.splice(found.index, 1);
  }
  if (!before.length) return (text.match(/^\s*(?:#[^\n]*\n)*/)?.[0] || "") + YAML.stringify(next);
  return require("./yaml-text").patch(text, next);
}
async function mcp(id, spec, { alreadyLocked } = {}) {
  const fs = require("node:fs/promises"), files = require("./paths").targetFiles("dsh").filter(file => file.id !== "credentials"), writes = [];
  for (const file of files) {
    const before = await fs.readFile(file.path, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; });
    const content = projectMcp(before || "[]\n", id, spec);
    if (content !== before && (spec || before !== null)) writes.push({ file, before, content });
  }
  return require("./native-transaction").apply("dsh-mcp", writes, { alreadyLocked });
}

function targetFiles(root) {
  const fs = require("node:fs"), path = require("node:path");
  const profiles = ["web", "desktop", ...["headless", "acp"].filter(id => fs.existsSync(path.join(root, "profiles", id, "cordis.patch.yml")))];
  return require("./native-file-identity").uniqueFiles([...profiles.map(id => ({ id: id === "web" ? "config" : `config_${id}`, labelKey: "pswitch.live.file.dsh_config", path: path.join(root, "profiles", id, "cordis.patch.yml"), format: "yaml", private: true })),
    { id: "credentials", labelKey: "pswitch.live.file.dsh_credentials", path: path.join(root, ".credentials.yaml"), format: "yaml", private: true }]);
}
function stageProfiles(files, lives, previous, target, disconnect = false) {
  const originalCredentials = lives.credentials?.content || "";
  let credentials = originalCredentials;
  const writes = [], additive = require("./additive");
  for (const file of files.filter(file => file.id !== "credentials")) {
    // Ownership must use the same original refs even after another profile
    // stages a key replacement or removes its old provider slot.
    const before = lives[file.id]?.content || "", native = hydrate(parse(before), originalCredentials);
    const wrapper = additive.wrapperOf(target);
    if (!disconnect && wrapper.slotKey && native.providers?.[wrapper.slotKey]
      && !sameProvider(native.providers[wrapper.slotKey], wrapper.provider)
      && !(previous?.settingsConfig?.slotKey === wrapper.slotKey && sameProvider(native.providers[wrapper.slotKey], previous.settingsConfig.provider))) throw new Error(`DSH ${file.id}: provider slot changed outside AiTool; all profiles were kept`);
    const next = disconnect ? additive.disconnectAdditive("dsh", { prev: previous, live: native }) : additive.projectAdditive("dsh", { prev: previous, target, live: native });
    const result = stage(before, credentials, next, previous, { deferCredentialCleanup: true, headless: file.id === "config_headless" });
    credentials = result.credentialsText;
    writes.push({ file, content: result.profileText, before: lives[file.id]?.content ?? null });
  }
  const document = credentialDocument(credentials);
  const providers = writes.flatMap(row => Object.values(parse(row.content).providers || {}));
  removeUnusedPreviousRef(document, providers, previous);
  credentials = require("./yaml-text").patch(credentials, document);
  writes.push({ file: files.find(file => file.id === "credentials"), content: credentials, before: lives.credentials?.content ?? null });
  return writes;
}
module.exports = { targetFiles, stageProfiles, parse, serialize, stage, hydrate, sameProvider, credentialDocument, mcp, entries, mcpEntries, projectMcp };
