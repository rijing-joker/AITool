"use strict";
// Native conventions reviewed against Magpie 81c666e1c23ec2ca550bd404a0d7891a862569c6,
// internal/library/{commands,command_import}.go (MIT; existing LICENSE.magpie).
const path = require("node:path"), os = require("node:os"), crypto = require("node:crypto"), YAML = require("yaml"), TOML = require("smol-toml");
const paths = require("./paths"), environments = require("./config-environments");
const APPS = ["claude", "pi", "opencode", "gemini", "qwen", "droid", "codex"];
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const semantic = row => hash(JSON.stringify([row.description, row.prompt]));
const fail = code => Object.assign(new Error(code), { code });
function name(value) {
  if (typeof value !== "string" || value.length > 512 || value.split("/").length > 8 || value.split("/").some(part => !/^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/.test(part))) throw fail("COMMAND_INVALID_NAME");
  return value;
}
// Claude Code ignores a command file named after one of its built-in skills and
// warns at every start (Magpie ea1782fce169; cannotBeShadowed in 2.1.337).
const CLAUDE_RESERVED = new Set(["ship", "ship-local", "steward", "computer-use"]);
function adapter(app) {
  if (!APPS.includes(app) || app === "codex") throw fail("COMMAND_NATIVE_UNSUPPORTED");
  if (["qwen", "droid"].includes(app) && environments.rootId()) throw fail("COMMAND_SCOPE_UNSUPPORTED");
  const base = app === "qwen" ? path.join(os.homedir(), ".qwen") : app === "droid" ? path.join(os.homedir(), ".factory") : paths.appDirectory(app);
  const root = path.join(base, app === "pi" ? "prompts" : "commands");
  return { app, root, discoveryRoots: app === "opencode" ? [root, path.join(base, "command")] : [root], extension: app === "gemini" ? ".toml" : ".md", positional: ["claude", "pi", "opencode"].includes(app), nested: ["claude", "gemini", "opencode"].includes(app) };
}
function catalog() { return APPS.map(app => { try { return { ...adapter(app), supported: true }; } catch (error) { return { app, supported: false, reason: error.code }; } }); }
function target(app, value) { const spec = adapter(app); name(value); if (!spec.nested && value.includes("/")) throw fail("COMMAND_NAMESPACE_UNSUPPORTED"); if (app === "gemini" && value.split("/").some(segment => segment.length > 50)) throw fail("COMMAND_NATIVE_NAME_LIMIT"); return { ...spec, path: path.join(spec.root, value + spec.extension) }; }
function translate(prompt, app, importing = false) {
  if (app === "claude") {
    if (importing) return prompt.replace(/\\\$(\d+)|\$ARGUMENTS\[(\d+)\]|(?<!\\)\$(\d+)/g, (match, literal, index, short) => {
      if (literal !== undefined) return literal === "0" ? "$0" : match;
      const n = Number(index ?? short); return Number.isSafeInteger(n) ? "$" + (n + 1) : match;
    });
    return prompt.replace(/(?<!\\)\$(\d+)/g, (match, number) => {
      const n = Number(number); return !Number.isSafeInteger(n) || n === 0 ? "\\" + match : "$ARGUMENTS[" + (n - 1) + "]";
    });
  }
  if (["gemini", "qwen"].includes(app)) return importing ? prompt.replaceAll("{{args}}", "$ARGUMENTS") : prompt.replaceAll("$ARGUMENTS", "{{args}}");
  if (app === "pi" && importing) return prompt.replace(/\$@(?!:)/g, "$ARGUMENTS");
  return prompt;
}
function markdown(raw) {
  const match = raw.match(/^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return { document: new YAML.Document({}), body: raw, frontmatter: false };
  const document = YAML.parseDocument(match[1], { uniqueKeys: true });
  if (document.errors.length || !document.toJSON() || typeof document.toJSON() !== "object" || Array.isArray(document.toJSON())) throw fail("COMMAND_NATIVE_FORMAT");
  return { document, body: raw.slice(match[0].length), frontmatter: true };
}
function parse(raw, app) {
  if (!APPS.includes(app) || app === "codex") throw fail("COMMAND_NATIVE_UNSUPPORTED");
  if (typeof raw !== "string" || Buffer.byteLength(raw) > 100000 || raw.includes("\u0000")) throw fail("COMMAND_CONTENT_LIMIT");
  let prompt, description, fields;
  try {
    if (app === "gemini") { fields = TOML.parse(raw); prompt = fields.prompt; description = fields.description ?? ""; }
    else { const parsed = markdown(raw); fields = parsed.document.toJSON() || {}; prompt = parsed.body; description = fields.description ?? ""; }
  } catch (error) { if (error.code) throw error; throw fail("COMMAND_NATIVE_FORMAT"); }
  if (typeof prompt !== "string" || !prompt.trim() || typeof description !== "string" || description.length > 1000) throw fail("COMMAND_NATIVE_FORMAT");
  const row = { description, prompt: translate(prompt, app, true), fields, native: { app, raw } }; row.native.semanticHash = semantic(row); return row;
}
function validate(row) {
  name(row?.name);
  if (typeof row.description !== "string" || row.description.length > 1000 || typeof row.prompt !== "string" || !row.prompt.trim() || Buffer.byteLength(row.prompt) > 100000 || row.prompt.includes("\u0000")) throw fail("COMMAND_INVALID_CONTENT");
  if (!Array.isArray(row.apps) || new Set(row.apps).size !== row.apps.length || row.apps.some(app => !APPS.includes(app))) throw fail("COMMAND_INVALID_TARGETS");
  if (row.native) {
    const parsed = parse(row.native.raw, row.native.app); if (parsed.native.semanticHash !== row.native.semanticHash) throw fail("COMMAND_INVALID_NATIVE_SOURCE");
  }
  return row;
}
function render(row, app) {
  const spec = adapter(app); validate(row);
  // Refused here rather than in target(): a file of such a name written earlier
  // must stay removable, and other clients may use the name.
  if (app === "claude" && CLAUDE_RESERVED.has(row.name)) throw fail("COMMAND_RESERVED_NAME");
  if (row.native?.app === app && row.native.semanticHash === semantic(row)) return row.native.raw;
  const sameNative = row.native?.app === app;
  // Pi substitutes even escaped tokens and consumes defaults/slices. OpenCode
  // consumes all remaining args for its last positional token. Neither is a
  // faithful projection of the library's one-based individual arguments.
  if (!sameNative && /\$\{(?:\d+|ARGUMENTS|@)(?::-|:)[^}]*\}|\$0\b|\\\$(?:\d+|ARGUMENTS|@)/.test(row.prompt)) throw fail("COMMAND_ARGUMENTS_UNSUPPORTED");
  if (!sameNative && (app === "opencode" || row.native?.app === "opencode") && /\$\d+/.test(row.prompt)) throw fail("COMMAND_POSITIONAL_REMAINDER_UNSUPPORTED");
  if (!sameNative && row.native && /!`[^`]+`|[!@]\{/.test(row.prompt)) throw fail("COMMAND_NATIVE_INTERPOLATION_UNSUPPORTED");
  if (!spec.positional && /(?<!\\)\$[1-9]\d*/.test(row.prompt)) throw fail("COMMAND_POSITIONAL_UNSUPPORTED");
  // Preserve every imported frontmatter field; only owned description/prompt
  // change. Original bytes are reused for an unchanged source adapter.
  const parsed = row.native ? parse(row.native.raw, row.native.app) : null;
  if (!sameNative && parsed && Object.keys(parsed.fields).some(key => ["agent", "model", "subtask", "allowed-tools", "disable-model-invocation", "user-invocable"].includes(key))) throw fail("COMMAND_NATIVE_FIELDS_UNSUPPORTED");
  const prompt = sameNative && row.prompt === parsed.prompt ? app === "gemini" ? parsed.fields.prompt : markdown(row.native.raw).body : translate(row.prompt, app);
  if (app === "gemini") return TOML.stringify({ ...(parsed?.fields || {}), description: row.description, prompt });
  const document = row.native?.app !== "gemini" && row.native?.raw ? markdown(row.native.raw).document : new YAML.Document(parsed?.fields || {});
  if (row.native?.app === "gemini") document.delete("prompt");
  if (row.description) document.set("description", row.description); else document.delete("description");
  return document.toJSON() && Object.keys(document.toJSON()).length ? "---\n" + document.toString() + "---\n" + prompt : prompt;
}
module.exports = { APPS, adapter, catalog, target, name, parse, render, validate, translate, semantic, hash };
