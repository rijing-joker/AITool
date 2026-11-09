"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), fsp = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const { persistRefreshedAuth } = require("../src/lib/codex-token-refresh");
const { writeFileAtomic } = require("../src/lib/fs");
const fixture = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aitool-1108-config-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const auth = id => ({ tokens: { account_id: id, refresh_token: `fixture-refresh-${id}`, access_token: `fixture-access-${id}` } });

test("late Codex refresh preserves a switched account, a rotated grant and logout", async t => {
  const dir = fixture(t), file = path.join(dir, "auth.json"), original = auth("a");
  for (const next of [auth("b"), { tokens: { ...original.tokens, refresh_token: "fixture-rotated" } }, null]) {
    if (next) fs.writeFileSync(file, JSON.stringify(next)); else fs.rmSync(file, { force: true });
    await assert.rejects(persistRefreshedAuth(file, original, { access_token: "fixture-new", refresh_token: "fixture-new-refresh" }), { code: "CODEX_AUTH_CHANGED" });
    if (next) assert.deepEqual(JSON.parse(fs.readFileSync(file)), next); else assert.equal(fs.existsSync(file), false);
  }
});

test("live writes keep relative symlink chains and dangling links", async t => {
  const dir = fixture(t); fs.mkdirSync(path.join(dir, "dotfiles")); fs.mkdirSync(path.join(dir, "live"));
  const target = path.join(dir, "dotfiles", "settings.json"), hop = path.join(dir, "live", "hop.json"), link = path.join(dir, "live", "settings.json");
  fs.symlinkSync("../dotfiles/settings.json", hop); fs.symlinkSync("hop.json", link);
  await writeFileAtomic(link, "new", { followSymlinks: true, mode: 0o600, expectedContent: null });
  assert.equal(fs.readFileSync(target, "utf8"), "new"); assert.ok(fs.lstatSync(link).isSymbolicLink()); assert.ok(fs.lstatSync(hop).isSymbolicLink());
  if (process.platform !== "win32") assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  await assert.rejects(writeFileAtomic(link, "lost", { followSymlinks: true, expectedContent: "old" }), /changed/);
  assert.equal(fs.readFileSync(target, "utf8"), "new");
});

test("symlink loops and a retarget during staging never replace outside files", async t => {
  const dir = fixture(t), a = path.join(dir, "a"), b = path.join(dir, "b");
  fs.symlinkSync("b", a); fs.symlinkSync("a", b);
  await assert.rejects(writeFileAtomic(a, "new", { followSymlinks: true }), /loop/);
  fs.unlinkSync(a); fs.unlinkSync(b); fs.writeFileSync(b, "original"); fs.symlinkSync("b", a);
  const write = fsp.writeFile;
  fsp.writeFile = async (file, ...args) => {
    if (String(file).includes(".tmp.")) { fs.unlinkSync(a); fs.writeFileSync(a, "outside edit"); }
    return write(file, ...args);
  };
  try { await assert.rejects(writeFileAtomic(a, "new", { followSymlinks: true }), /changed/); }
  finally { fsp.writeFile = write; }
  assert.equal(fs.readFileSync(a, "utf8"), "outside edit"); assert.equal(fs.readFileSync(b, "utf8"), "original");
});

test("Codex catalog follows the selected native directory and clears legacy pointers", t => {
  const dir = fixture(t), { projectCodex } = require("../src/lib/provider-switch/targets"), toml = require("../src/lib/provider-switch/toml");
  const target = { settingsConfig: { config: {} }, meta: { codexCatalogModels: [{ model: "gpt-5.5" }] } }, catalogPath = path.join(dir, "selected", "aitool-model-catalog.json");
  const value = projectCodex({ target, liveToml: "", liveAuth: {}, catalogPath });
  assert.equal(toml.getTopLevelValue(value.configToml, "model_catalog_json"), catalogPath);
  const cleared = projectCodex({ prev: target, target: { settingsConfig: { config: {} } }, liveToml: 'model_catalog_json = "aitool-model-catalog.json"\n', liveAuth: {}, catalogPath });
  assert.equal(toml.getTopLevelValue(cleared.configToml, "model_catalog_json"), undefined);
  const unc = projectCodex({ target, liveToml: "", liveAuth: {}, catalogPath: "\\\\wsl.localhost\\Ubuntu\\home\\user\\.codex\\aitool-model-catalog.json" });
  assert.equal(toml.getTopLevelValue(unc.configToml, "model_catalog_json"), "aitool-model-catalog.json");
});

test("Argon weekly exhaustion neither replaces Gemini weekly nor blocks its 5h pool", () => {
  const { normalizeAntigravityQuotaSummary } = require("../src/lib/usage-limits");
  const bucket = (bucketId, window, remainingFraction) => ({ bucketId, window, remainingFraction, resetTime: "2099-01-01T00:00:00Z" });
  const quota = normalizeAntigravityQuotaSummary({ groups: [{ displayName: "Gemini Models", buckets: [bucket("gemini-weekly", "weekly", 0.8), bucket("gemini-5h", "5h", 0.5), bucket("gemini-argon-wtu-weekly", "weekly", 0)] }] });
  assert.equal(quota.tertiary_window.used_percent, 20); assert.equal(quota.argon_window.used_percent, 100);
  assert.equal(quota.quaternary_window.blocked_by_weekly, undefined);
  assert.equal(quota.quota_windows.find(row => row.family === "argon").key, "gemini-argon-wtu-weekly");
});

test("manual ZCode output budgets are required without guessing a model limit", () => {
  const { validate } = require("../src/lib/provider-switch/zcode-native");
  const doc = { schemaVersion: 1, config: { modelConfigRules: { manualProviderModelRules: [{ modelId: "custom", config: {} }] } } };
  assert.throws(() => validate("catalog", JSON.stringify(doc), JSON.stringify(doc)), { code: "NATIVE_OUTPUT_BUDGET_REQUIRED" });
  doc.config.modelConfigRules.manualProviderModelRules[0].config.optionSpecs = { maxOutputTokens: { max: 8192 } };
  validate("catalog", JSON.stringify(doc), JSON.stringify(doc));
});

test("standalone Python bytecode is noise while Skill source and lockfiles remain significant", t => {
  const dir = fixture(t), { hashDirectory, sourceSignatureFromTree } = require("../src/lib/skills-manager");
  fs.writeFileSync(path.join(dir, "SKILL.md"), "# Skill"); const before = hashDirectory(dir);
  fs.writeFileSync(path.join(dir, "script.pyc"), "generated"); fs.writeFileSync(path.join(dir, "script.pyo"), "generated");
  assert.equal(hashDirectory(dir), before); fs.writeFileSync(path.join(dir, "uv.lock"), "dependency"); assert.notEqual(hashDirectory(dir), before);
  const tree = [{ type: "blob", path: "example/SKILL.md", sha: "one" }, { type: "blob", path: "example/script.pyc", sha: "two" }];
  assert.equal(sourceSignatureFromTree(tree, "example"), sourceSignatureFromTree(tree.slice(0, 1), "example"));
  assert.notEqual(sourceSignatureFromTree(tree, "example"), sourceSignatureFromTree(tree, "example", { legacy: true }));
});

test("Claude cache lifetimes honor environment overrides and preserve outside settings and stale drafts", async t => {
  const dir = fixture(t), paths = require("../src/lib/provider-switch/paths"), original = paths.targetFiles;
  const originalBackups = paths.backupsDir; paths.backupsDir = app => path.join(dir, "backups", app);
  t.after(() => { paths.backupsDir = originalBackups; });
  const file = path.join(dir, "settings.json"), native = require("../src/lib/provider-switch/client-options");
  paths.targetFiles = app => app === "claude" ? [{ id: "settings", path: file }] : original(app);
  t.after(() => { paths.targetFiles = original; });
  const before = { language: "Chinese", permissionMode: "ask", env: { CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL: "1h" }, promptCacheTtl: "5m" };
  fs.writeFileSync(file, JSON.stringify(before));
  const snapshot = await native.readCacheTtl();
  assert.equal(snapshot.environment.subagentPromptCacheTtl.value, "1h");
  await assert.rejects(native.setCacheTtl({ subagentPromptCacheTtl: "5m" }, snapshot.revision), /controlled/);
  fs.writeFileSync(file, JSON.stringify({ ...before, outside: true }));
  await assert.rejects(native.setCacheTtl({ promptCacheTtl: "1h" }, snapshot.revision), { statusCode: 409 });
  const fresh = await native.readCacheTtl();
  await native.setCacheTtl({ promptCacheTtl: "1h" }, fresh.revision);
  const after = JSON.parse(fs.readFileSync(file));
  assert.deepEqual(after, { ...before, outside: true, promptCacheTtl: "1h" });
  await native.setCacheTtl({ promptCacheTtl: null }, (await native.readCacheTtl()).revision);
  assert.equal(JSON.parse(fs.readFileSync(file)).promptCacheTtl, undefined);
});
