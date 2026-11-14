"use strict";
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { withHome } = require("./helpers/with-home");
const copilot = require("../src/lib/provider-switch/copilot");
const store = require("../src/lib/provider-switch/store");
const paths = require("../src/lib/provider-switch/paths");
const catalog = require("../src/lib/provider-switch/catalog");
const { refresh } = require("../src/lib/provider-switch/catalog-refresh");
const { handleProviderSwitchApiRequest, switchProvider } = require("../src/lib/provider-switch/api");

let root, restoreHome, environment;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "aitool-management-review-"));
  environment = { ...process.env };
  restoreHome = withHome(root);
  for (const key of ["COPILOT_HOME", "COPILOT_PROVIDERS_CONFIG", "PI_CODING_AGENT_DIR", "PI_CONFIG_DIR", "OMP_HOME", "OMP_PROFILE", "PI_PROFILE", "KIMI_CODE_HOME", "TOKENTRACKER_ACODE_HOME", "TOKENTRACKER_GROK_HOME", "GROK_HOME", "TOKENTRACKER_ANTIGRAVITY_HOME", "TOKENTRACKER_OPENCLAW_HOME", "TOKENTRACKER_OPENCLAW_WORKSPACE", "ZCODE_HOME"]) delete process.env[key];
  catalog.setCodexOfficialModelsForTests([]);
});
afterEach(() => {
  restoreHome();
  for (const key of Object.keys(process.env)) if (!Object.hasOwn(environment, key)) delete process.env[key];
  Object.assign(process.env, environment);
  catalog.setCodexOfficialModelsForTests(null);
  fs.rmSync(root, { recursive: true, force: true });
});

async function api(method, route, body) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, { method, url: route, headers: { host: "localhost" } });
  let status, data;
  const res = { writeHead: value => { status = value; }, end: value => { data = JSON.parse(value); } };
  await handleProviderSwitchApiRequest(req, res, new URL(route, "http://localhost"), { isAuthorizedLocalMutation: () => true });
  return { status, data };
}
const copilotConfig = () => ({ slotKey: "relay", provider: { type: "openai", wireApi: "responses", baseUrl: "https://fixture.test/v1", apiKey: "fixture" }, models: [{ id: "model", maxContextWindowTokens: 1000, maxOutputTokens: 200 }] });

test("Copilot native imports with implicit input capacity can be edited, selected and removed", async () => {
  const config = copilotConfig(), native = {
    untouched: { value: true }, providers: [{ ...config.provider, name: config.slotKey }, { name: "external", baseUrl: "https://external.test", future: true }],
    models: [{ ...config.models[0], provider: config.slotKey }, { id: "other", provider: "external", metadata: { future: true } }],
  };
  const file = paths.targetFiles("copilot")[0].path;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const action of ["edit", "select", "remove"]) {
    fs.writeFileSync(file, JSON.stringify(native));
    const imported = await api("POST", "/api/provider-switch/providers/import-live", { app: "copilot" });
    assert.equal(imported.data.ok, true);
    const row = imported.data.provider;
    assert.equal(row.settingsConfig.models[0].maxPromptTokens, 800);
    assert.deepEqual(JSON.parse(fs.readFileSync(file)), native, "import does not rewrite native defaults");
    if (action === "edit") {
      const result = await api("PUT", `/api/provider-switch/providers/${row.id}`, { app: "copilot", name: "Edited" });
      assert.equal(result.data.ok, true, result.data.error);
    } else if (action === "select") await switchProvider({ app: "copilot", id: row.id });
    else assert.equal((await api("DELETE", `/api/provider-switch/providers/${row.id}?app=copilot`)).data.ok, true);
    const written = JSON.parse(fs.readFileSync(file));
    assert.deepEqual(written.providers.find(item => item.name === "external"), native.providers[1]);
    assert.deepEqual(written.models.find(item => item.provider === "external"), native.models[1]);
    assert.deepEqual(written.untouched, native.untouched);
    assert.equal(written.providers.some(item => item.name === "relay"), action !== "remove");
  }
});

test("Copilot implicit defaults do not hide explicit capacities or unrelated native changes", () => {
  const row = { name: "Relay", settingsConfig: copilot.sanitize(copilotConfig()) };
  for (const change of [model => { model.maxPromptTokens = 799; }, model => { model.metadata = { external: true }; }, model => { model.maxOutputTokens = 201; }]) {
    const native = copilot.project({}, row);
    delete native.models[0].maxPromptTokens;
    change(native.models[0]);
    assert.throws(() => copilot.project(native, row, row), /changed/);
    assert.throws(() => copilot.disconnect(native, row), /changed/);
  }
  row.settingsConfig.models[0].maxPromptTokens = 42;
  const native = copilot.project({}, row);
  assert.equal(copilot.project(native, row, row).models[0].maxPromptTokens, 42);
});

test("Copilot multi-line system prompts round-trip through the authenticated save API", async () => {
  const config = copilotConfig();
  config.models[0].systemMessage = { mode: "customize", content: "First line\r\n\tSecond line", sections: { instructions: { action: "append", content: "One\nTwo\tThree" } } };
  const result = await api("POST", "/api/provider-switch/providers", { app: "copilot", name: "Relay", settingsConfig: config });
  assert.equal(result.data.ok, true, result.data.error);
  const file = paths.targetFiles("copilot")[0].path;
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).models[0].systemMessage, config.models[0].systemMessage);
  for (const mode of ["append", "replace"]) {
    config.models[0].systemMessage = { mode, content: "First\nSecond" };
    assert.deepEqual(copilot.sanitize(config).models[0].systemMessage, config.models[0].systemMessage);
  }
  for (const change of [value => { value.provider.apiKey = "key\nheader"; }, value => { value.provider.headers = { "X-Test": "value\r\ninjected" }; }, value => { value.provider.headers = { "X-Test\n": "value" }; }, value => { value.models[0].systemMessage.content = "bad\0text"; }, value => { value.models[0].systemMessage.content = "bad\x1btext"; }]) {
    const invalid = structuredClone(config); change(invalid);
    assert.throws(() => copilot.sanitize(invalid), /control characters/);
  }
});

const official = version => ({ ...require("../src/lib/provider-switch/resources/gpt5_5-template.json"), base_instructions: `Harness ${version}`, model_messages: { instructions_template: `Harness ${version}` } });
async function routedCatalog() {
  catalog.setCodexOfficialModelsForTests([official(1)]);
  const row = await store.createProvider("codex", { name: "Proxy", settingsConfig: { config: { model_provider: "custom", model_providers: { custom: { name: "AiTool", base_url: `http://127.0.0.1:${require("../src/lib/proxy/config").getServerPort()}/v1`, wire_api: "responses", experimental_bearer_token: "fixture-key" } } } }, meta: { codexCatalogModels: [{ model: "gpt-5.5", contextWindow: 12345 }, { model: "manual", displayName: "Keep this label" }] } });
  await switchProvider({ app: "codex", id: row.id });
  return { row, file: paths.codexModelCatalogPath(), configFile: paths.targetFile("codex", "config").path, receipt: path.join(paths.providerSwitchRoot(), "codex-catalog-receipt.json") };
}
const request = async () => ({ ok: true, status: 200 });

test("a projected catalog survives successive Codex template upgrades using its persisted receipt", async () => {
  const x = await routedCatalog();
  const before = fs.readFileSync(x.file, "utf8");
  const recorded = fs.readFileSync(x.receipt, "utf8");
  assert.doesNotMatch(recorded, /Harness|fixture-key|Keep this label/);
  if (process.platform !== "win32") assert.equal(fs.statSync(x.receipt).mode & 0o777, 0o600);
  for (const version of [2, 3]) {
    catalog.setCodexOfficialModelsForTests([official(version)]);
    // A fresh module instance has only the on-disk receipt from the last write.
    delete require.cache[require.resolve("../src/lib/provider-switch/catalog-receipt")];
    delete require.cache[require.resolve("../src/lib/provider-switch/catalog-refresh")];
    const result = await require("../src/lib/provider-switch/catalog-refresh").refresh({ request, fetchModels: async () => [{ name: "new-model" }] });
    assert.equal(result.synced, true);
    assert.equal(result.added, version === 2 ? 1 : 0);
    const document = JSON.parse(fs.readFileSync(x.file));
    assert.equal(document.models[0].base_instructions, `Harness ${version}`);
    assert.equal(document.models[0].context_window, 12345);
    assert.deepEqual(document.models.map(model => model.slug), ["gpt-5.5", "manual", "new-model"]);
    assert.equal(document.models[1].display_name, "Keep this label");
  }
  assert.notEqual(fs.readFileSync(x.file, "utf8"), before);
});

test("catalog receipts never authorize external edits, even across an official template upgrade", async () => {
  const x = await routedCatalog();
  const edited = JSON.parse(fs.readFileSync(x.file)); edited.models[0].base_instructions = "Outside edit";
  fs.writeFileSync(x.file, JSON.stringify(edited));
  catalog.setCodexOfficialModelsForTests([official(2)]);
  const before = fs.readFileSync(x.file, "utf8"), record = fs.readFileSync(x.receipt, "utf8");
  let calls = 0;
  await assert.rejects(refresh({ request: async () => { calls++; return request(); } }), /changed outside/);
  assert.equal(calls, 0);
  assert.equal(fs.readFileSync(x.file, "utf8"), before);
  assert.equal(fs.readFileSync(x.receipt, "utf8"), record);
  assert.deepEqual((await store.getProvider("codex", x.row.id)).meta, x.row.meta);
});

test("catalog refresh ignores a leftover custom route when another provider or profile is active", async () => {
  const x = await routedCatalog(), toml = require("smol-toml");
  const config = toml.parse(fs.readFileSync(x.configFile, "utf8"));
  const before = fs.readFileSync(x.file, "utf8"), receipt = fs.readFileSync(x.receipt, "utf8");
  for (const patch of [{ model_provider: "openai" }, { model_provider: undefined }, { model_provider: "other", model_providers: { ...config.model_providers, other: { base_url: "https://external.test/v1" } } }, { profile: "official", profiles: { official: { model_provider: "openai" } } }]) {
    fs.writeFileSync(x.configFile, toml.stringify({ ...config, ...patch }));
    const result = await refresh({ request, fetchModels: async () => { assert.fail("unmanaged catalogs must not discover models"); } });
    assert.equal(result.synced, false);
    assert.equal(result.reason, "unmanaged");
    assert.equal(fs.readFileSync(x.file, "utf8"), before);
    assert.equal(fs.readFileSync(x.receipt, "utf8"), receipt);
    assert.deepEqual((await store.getProvider("codex", x.row.id)).meta, x.row.meta);
  }
});

test("unchanged legacy catalogs acquire a receipt but unknown legacy templates stay untouched", async () => {
  const x = await routedCatalog();
  fs.unlinkSync(x.receipt);
  assert.equal((await refresh({ request, fetchModels: async () => [] })).synced, true);
  assert.ok(fs.existsSync(x.receipt));
  fs.unlinkSync(x.receipt);
  catalog.setCodexOfficialModelsForTests([official(2)]);
  const before = fs.readFileSync(x.file, "utf8");
  await assert.rejects(refresh({ request }), /changed outside/);
  assert.equal(fs.readFileSync(x.file, "utf8"), before);
});

test("expired Skill trash releases names on creation without mutating inventory reads", async () => {
  const skills = require("../src/lib/skills-manager"), cache = require("../src/lib/skills-inventory-cache");
  const row = skills.createLocalSkill("review-local-skill", "Old instructions", []);
  skills.uninstallSkill(row.id);
  assert.throws(() => skills.createLocalSkill(row.directory, "New instructions"), /already exists/);
  skills.restoreSkill(row.id);
  skills.uninstallSkill(row.id);
  const file = path.join(root, ".tokentracker/skills/registry.json"), registry = JSON.parse(fs.readFileSync(file));
  registry.skills[0].trashedAt = Date.now() - 10 * 60000;
  fs.writeFileSync(file, JSON.stringify(registry));
  const trash = path.join(root, ".tokentracker/skills/.trash", registry.skills[0].trashedDirectory);
  const before = fs.readFileSync(file, "utf8"), inventory = await cache.read({ force: true });
  assert.equal(inventory.skills.some(skill => skill.id === row.id), false);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  const recreated = skills.createLocalSkill(row.directory, "New instructions");
  assert.equal(recreated.id, row.id);
  assert.equal(fs.existsSync(trash), false);
  assert.equal(fs.readFileSync(path.join(root, ".tokentracker/skills/managed", row.directory, "SKILL.md"), "utf8"), "New instructions");
  assert.ok((await cache.read()).skills.some(skill => skill.id === row.id));
});
