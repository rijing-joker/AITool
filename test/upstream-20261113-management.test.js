"use strict";
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { Readable } = require("node:stream");
const copilot = require("../src/lib/provider-switch/copilot");
const store = require("../src/lib/provider-switch/store"), paths = require("../src/lib/provider-switch/paths");
const catalog = require("../src/lib/provider-switch/catalog");
const { handleProviderSwitchApiRequest, switchProvider } = require("../src/lib/provider-switch/api");
let root, saved;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "aitool-1113-management-")); saved = { ...process.env };
  process.env.HOME = root; process.env.USERPROFILE = root; process.env.COPILOT_HOME = path.join(root, ".copilot"); delete process.env.COPILOT_PROVIDERS_CONFIG;
  catalog.setCodexOfficialModelsForTests([]);
});
afterEach(() => { for (const key of Object.keys(process.env)) if (!Object.hasOwn(saved, key)) delete process.env[key]; Object.assign(process.env, saved); fs.rmSync(root, { recursive: true, force: true }); });
const config = (slot = "relay") => ({ slotKey: slot, provider: { type: "openai", wireApi: "responses", baseUrl: "https://fixture.test/v1", apiKey: "fixture" }, models: [{ id: "gpt-fixture", maxContextWindowTokens: 1000, maxOutputTokens: 200 }] });
async function call(method, route, body, authorized = true) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []); req.method = method; req.url = route; req.headers = { host: "localhost" };
  let status, data;
  const res = { writeHead: value => { status = value; }, end: value => { data = value ? JSON.parse(value) : null; } };
  await handleProviderSwitchApiRequest(req, res, new URL(route, "http://localhost"), { isAuthorizedLocalMutation: () => authorized });
  return { status, data };
}
test("Copilot BYOK preserves native entries, unknown fields and explicit capacity overrides", () => {
  const native = { untouched: true, providers: [{ name: "external", baseUrl: "url", future: 7 }], models: [{ id: "native", provider: "external", future: 8 }] };
  const row = { name: "relay", settingsConfig: config() }, result = copilot.project(native, row);
  assert.equal(result.models[1].maxPromptTokens, 800); assert.deepEqual(result.providers[0], native.providers[0]); assert.deepEqual(result.models[0], native.models[0]); assert.equal(result.untouched, true);
  const override = config(); override.models[0].maxPromptTokens = 42;
  const edited = copilot.project(result, { name: "relay", settingsConfig: override }, row); assert.equal(edited.models[1].maxPromptTokens, 42);
  assert.deepEqual(copilot.disconnect(edited, { name: "relay", settingsConfig: override }), native);
  assert.deepEqual(native.models, [{ id: "native", provider: "external", future: 8 }]);
});
test("Copilot validates the complete native document and its owned systemMessage before writing", () => {
  for (const document of [{ providers: [{ name: "bad/name", baseUrl: "url" }] }, { providers: [{ name: "x", baseUrl: "url" }], models: [{ id: "m", provider: "missing" }] }, { providers: [{ name: "x", baseUrl: "url" }], models: [{ id: "m", provider: "x", maxPromptTokens: 1.5 }] }]) assert.throws(() => copilot.project(document, { name: "relay", settingsConfig: config() }), /Invalid Copilot/);
  const bad = config(); bad.provider.transport = "websockets"; bad.provider.wireApi = "completions"; assert.throws(() => copilot.sanitize(bad), /websockets/);
  delete bad.provider.transport; bad.models[0].systemMessage = { mode: "customize", sections: { test: { action: "execute" } } }; assert.throws(() => copilot.sanitize(bad), /section action/);
  bad.models[0].systemMessage = { mode: "replace" }; assert.throws(() => copilot.sanitize(bad), /content/);
});
test("Copilot authenticated CRUD projects additively, keeps wrapper settings, and refuses unreadable native files", async () => {
  const route = "/api/provider-switch/providers";
  assert.equal((await call("POST", route, { app: "copilot", name: "relay", settingsConfig: config() }, false)).status, 401);
  const first = await call("POST", route, { app: "copilot", name: "relay", settingsConfig: config() }); assert.equal(first.data.ok, true);
  const file = paths.targetFiles("copilot")[0].path;
  const wrapper = path.join(root, ".copilot/aitool-connection.json"); fs.writeFileSync(wrapper, "legacy wrapper");
  const second = await call("POST", route, { app: "copilot", name: "second", settingsConfig: config("second") }); assert.equal(second.data.ok, true);
  await switchProvider({ app: "copilot", id: first.data.provider.id }); assert.equal(JSON.parse(fs.readFileSync(file)).providers.length, 2);
  await call("DELETE", `${route}/${first.data.provider.id}?app=copilot`); assert.equal(JSON.parse(fs.readFileSync(file)).providers[0].name, "second"); assert.equal(fs.readFileSync(wrapper, "utf8"), "legacy wrapper");
  fs.writeFileSync(file, "broken JSON"); const rejected = await call("POST", route, { app: "copilot", name: "third", settingsConfig: config("third") }); assert.equal(rejected.data.ok, false); assert.equal(fs.readFileSync(file, "utf8"), "broken JSON");
  assert.equal((await store.listProviders("copilot")).providers.length, 1);
});
test("Copilot outside edits block removal and native home/config overrides are respected", () => {
  process.env.COPILOT_PROVIDERS_CONFIG = path.join(root, "custom/providers.json"); assert.equal(paths.targetFiles("copilot")[0].path, process.env.COPILOT_PROVIDERS_CONFIG);
  const row = { name: "relay", settingsConfig: config() }, doc = copilot.project({}, row); doc.models[0].name = "External edit";
  assert.throws(() => copilot.disconnect(doc, row), /changed/); assert.equal(doc.models[0].name, "External edit");
});
test("Codex subscription query binds the runtime account, prefers live expiry, and falls back on partial failure", async () => {
  const module = require("../src/lib/proxy/codex-account-quota"), identity = require("../src/lib/proxy/credential-tags").identity;
  assert.equal(module.instant(0), null);
  let changed = false, unavailable = false;
  const account = { id: "a", provider: "codex", email: "fixture@example.test", auth_index: "1", id_token: { chatgpt_account_id: "workspace", chatgpt_subscription_active_until: "2030-01-01T00:00:00Z" } }, calls = [];
  const request = async (method, route, options) => {
    calls.push({ method, route, body: options?.body });
    if (method === "GET") return { ok: true, data: { files: [changed ? { ...account, email: "another@example.test" } : account] } };
    assert.equal(options.body.authIndex, "1"); assert.equal(options.body.header["Chatgpt-Account-Id"], "workspace");
    const subscription = options.body.url.includes("subscriptions");
    return { ok: true, data: { status_code: subscription && unavailable ? 503 : 200, body: JSON.stringify(subscription ? { active_until: "2031-01-01" } : { rate_limit: { primary_window: { used_percent: 20, reset_at: 1900000000 } } }) } };
  };
  const result = await module.query("1", identity(account), { request }); assert.equal(result.subscriptionActiveUntil, "2031-01-01T00:00:00.000Z"); assert.equal(result.rows[0].remainingPercent, 80);
  unavailable = true; assert.equal((await module.query("1", identity(account), { request })).subscriptionActiveUntil, "2030-01-01T00:00:00.000Z");
  changed = true; const before = calls.length; await assert.rejects(module.query("1", identity(account), { request }), /changed/); assert.equal(calls.length, before + 1);
});
test("managed catalog refresh preserves mapping overrides and refuses external edits or concurrent provider changes", async () => {
  const row = await store.createProvider("codex", { name: "proxy", settingsConfig: { config: {} }, meta: { codexCatalogModels: [{ model: "old", contextWindow: 12345, displayName: "Hand written" }] } });
  await store.setCurrentProvider("codex", row.id); const file = paths.codexModelCatalogPath(), configFile = path.join(root, ".codex/config.toml"); fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(configFile, 'model_provider = "custom"\nmodel_catalog_json = "aitool-model-catalog.json"\n[model_providers.custom]\nbase_url = "http://127.0.0.1:8318/v1"\n'); fs.writeFileSync(file, catalog.buildCodexCatalog(row.meta.codexCatalogModels));
  const module = require("../src/lib/provider-switch/catalog-refresh"), request = async (_, route) => ({ ok: !route.includes("definitions"), status: route.includes("definitions") ? 404 : 200 });
  const result = await module.refresh({ request, fetchModels: async () => [{ name: "old" }, { name: "new" }] }); assert.equal(result.synced, true); assert.equal(result.added, 1);
  const models = (await store.listProviders("codex")).providers[0].meta.codexCatalogModels; assert.deepEqual(models[0], row.meta.codexCatalogModels[0]); assert.equal(JSON.parse(fs.readFileSync(file)).models[0].context_window, 12345);
  const text = fs.readFileSync(file, "utf8"); fs.writeFileSync(file, text.replace("Hand written", "External")); await assert.rejects(module.refresh({ request, fetchModels: async () => [] }), /changed outside/);
  fs.writeFileSync(file, text); await assert.rejects(module.refresh({ request, fetchModels: async () => { fs.appendFileSync(configFile, '\n# concurrent edit\n'); return []; } }), /changed/); assert.equal(fs.readFileSync(file, "utf8"), text);
});
test("local Skill creation and resync preserve outside copies; worker inventory invalidates after creation", async () => {
  const skills = require("../src/lib/skills-manager"), cache = require("../src/lib/skills-inventory-cache");
  const before = await cache.read({ force: true });
  const row = skills.createLocalSkill("fixture-skill", "---\nname: Fixture\ndescription: fixture instructions\n---\nLocal text.", ["claude"]);
  const after = await cache.read(); assert.notEqual(before.revision, after.revision); assert.ok(after.skills.some(skill => skill.id === row.id));
  const dest = path.join(root, ".claude/skills/fixture-skill"); fs.unlinkSync(dest); fs.mkdirSync(dest); fs.writeFileSync(path.join(dest, "SKILL.md"), "User-owned change");
  const result = skills.resyncSkills([row.id]); assert.equal(result.results[0].ok, false); assert.equal(fs.readFileSync(path.join(dest, "SKILL.md"), "utf8"), "User-owned change");
  assert.throws(() => skills.createLocalSkill("../escape", "x"), /name/); assert.throws(() => skills.createLocalSkill("fixture-skill", "x"), /exists/);
});
test("new native config choices and failure codes round-trip without changing accounting", () => {
  const fields = require("../src/lib/proxy/config-fields"), normalize = require("../src/lib/proxy/usage-record").normalizeRecord;
  const result = fields.applyPatch({ unrelated: true }, { "routing.session-affinity-rebind-on": "never", "upstream.claude.server-side-fallback": true }); assert.equal(result.unrelated, true); assert.equal(result.routing["session-affinity-rebind-on"], "never");
  const record = normalize({ failed: true, fail: { code: "response_incomplete", status_code: 502 }, tokens: { input_tokens: 10 } }); assert.equal(record.failure_code, "response_incomplete"); assert.deepEqual(normalize(record), record); assert.equal(record.tokens.inputTokens, 10);
  for (const input of [{ failure_code: "x".repeat(256) }, { failureCode: "x".repeat(256) }, { fail: { code: "x".repeat(256) } }]) {
    const bounded = normalize(input); assert.equal(bounded.failure_code, "x".repeat(128)); assert.deepEqual(normalize(bounded), bounded);
  }
});
