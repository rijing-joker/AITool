"use strict";
// Native schemaVersion=1 catalog and subagent defaults; no Codex schema.
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const paths = require("./paths");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
async function snapshot() {
  const root = require("./config-environments").directory("zcode") || path.join(process.env.ZCODE_HOME || require("node:os").homedir(), ".zcode", "v2");
  const files = [{ id: "catalog", path: path.join(root, "provider_config.json") }, { id: "settings", path: path.join(root, "setting.json") }];
  const agents = path.join(path.basename(root) === "v2" ? path.dirname(root) : root, "agents");
  const names = await fs.readdir(agents).catch(error => { if (error.code === "ENOENT") return []; throw error; });
  for (const name of names.filter(name => /^[A-Za-z0-9_.-]+\.md$/.test(name)).slice(0, 100)) files.push({ id: `agent:${name}`, path: path.join(agents, name) });
  const rows = [];
  for (const file of files) {
    await require("./agy-fs").privateFile(file.path);
    const stat = await fs.stat(file.path).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    if (!stat) continue;
    if (stat.size > 2 * 1024 * 1024) throw new Error("ZCode native file is too large");
    rows.push({ ...file, content: await fs.readFile(file.path, "utf8") });
  }
  const catalog = rows.find(row => row.id === "catalog");
  let supported = false;
  if (catalog) { try { const doc = JSON.parse(catalog.content); supported = doc.schemaVersion === 1 && !!doc.config?.modelConfigRules; } catch {} }
  return { files: rows, supported, revision: hash(JSON.stringify(rows)) };
}
function validate(id, text, before) {
  if (id.startsWith("agent:")) {
    const parse = value => { const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(value); if (!match) throw new Error("Subagent YAML frontmatter is missing"); return { match, doc: require("yaml").parse(match[1]) }; };
    const old = parse(before), next = parse(text);
    const strip = doc => { const out = { ...doc }; delete out.model; delete out.thoughtLevel; return out; };
    if (!require("node:util").isDeepStrictEqual(strip(old.doc), strip(next.doc)) || before.slice(old.match[0].length) !== text.slice(next.match[0].length)) throw Object.assign(new Error("This editor changes only subagent model and thoughtLevel"), { code: "NATIVE_SUBAGENT_FIELDS" });
    for (const key of ["model", "thoughtLevel"]) if (next.doc[key] != null && (typeof next.doc[key] !== "string" || next.doc[key].length > 256 || /[\x00-\x1f]/.test(next.doc[key]))) throw new Error("Invalid subagent setting");
    return;
  }
  const doc = JSON.parse(text);
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error("ZCode settings must be an object");
  if (id === "settings") {
    const old = JSON.parse(before), strip = value => { const out = { ...value }; delete out.defaultSubagentModel; delete out.defaultThoughtLevel; return out; };
    if (!require("node:util").isDeepStrictEqual(strip(old), strip(doc))) throw Object.assign(new Error("This editor changes only subagent defaults"), { code: "NATIVE_SUBAGENT_FIELDS" });
    for (const key of ["defaultSubagentModel", "defaultThoughtLevel"]) if (doc[key] != null && (typeof doc[key] !== "string" || doc[key].length > 256)) throw new Error("Invalid subagent default");
    return;
  }
  if (doc.schemaVersion !== 1 || !doc.config?.modelConfigRules) throw Object.assign(new Error("Unsupported installed ZCode catalog schema"), { code: "NATIVE_SCHEMA_UNSUPPORTED" });
  const old = before ? JSON.parse(before) : null;
  for (const field of ["providerModelRules", "manualProviderModelRules"]) {
    const rules = doc.config.modelConfigRules[field];
    if (rules !== undefined && (!Array.isArray(rules) || rules.length > 2000)) throw new Error("Invalid ZCode model rules");
    for (const rule of rules || []) {
      if (typeof rule.modelId !== "string" || !rule.modelId || !rule.config || typeof rule.config !== "object") throw new Error("Invalid ZCode model rule");
      const previous = old?.config?.modelConfigRules?.[field]?.find(row => row.providerId === rule.providerId && row.modelId === rule.modelId);
      if (rule.config.properties?.maxOutputTokens !== undefined &&
        rule.config.properties.maxOutputTokens !== previous?.config?.properties?.maxOutputTokens) throw Object.assign(new Error("Output budgets belong in config.optionSpecs.maxOutputTokens.max"), { code: "NATIVE_OUTPUT_BUDGET" });
      const max = rule.config.optionSpecs?.maxOutputTokens?.max;
      const context = rule.config.properties?.contextWindow;
      if (context != null && (!Number.isSafeInteger(context) || context <= 0)) throw Object.assign(new Error("Enter a positive whole-number context window"), { code: "NATIVE_CONTEXT_WINDOW" });
      if (field === "manualProviderModelRules" && max == null) throw Object.assign(new Error("Manual ZCode models require config.optionSpecs.maxOutputTokens.max; enter the model's output limit before saving"), { code: "NATIVE_OUTPUT_BUDGET_REQUIRED" });
      if (max != null && (!Number.isSafeInteger(max) || max <= 0)) throw Object.assign(new Error("Invalid native output budget"), { code: "NATIVE_OUTPUT_BUDGET" });
      const levels = rule.config.optionSpecs?.reasoningLevel?.values;
      if (levels != null && (!Array.isArray(levels) || !levels.length || levels.length > 32 ||
        levels.some(value => typeof value !== "string" || !value.trim() || value !== value.trim() || value.length > 64 || /[\x00-\x1f\x7f]/.test(value)) ||
        new Set(levels).size !== levels.length)) throw Object.assign(new Error("Reasoning levels must be nonempty, unique names without surrounding whitespace"), { code: "NATIVE_REASONING_LEVELS" });
    }
  }
}
async function save(input) {
  const current = await snapshot();
  if (!current.supported) throw Object.assign(new Error("Install a supported ZCode catalog before editing"), { code: "NATIVE_SCHEMA_UNSUPPORTED" });
  if (current.revision !== input.revision) throw Object.assign(new Error("ZCode configuration changed; reload before saving"), { status: 409 });
  if (!Array.isArray(input.files) || input.files.length > 102) throw new Error("Invalid ZCode file selection");
  const writes = [];
  for (const row of input.files) {
    const file = current.files.find(file => file.id === row.id);
    if (!file || typeof row.content !== "string" || Buffer.byteLength(row.content) > 2 * 1024 * 1024) throw new Error("Invalid native file");
    if (row.content === file.content) continue;
    validate(file.id, row.content, file.content);
    writes.push({ file, before: file.content, content: row.content });
  }
  if (new Set(input.files.map(row => row.id)).size !== input.files.length) throw new Error("Duplicate native file");
  const result = await require("./native-transaction").apply("zcode", writes);
  return { ...await snapshot(), ...result };
}
async function restore({ recovery, revision }) {
  const current = await snapshot();
  if (revision !== current.revision) throw Object.assign(new Error("ZCode configuration changed; reload before restoring"), { status: 409 });
  const root = path.join(paths.providerSwitchRoot(), "native-recovery");
  if (typeof recovery !== "string" || path.dirname(path.dirname(recovery)) !== root || !/^zcode-[a-f0-9-]{36}$/.test(path.basename(path.dirname(recovery))) || path.basename(recovery) !== "manifest.json") throw new Error("Invalid ZCode recovery receipt");
  await require("./agy-fs").privateFile(recovery);
  const info = await fs.stat(recovery); if (info.size > 128 * 1024) throw new Error("Recovery receipt is too large");
  const receipt = JSON.parse(await fs.readFile(recovery, "utf8"));
  if (receipt.app !== "zcode" || receipt.state !== "complete" || !Array.isArray(receipt.files)) throw new Error("Invalid recovery state");
  const writes = [];
  for (const row of receipt.files) {
    const file = current.files.find(file => file.path === row.file);
    if (!file || hash(file.content) !== row.afterHash || (row.backup && path.dirname(row.backup) !== path.dirname(recovery))) throw Object.assign(new Error("Native file changed; current contents were kept"), { status: 409 });
    await require("./agy-fs").privateFile(row.backup);
    const backupInfo = await fs.stat(row.backup); if (backupInfo.size > 2 * 1024 * 1024) throw new Error("Invalid backup size");
    const content = await fs.readFile(row.backup, "utf8");
    if (hash(content) !== row.beforeHash) throw new Error("Recovery backup changed");
    writes.push({ file, before: file.content, content });
  }
  return { ...await require("./native-transaction").apply("zcode", writes), ...await snapshot() };
}
module.exports = { snapshot, validate, save, restore };
