"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const kimi = require("../src/lib/provider-switch/kimi");
const refs = require("../src/lib/provider-switch/kimi-model-references");

const provider = { type: "openai", api_key: "fixture-key", base_url: "https://fixture.test/v1" };
const model = (owner, extra = {}) => ({ provider: owner, model: "fixture-model", max_context_size: 8192, capabilities: ["thinking"], support_efforts: ["medium", "high"], off_effort: "none", ...extra });
function document() {
  return {
    providers: { keep: provider, relay: provider },
    models: { kept: model("keep"), poolOnly: model("relay"), unused: model("relay") },
    default_model: "kept",
    secondary_model: { default_model: "kept", default_effort: "medium", models: { kept: "default", poolOnly: "specialist" }, user_hint: "keep this" },
    future_setting: { untouched: true },
  };
}
async function fixture(t, doc = document()) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-kimi-pool-"));
  t.mock.method(os, "homedir", () => root);
  const home = path.join(root, ".kimi-code");
  await fs.mkdir(path.join(home, "credentials"), { recursive: true });
  const configPath = path.join(home, "config.toml");
  await fs.writeFile(configPath, kimi.serializeDocument(doc), { mode: 0o600 });
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return { root, home, configPath, options: { home } };
}

test("pool-only references protect ordinary deletion, editing and disconnection", () => {
  const doc = document(), before = structuredClone(doc);
  assert.throws(() => kimi.applyProvider(doc, "relay", null), /poolOnly.*still selected/);
  assert.throws(() => kimi.stageProvider(doc, "relay", { provider, models: { unused: model("relay") } }), /poolOnly.*still selected/);
  assert.throws(() => kimi.disconnectDocument(doc, "relay", { provider }), /poolOnly.*still selected/);
  assert.deepEqual(doc, before);
  const next = kimi.stageProvider(doc, "relay", { provider, models: { poolOnly: model("relay") } });
  assert.equal(next.models.unused, undefined);
  assert.deepEqual(next.secondary_model, before.secondary_model);
  assert.deepEqual(next.future_setting, before.future_setting);
});

test("legacy secondary model is protected; an explicit pool requires the new default field", () => {
  const doc = document();
  doc.secondary_model = { model: "poolOnly", default_effort: "high" };
  assert.throws(() => kimi.disconnectDocument(doc, "relay"), /secondary model pool/);
  assert.equal(refs.validateModelReferences(doc), doc);
  doc.secondary_model.models = { poolOnly: "legacy" };
  assert.throws(() => refs.validateModelReferences(doc), /default_model is required/);
});

test("pool validation matches native defaults, descriptions and effective thinking capabilities", () => {
  for (const patch of [
    { models: { poolOnly: "only" } },
    { default_model: "kept", models: {} },
    { models: { kept: "default", absent: "missing" } },
    { models: { kept: 42 } },
  ]) {
    const doc = document();
    doc.secondary_model = { ...doc.secondary_model, ...patch };
    assert.throws(() => refs.validateModelReferences(doc), /secondary_model/);
  }
  const doc = document();
  doc.models.poolOnly.overrides = { support_efforts: ["high"] };
  assert.throws(() => refs.validateModelReferences(doc), /default_effort.*poolOnly/);
  doc.secondary_model.default_effort = " ON ";
  assert.equal(refs.validateModelReferences(doc), doc, "native on selects each model's own effort");
  doc.secondary_model.default_effort = "off";
  doc.models.poolOnly.overrides.capabilities = ["always_thinking"];
  assert.throws(() => refs.validateModelReferences(doc), /default_effort.*poolOnly/);
  doc.secondary_model.default_effort = "high";
  doc.models.poolOnly.overrides = { capabilities: [], adaptive_thinking: true };
  assert.equal(refs.validateModelReferences(doc), doc);
  doc.models.poolOnly.overrides.adaptive_thinking = false;
  assert.throws(() => refs.validateModelReferences(doc), /default_effort.*poolOnly/, "effort metadata alone does not prove thinking support");
});

test("official removal and model refresh reject pool damage before config or credentials change", async t => {
  const doc = document();
  doc.providers.relay = { type: "kimi", base_url: "https://api.kimi.com/coding/v1", oauth: { key: "oauth/fixture" } };
  const x = await fixture(t, doc), original = await fs.readFile(x.configPath, "utf8");
  const credentialPath = path.join(x.home, "credentials", "fixture.json");
  await fs.writeFile(credentialPath, '{"access_token":"fixture"}\n', { mode: 0o600 });
  const credential = await fs.readFile(credentialPath, "utf8");
  await assert.rejects(kimi.removeOauthAccount("relay", x.options), /poolOnly.*still selected/);
  await assert.rejects(kimi.updateOauthModels("relay", { unused: model("relay") }, x.options), /poolOnly.*still selected/);
  await assert.rejects(kimi.updateOauthModels("relay", { poolOnly: model("relay", { support_efforts: ["high"] }) }, x.options), /default_effort.*poolOnly/);
  await assert.rejects(kimi.saveOauthLogin({ accountId: "relay", credentialPath, credential: { access_token: "replacement" }, baseUrl: "https://api.kimi.com/coding/v1", oauth: { key: "oauth/fixture" }, models: { poolOnly: model("relay", { support_efforts: ["high"] }) } }, x.options), /default_effort.*poolOnly/);
  assert.equal(await fs.readFile(x.configPath, "utf8"), original);
  assert.equal(await fs.readFile(credentialPath, "utf8"), credential);
});

test("official restoration validates retained pool effort and succeeds with a compatible snapshot", async t => {
  const doc = document();
  delete doc.providers.relay;
  delete doc.models.poolOnly;
  delete doc.models.unused;
  const x = await fixture(t, doc), original = await fs.readFile(x.configPath, "utf8");
  const snapshot = { provider: { type: "kimi", base_url: "https://api.kimi.com/coding/v1", oauth: { key: "oauth/fixture" } }, models: { poolOnly: model("relay", { support_efforts: ["high"] }) } };
  await assert.rejects(kimi.restoreOauthAccount("relay", snapshot, x.options), /default_effort.*poolOnly/);
  assert.equal(await fs.readFile(x.configPath, "utf8"), original);
  snapshot.models.poolOnly.support_efforts.push("medium");
  await kimi.restoreOauthAccount("relay", snapshot, x.options);
  assert.deepEqual(JSON.parse(JSON.stringify((await kimi.readDocument(x.options)).secondary_model)), doc.secondary_model);
});

test("native editor rejects a dangling pool in the real provider API and retains both stores", async t => {
  const x = await fixture(t);
  const prior = process.env.KIMI_CODE_HOME;
  process.env.KIMI_CODE_HOME = x.home;
  t.after(() => { if (prior === undefined) delete process.env.KIMI_CODE_HOME; else process.env.KIMI_CODE_HOME = prior; });
  const { handleProviderSwitchApiRequest } = require("../src/lib/provider-switch/api");
  const store = require("../src/lib/provider-switch/store");
  const row = await store.createProvider("kimi", { name: "Fixture", settingsConfig: { slotKey: "relay", provider, models: { poolOnly: model("relay"), unused: model("relay") } } });
  const before = await kimi.readDocument(x.options), edited = structuredClone(before);
  edited.secondary_model.models.absent = "invalid";
  const body = { app: "kimi", settingsConfig: row.settingsConfig, editor: { base: before, edited } };
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  Object.assign(req, { method: "PUT", headers: {}, url: `/api/provider-switch/providers/${row.id}` });
  const res = { writeHead(status) { this.status = status; }, end(value) { this.body = JSON.parse(value); } };
  const original = await fs.readFile(x.configPath, "utf8");
  await handleProviderSwitchApiRequest(req, res, new URL(req.url, "http://localhost"), { isAuthorizedLocalMutation: () => true });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /secondary_model.models.*absent/);
  assert.equal(await fs.readFile(x.configPath, "utf8"), original);
  assert.deepEqual(await store.getProvider("kimi", row.id), row);
});
