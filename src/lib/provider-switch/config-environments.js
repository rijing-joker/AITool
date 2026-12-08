"use strict";
// Request-scoped native configuration roots. Executable launch and analytics
// discovery remain owned by their respective tools.
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os"), crypto = require("node:crypto");
const { AsyncLocalStorage } = require("node:async_hooks");
const { updateJsonLocked } = require("../fs");
const scope = new AsyncLocalStorage();
const apps = ["claude", "codex", "gemini", "opencode", "pi", "kimi", "zcode", "dsh", ...require("./qoder").apps];
const file = () => path.join(os.homedir(), ".aitool", "provider-switch", "config-environments.json");
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
function normalize(value) {
  const roots = {};
  for (const app of apps) {
    const root = value?.[app];
    if (root === undefined || root === "") continue;
    if (typeof root !== "string" || root.length > 4096 || /[\x00-\x1f]/.test(root) || !path.isAbsolute(root)) throw Object.assign(new Error("Configuration directory must be an absolute path on this host"), { code: "NATIVE_DIRECTORY_ABSOLUTE" });
    roots[app] = path.normalize(root);
  }
  return roots;
}
async function read() {
  try {
    const stat = await fs.lstat(file());
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 32768) throw Object.assign(new Error("Invalid configuration environment store"), { code: "NATIVE_DIRECTORY_STORE" });
    return normalize(JSON.parse(await fs.readFile(file(), "utf8")));
  } catch (error) { if (error.code === "ENOENT") return {}; throw error; }
}
const current = () => scope.getStore() || {};
const directory = app => current()[app];
function rootId() { const roots = current(); return Object.keys(roots).length ? digest(roots).slice(0, 24) : null; }
function run(roots, action) { return scope.run(normalize(roots), action); }
async function withSelected(action) { return run(await read(), action); }
async function select({ app, directory: root, revision }) {
  if (!apps.includes(app)) throw Object.assign(new Error("Unsupported configuration environment app"), { code: "NATIVE_DIRECTORY_APP" });
  const updated = normalize({ [app]: String(root || "").trim() });
  if (updated[app]) {
    const stat = await fs.lstat(updated[app]);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Object.assign(new Error("Choose an existing unredirected configuration directory"), { code: "NATIVE_DIRECTORY_EXISTING" });
  }
  await require("./agy-fs").privateFile(file());
  await require("../fs").ensureDir(path.dirname(file()));
  await updateJsonLocked(file(), value => {
    const before = normalize(value);
    if (revision !== digest(before)) throw Object.assign(new Error("Configuration environment changed; reload before selecting"), { status: 409 });
    if (updated[app]) before[app] = updated[app]; else delete before[app];
    return before;
  });
  // Capture the old request scope: delayed cleanups never follow a selection
  // into another native directory or survive returning to the old selection.
  await require("./claude-env-retraction").cancel(require("./paths").targetFiles("claude")[0].path, "scope-changed").catch(() => {});
  await require("./agy-accounts").closeAll();
  return status();
}
async function status() { const roots = await read(); return { roots, apps, revision: digest(roots) }; }
module.exports = { apps, directory, rootId, run, read, withSelected, select, status };
