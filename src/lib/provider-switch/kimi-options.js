"use strict";
// Native runtime settings, independent of provider presets and OAuth accounts.
const fs = require("node:fs/promises"), crypto = require("node:crypto");
const kimi = require("./kimi");
const { modelRuntimeFacts, supportsEffort, canDisableThinking, subagentModelPool, validateModelReferences } = require("./kimi-model-references");
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const failure = (code, status = 422) => Object.assign(new Error(code), { code, status });
const owned = { thinking: ["enabled", "effort"], secondary: ["defaultModel", "models", "defaultEffort"] };
const fields = value => ({
  thinking: { enabled: value.thinking?.enabled ?? null, effort: value.thinking?.effort ?? null },
  secondary: { defaultModel: value.secondary_model?.default_model ?? value.secondary_model?.model ?? null, models: value.secondary_model?.models ?? null, defaultEffort: value.secondary_model?.default_effort ?? null },
});

async function snapshot(file = kimi.configPathOf()) {
  await require("./agy-fs").privateFile(file);
  const stat = await fs.stat(file, { bigint: true }).catch(error => { if (error.code === "ENOENT") return null; throw error; });
  const raw = await fs.readFile(file, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; });
  const doc = raw === null ? {} : kimi.parseDocument(raw);
  const identity = stat ? [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].map(String) : null;
  const revision = crypto.createHash("sha256").update(JSON.stringify([file, require("./config-environments").rootId(), identity, raw])).digest("hex");
  return { file, raw, doc, revision };
}

function validate(doc) {
  validateModelReferences(doc);
  const pool = subagentModelPool(doc), aliases = pool ? Object.keys(pool.models) : doc.default_model ? [doc.default_model] : [];
  const effort = doc.secondary_model?.default_effort;
  if (effort && (!aliases.length || aliases.some(alias => !supportsEffort(doc.models?.[alias], effort)))) throw failure("KIMI_OPTIONS_POOL_EFFORT");
  return doc;
}

function project(doc, config) {
  if (!object(config) || Object.keys(config).some(key => !Object.hasOwn(owned, key))) throw failure("KIMI_OPTIONS_SHAPE");
  for (const [key, names] of Object.entries(owned)) {
    if (!object(config[key]) || Object.keys(config[key]).some(name => !names.includes(name)) || names.some(name => !Object.hasOwn(config[key], name))) throw failure("KIMI_OPTIONS_SHAPE");
  }
  const { thinking, secondary } = config;
  if (thinking.enabled !== null && typeof thinking.enabled !== "boolean") throw failure("KIMI_OPTIONS_SHAPE");
  for (const value of [thinking.effort, secondary.defaultModel, secondary.defaultEffort]) {
    if (value !== null && (typeof value !== "string" || !value.trim() || value.length > 256 || /[\x00-\x1f\x7f]/.test(value))) throw failure("KIMI_OPTIONS_SHAPE");
  }
  if (secondary.models !== null && (!object(secondary.models) || Object.keys(secondary.models).length > 128 || Object.entries(secondary.models).some(([alias, description]) => !alias || alias.length > 256 || typeof description !== "string" || description.length > 2048))) throw failure("KIMI_OPTIONS_SHAPE");
  const next = structuredClone(doc);
  for (const section of ["thinking", "secondary_model"]) {
    if (next[section] !== undefined && !object(next[section])) throw failure("KIMI_OPTIONS_SHAPE");
    next[section] ||= {};
  }
  const set = (section, key, value) => { if (value === null) delete next[section][key]; else next[section][key] = structuredClone(value); };
  set("thinking", "enabled", thinking.enabled); set("thinking", "effort", thinking.effort);
  delete next.secondary_model.model;
  set("secondary_model", "default_model", secondary.defaultModel); set("secondary_model", "models", secondary.models); set("secondary_model", "default_effort", secondary.defaultEffort);
  for (const section of ["thinking", "secondary_model"]) if (!Object.keys(next[section]).length) delete next[section];
  return validate(next);
}

function view(state) {
  const { doc } = state;
  return { config: fields(doc), revision: state.revision, path: state.file, defaultModel: doc.default_model ?? null,
    environmentControlled: Boolean(process.env.KIMI_MODEL_THINKING_EFFORT),
    models: Object.entries(doc.models || {}).slice(0, 2000).map(([alias, model]) => ({ alias, label: model?.display_name || model?.model || alias, canDisableThinking: canDisableThinking(doc, model), ...modelRuntimeFacts(model) })) };
}
async function read(file) { return view(await snapshot(file)); }
async function save(config, revision, file) {
  const explicitFile = Boolean(file);
  file ||= kimi.configPathOf();
  return require("./native-save-lock").withNativeSaveLock("kimi", file, async () => {
    const before = await snapshot(file);
    if (!revision || before.revision !== revision) throw failure("KIMI_OPTIONS_CONFLICT", 409);
    if (process.env.KIMI_MODEL_THINKING_EFFORT && JSON.stringify(config?.thinking) !== JSON.stringify(fields(before.doc).thinking)) throw failure("KIMI_OPTIONS_ENVIRONMENT");
    const after = project(before.doc, config);
    if (JSON.stringify(after) !== JSON.stringify(before.doc)) {
      await require("./native-transaction").apply("kimi", [{ file: { path: file }, before: before.raw, content: kimi.serializeDocument(after) }], {
        alreadyLocked: [file],
        writer: async (target, content, options) => {
          if ((await snapshot(file)).revision !== revision) throw failure("KIMI_OPTIONS_CONFLICT", 409);
          if (!explicitFile) {
            const environments = require("./config-environments");
            const currentFile = environments.run(await environments.read(), () => kimi.configPathOf());
            if (currentFile !== file) throw failure("KIMI_OPTIONS_CONFLICT", 409);
          }
          await require("../fs").writeFileAtomic(target, content, { ...options, expectedContent: before.raw });
        },
      });
    }
    return read(file);
  });
}
module.exports = { read, save, project, validate };
