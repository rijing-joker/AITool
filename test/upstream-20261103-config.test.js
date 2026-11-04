"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const additive = require("../src/lib/provider-switch/additive");
const { resolve, toNative } = require("../src/lib/provider-switch/opencode-provider");
const v1 = { npm: "@ai-sdk/openai-compatible", options: { baseURL: "https://fixture.example/v1", apiKey: "fixture-key" }, models: { second: { modalities: { input: ["text", "image"], output: ["text"] }, cost: { input: 1, output: 2, cache_read: 0.1 }, variants: { fast: { reasoningEffort: "high", service_tier: "priority", extraBody: { service_tier: "priority" } } } }, first: { limit: { context: 100 } } } };
const row = provider => ({ name: "fixture", settingsConfig: { slotKey: "fixture", provider, modelId: "fixture/second" } });

test("OpenCode native conversion preserves order, split variants and SDK defaults", () => {
  const native = toNative(v1);
  assert.equal(native.package, "aisdk:@ai-sdk/openai-compatible");
  assert.deepEqual(Object.keys(native.models), ["second", "first"]);
  assert.deepEqual(native.models.second.capabilities.input, ["text", "image"]);
  assert.equal(native.models.second.variants[0].body.service_tier, "priority");
  assert.equal(native.models.second.variants[0].settings.reasoningEffort, "high");
  assert.deepEqual(toNative(native), native);
  assert.equal(resolve({ package: "aisdk:@ai-sdk/openai" }).baseURL, resolve({ npm: "@ai-sdk/openai" }).baseURL);
});

test("OpenCode providers takes the entire duplicate entry and saves native layout", () => {
  const native = toNative(v1);
  native.settings.apiKey = "fixture-native-key";
  const live = { model: "fixture/second", provider: { fixture: v1 }, providers: { fixture: native, user: { package: "custom", settings: { baseURL: "https://user.example" } } } };
  const imported = additive.extractAdditive("opencode", live);
  assert.equal(imported.provider.settings.apiKey, "fixture-native-key");
  const changed = row({ ...v1, options: { ...v1.options, apiKey: "fixture-updated" } });
  const projected = additive.projectAdditive("opencode", { prev: row(native), target: changed, live });
  assert.equal(projected.providers.fixture.settings.apiKey, "fixture-updated");
  assert.deepEqual(projected.providers.user, live.providers.user);
  assert.deepEqual(projected.provider.fixture, v1);
  const nativeOnly = { providers: { fixture: native }, model: "fixture/second" };
  assert.equal(additive.extractAdditive("opencode", nativeOnly).slotKey, "fixture");
  const edited = structuredClone(nativeOnly);
  edited.providers.fixture.models.second.variants.push({ id: "user-variant", settings: { timeout: 3000 }, body: { custom: true } });
  const plan = additive.planSaveAdditive("opencode", row(native), edited, nativeOnly, "fixture");
  assert.equal(plan.changes.length, 0);
  assert.equal(plan.rowSettings.provider.models.second.variants.at(-1).id, "user-variant");
});

test("OpenCode disconnect removes proved-owned duplicates and keeps outside edits", () => {
  const native = toNative(v1);
  const live = { provider: { fixture: v1 }, providers: { fixture: native }, model: "fixture/second" };
  const removed = additive.disconnectAdditive("opencode", { prev: row(v1), live });
  assert.equal(removed.provider.fixture, undefined);
  assert.equal(removed.providers.fixture, undefined);
  live.provider.fixture = { ...v1, name: "outside" };
  assert.equal(additive.disconnectAdditive("opencode", { prev: row(v1), live }).provider.fixture.name, "outside");
});

test("OpenCode three-way global entry edits follow a live container migration", () => {
  const before = { npm: "@ai-sdk/openai", options: { apiKey: "old" } };
  const after = { ...before, options: { apiKey: "new" } };
  const change = { path: ["provider", "other"], before: toNative(before), after };
  const lives = { config: { exists: true, content: JSON.stringify({ providers: { other: toNative(before) }, user: "keep" }) } };
  assert.equal(additive.additiveConflicts("opencode", [change], lives)[0].conflict, false);
  const applied = JSON.parse(additive.applyAdditiveChanges("opencode", lives, [change]).config.content);
  assert.equal(applied.providers.other.settings.apiKey, "new");
  assert.equal(applied.provider, undefined); assert.equal(applied.user, "keep");
  lives.config.content = JSON.stringify({ providers: { other: toNative({ ...before, options: { apiKey: "outside" } }) } });
  assert.equal(additive.additiveConflicts("opencode", [change], lives)[0].conflict, true);
});
