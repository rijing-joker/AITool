"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const paths = require("./paths");
const { withFileLock, writeFileAtomic } = require("../fs");
const { privateFile, privateDirectory } = require("./agy-fs");
const apps = ["claude", "codex", "agy", "dsh", "omp", "grokbuild"];
const digest = raw => crypto.createHash("sha256").update(raw ?? "missing").digest("hex");
async function snapshot(file) { await privateFile(file); const raw = await fs.readFile(file, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; }); const value = raw == null ? {} : JSON.parse(raw); if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid client settings"); return { value, revision: digest(raw) }; }
function validateArgs(app, args) {
  if (!apps.includes(app) || !Array.isArray(args) || args.length > 64 || args.some(arg => typeof arg !== "string" || arg.length > 4096 || /[\x00-\x1f\x7f]/.test(arg)) || JSON.stringify(args).length > 16384) throw new Error("Launch arguments must be a bounded string array");
  const owned = /^--(?:gemini[_-]dir|model|config(?:[_-]dir)?|agent[_-]dir|profile|api[_-]key|auth[_-]token)(?:=|$)/i;
  // Short value options accept both `-c value` and `-cvalue`. Their meanings
  // differ by client: Claude's -p/--print must remain usable.
  const shortOptions = { codex: "cmp", claude: "m", agy: "m", dsh: "cmp", omp: "m", grokbuild: "mc" };
  const clientOptions = {
    codex: ["oss", "local-provider", "remote", "remote-auth-token-env", "ignore-user-config"],
    claude: ["settings", "setting-sources", "fallback-model"],
    agy: [], dsh: ["provider"], omp: ["provider"], grokbuild: ["provider", "base-url"],
  };
  for (const arg of args) {
    // After -- the client treats subsequent arguments as positional text.
    if (arg === "--") break;
    const option = arg.startsWith("--") ? arg.slice(2).split("=", 1)[0].toLowerCase() : null;
    const short = /^-[^-]/.test(arg) && shortOptions[app].includes(arg[1]);
    if (owned.test(arg) || short || clientOptions[app].includes(option)) throw new Error("Launch arguments cannot override managed model, directory, profile or credentials");
  }
  return args.slice();
}
const argsFile = () => path.join(paths.providerSwitchRoot(), "client-options.json");
async function readArgs() { const data = await snapshot(argsFile()); return { args: data.value.args || {}, revision: data.revision, apps }; }
async function setArgs(app, args, revision) {
  const clean = validateArgs(app, args), file = argsFile(); await privateDirectory(path.dirname(file), path.parse(file).root);
  return withFileLock(file, async () => { const before = await snapshot(file); if (before.revision !== revision) throw Object.assign(new Error("Client options changed; reload before saving"), { statusCode: 409 }); await writeFileAtomic(file, JSON.stringify({ ...before.value, args: { ...before.value.args, [app]: clean } }, null, 2) + "\n", { mode: 0o600 }); return readArgs(); });
}
async function launchArgs(app) { return validateArgs(app, (await readArgs()).args[app] || []); }
const languageFile = () => paths.targetFiles("claude").find(file => file.id === "settings").path;
async function readLanguage() { const data = await snapshot(languageFile()); return { language: data.value.language ?? null, revision: data.revision }; }
async function setLanguage(language, revision) {
  if (language !== null && (typeof language !== "string" || language.length > 128 || /[\x00-\x1f\x7f]/.test(language))) throw new Error("Invalid Claude response language");
  const file = languageFile(); await privateDirectory(path.dirname(file), path.parse(file).root);
  return require("./native-save-lock").withNativeSaveLock("claude", file, async () => {
    const before = await snapshot(file); if (before.revision !== revision) throw Object.assign(new Error("Claude settings changed; reload before saving"), { statusCode: 409 });
    await require("./backup").createBackup("claude", file, { force: true });
    const next = { ...before.value }; if (language === null) delete next.language; else next.language = language.trim();
    await writeFileAtomic(file, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 }); return readLanguage();
  });
}
module.exports = { apps, validateArgs, readArgs, setArgs, launchArgs, readLanguage, setLanguage };
