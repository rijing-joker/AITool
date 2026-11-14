"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { parse } = require("smol-toml");
const { projectCodex, normalizeCodexStash } = require("../src/lib/provider-switch/targets");
const catalog = require("../src/lib/provider-switch/catalog");
catalog.setCodexOfficialModelsForTests([]);
const custom = model => ({ category: "custom", settingsConfig: { auth: { OPENAI_API_KEY: "fixture" }, config: { model_provider: "custom", model, model_providers: { custom: { name: "Fixture", base_url: "https://fixture.invalid/v1", wire_api: "responses" } } } } });
const official = { category: "official", settingsConfig: { config: { model_provider: "openai" } } };

for (const profileBlock of [
  '[profiles."work.project"]\n# preserve this comment\nmodel_provider = "openai"\nmodel = "old"\nmodel_reasoning_effort = "low"\n[profiles."work.project".sandbox_workspace_write]\nnetwork_access = true\n',
  '[profiles]\n"work.project" = { model_provider = "openai", model = "old", model_reasoning_effort = "low", sandbox_workspace_write = { network_access = true } }\n',
]) {
  test(`Codex profile survives repeated switches, serialization and restore (${profileBlock.startsWith('[profiles]') ? 'inline' : 'block'})`, () => {
    const live = 'profile = "work.project"\nforced_login_method = "chatgpt"\ncli_auth_credentials_store = "keyring"\nnotify = ["keep"]\n' + profileBlock;
    const a = custom("model-a"), b = custom("model-b");
    const first = projectCodex({ target: a, liveToml: live, liveAuth: {} });
    const doc = parse(first.configToml);
    assert.equal(doc.profile, "work.project"); assert.equal(doc.profiles[doc.profile].model_provider, "custom");
    assert.equal(doc.profiles[doc.profile].model, "model-a");
    assert.equal(doc.profiles[doc.profile].model_reasoning_effort, "low");
    assert.equal(doc.profiles[doc.profile].sandbox_workspace_write.network_access, true);
    assert.equal(doc.forced_login_method, "api"); assert.equal(doc.cli_auth_credentials_store, "file");
    if (profileBlock.includes("# preserve")) assert.match(first.configToml, /# preserve this comment/);
    const stash = normalizeCodexStash(JSON.parse(JSON.stringify(first.stashNext)));
    const second = projectCodex({ prev: a, target: b, liveToml: first.configToml, stash });
    assert.equal(parse(second.configToml).profiles[doc.profile].model, "model-b");
    const restored = projectCodex({ prev: b, target: official, liveToml: second.configToml, stash: second.stashNext || stash });
    const final = parse(restored.configToml);
    assert.deepEqual(final.profiles, parse(live).profiles);
    assert.equal(final.forced_login_method, "chatgpt"); assert.equal(final.cli_auth_credentials_store, "keyring");
    assert.deepEqual(final.notify, ["keep"]); assert.equal(restored.stashNext.routing, undefined);
  });
}

test("Codex recovery preserves outside edits and records an explicitly replaced value for later restore", () => {
  const a = custom("model-a"), b = custom("model-b");
  const first = projectCodex({ target: a, liveToml: 'profile="work"\n[profiles.work]\nmodel="old"\nmodel_provider="openai"\n', liveAuth: {} });
  const edited = first.configToml.replace(/model = "model-a"/g, 'model = "outside"');
  const restore = projectCodex({ prev: a, target: official, liveToml: edited, stash: first.stashNext });
  assert.equal(parse(restore.configToml).profiles.work.model, "outside");
  const next = projectCodex({ prev: a, target: b, liveToml: edited, stash: first.stashNext });
  const final = projectCodex({ prev: b, target: official, liveToml: next.configToml, stash: next.stashNext });
  assert.equal(parse(final.configToml).profiles.work.model, "outside");
});

test("a Codex profile journal written before a failed live write remains retryable", () => {
  const live = 'profile="work"\n[profiles.work]\nmodel_provider="openai"\nmodel="old"\n';
  const target = custom("new");
  const failed = projectCodex({ target, liveToml: live });
  const retry = projectCodex({ target, liveToml: live, stash: failed.stashNext });
  const final = projectCodex({ prev: target, target: official, liveToml: retry.configToml, stash: retry.stashNext || failed.stashNext });
  assert.deepEqual(parse(final.configToml).profiles, parse(live).profiles);
  assert.throws(() => projectCodex({ target, liveToml: 'profile="missing"\n' }), /profile/);
  assert.throws(() => normalizeCodexStash({ version: 1, logins: {}, routing: { version: 1, entries: [{ path: ["notify"], before: { exists: false }, after: { exists: false } }] } }), /recovery/);
});

test("Codex catalog respects the selected profile's context settings", () => {
  const target = { ...custom("new"), meta: { codexCatalogModels: [{ model: "new", contextWindow: 200000 }] } };
  const result = projectCodex({ target, liveToml: 'profile="work"\n[profiles.work]\nmodel_provider="openai"\nmodel_context_window=300000\nmodel_auto_compact_token_limit=250000\n' });
  if (result.catalog.action === "write") {
    assert.equal(result.catalog.options.contextWindow, 300000);
    assert.equal(result.catalog.options.autoCompactTokenLimit, 250000);
  } else assert.fail("fixture must exercise catalog generation");
});

test("provider-owned profile effort restores the user's value when the next provider leaves it unspecified", () => {
  const a = custom("a"), b = custom("b"); a.settingsConfig.config.model_reasoning_effort = "high";
  const first = projectCodex({ target: a, liveToml: 'profile="work"\n[profiles.work]\nmodel_provider="openai"\nmodel_reasoning_effort="low"\n' });
  assert.equal(parse(first.configToml).profiles.work.model_reasoning_effort, "high");
  const next = projectCodex({ prev: a, target: b, liveToml: first.configToml, stash: first.stashNext });
  assert.equal(parse(next.configToml).profiles.work.model_reasoning_effort, "low");
});
