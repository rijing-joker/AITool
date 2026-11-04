"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const dsh = require("../src/lib/provider-switch/dsh");
const zcode = require("../src/lib/zcode-limits");
const freeLimits = require("../src/lib/proxy/extensions/workbuddy-free-limits");

async function temporaryRoot(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-1031-regression-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

const provider = (slotKey, apiKey, baseURL = "https://fixture.example/v1") => ({
  settingsConfig: { slotKey, provider: { apiKey, baseURL, models: [{ id: "fixture-model" }] } },
});
const livesFrom = writes => Object.fromEntries(writes.map(row => [row.file.id, { content: row.content }]));

async function dshFixture(t) {
  const root = await temporaryRoot(t);
  for (const profile of ["headless", "acp"]) {
    const file = path.join(root, "profiles", profile, "cordis.patch.yml");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, "[]\n");
  }
  const files = dsh.targetFiles(root);
  const lives = Object.fromEntries(files.map(file => [file.id, {
    content: file.id === "credentials"
      ? "version: 1\nrefs: { unmanaged: keep }\nrecords: { official: { kind: grant } }\n"
      : `# ${file.id}\n[]\n`,
  }]));
  const previous = provider("old", "fixture-old-key");
  return { files, previous, lives: livesFrom(dsh.stageProfiles(files, lives, null, previous)) };
}

test("DSH switches every profile using the original shared credentials", async t => {
  const { files, previous, lives } = await dshFixture(t);
  const original = structuredClone(lives);
  const target = provider("new", "fixture-new-key");
  const writes = dsh.stageProfiles(files, lives, previous, target);
  const credentials = writes.find(row => row.file.id === "credentials").content;
  for (const row of writes.filter(row => row.file.id !== "credentials")) {
    const config = dsh.hydrate(dsh.parse(row.content), credentials);
    assert.deepEqual(Object.keys(config.providers), ["new"], row.file.id);
    assert.equal(config.providers.new.apiKey, "fixture-new-key");
    assert.match(row.content, /^# config/);
  }
  assert.deepEqual(dsh.credentialDocument(credentials).refs, { unmanaged: "keep", AITOOL_DSH_NEW: "fixture-new-key" });
  assert.deepEqual(dsh.credentialDocument(credentials).records, { official: { kind: "grant" } });
  assert.deepEqual(lives, original);
});

test("DSH can change a shared slot's key and endpoint across all profiles", async t => {
  const { files, previous, lives } = await dshFixture(t);
  const target = provider("old", "fixture-updated-key", "https://updated.example/v1");
  const writes = dsh.stageProfiles(files, lives, previous, target);
  const credentials = writes.find(row => row.file.id === "credentials").content;
  for (const row of writes.filter(row => row.file.id !== "credentials")) {
    assert.equal(dsh.sameProvider(dsh.hydrate(dsh.parse(row.content), credentials).providers.old, target.settingsConfig.provider), true);
  }
});

test("DSH keeps a shared credential when an outside-edited profile still references it", async t => {
  const { files, previous, lives } = await dshFixture(t);
  const desktop = dsh.parse(lives.config_desktop.content);
  desktop.providers.old.baseURL = "https://outside.example/v1";
  lives.config_desktop.content = dsh.serialize(lives.config_desktop.content, desktop);
  const writes = dsh.stageProfiles(files, lives, previous, provider("new", "fixture-new-key"));
  const credentials = writes.find(row => row.file.id === "credentials").content;
  const updatedDesktop = dsh.hydrate(dsh.parse(writes.find(row => row.file.id === "config_desktop").content), credentials);
  assert.equal(updatedDesktop.providers.old.apiKey, "fixture-old-key");
  assert.equal(updatedDesktop.providers.old.baseURL, "https://outside.example/v1");
  assert.equal(updatedDesktop.providers.new.apiKey, "fixture-new-key");
  for (const row of writes.filter(row => !["credentials", "config_desktop"].includes(row.file.id))) {
    assert.deepEqual(Object.keys(dsh.parse(row.content).providers), ["new"]);
  }
});

test("DSH disconnect clears all owned slots and only their unused credential", async t => {
  const { files, previous, lives } = await dshFixture(t);
  const writes = dsh.stageProfiles(files, lives, previous, null, true);
  for (const row of writes.filter(row => row.file.id !== "credentials")) {
    assert.deepEqual(dsh.parse(row.content).providers, {}, row.file.id);
  }
  const credentials = dsh.credentialDocument(writes.find(row => row.file.id === "credentials").content);
  assert.deepEqual(credentials.refs, { unmanaged: "keep" });
  assert.deepEqual(credentials.records, { official: { kind: "grant" } });
});

async function zcodeFixture(t, family = "bigmodel") {
  const home = await temporaryRoot(t), v2 = path.join(home, ".zcode", "v2");
  await fs.mkdir(v2, { recursive: true });
  await fs.writeFile(path.join(v2, "setting.json"), JSON.stringify({
    providerFamilyDomain: family,
    providerFamilyConnectionSelections: { [family]: { kind: "individual-coding-plan" } },
  }));
  const credentials = {
    "oauth:active_provider": family,
    [`oauth:${family}:user_info`]: JSON.stringify({ id: "account-B" }),
    [`account-provider:coding-plan:account:${family}-individual-coding-plan:account:account-A:api-key`]: "fixture-key-A",
  };
  const save = () => fs.writeFile(path.join(v2, "credentials.json"), JSON.stringify(credentials), { mode: 0o600 });
  await save();
  return { home, v2, family, credentials, save, now: Date.now() };
}

const quotaResponse = now => ({
  ok: true, status: 200, json: async () => ({ code: 200, success: true, data: {
    level: "lite", limits: [{ type: "TOKENS_LIMIT", unit: 3, number: 5, percentage: 17, nextResetTime: now + 86400000 }],
  } }),
});
const unavailable = async () => ({ ok: false, status: 503, text: async () => "Fixture temporarily unavailable" });

test("ZCode does not assign another account's successful quota to the current login", async t => {
  const fixture = await zcodeFixture(t);
  const { home, credentials, now, save } = fixture;
  const options = { home, env: { TOKENTRACKER_ZCODE_DISABLE_LOG_FALLBACK: "1" }, nowMs: now };
  assert.equal((await zcode.fetchZcodeLimits({ ...options, fetchImpl: async () => quotaResponse(now) })).primary_window.used_percent, 17);
  const sameKey = await zcode.fetchZcodeLimits({ ...options, nowMs: now + 1000, fetchImpl: unavailable });
  assert.equal(sameKey.source, "disk-cache");
  assert.equal(sameKey.primary_window.used_percent, 17);
  delete credentials["account-provider:coding-plan:account:bigmodel-individual-coding-plan:account:account-A:api-key"];
  credentials["account-provider:coding-plan:account:bigmodel-individual-coding-plan:account:account-B:api-key"] = "fixture-key-B";
  await save();
  const ownKey = await zcode.fetchZcodeLimits({ ...options, nowMs: now + 2000, fetchImpl: unavailable });
  assert.match(ownKey.error, /503/);
  assert.equal(ownKey.primary_window, undefined);
});

test("ZCode separates unidentified legacy keys and rejects the old login-only cache", async t => {
  const { home, v2, now } = await zcodeFixture(t);
  const config = { provider: { "builtin:bigmodel-coding-plan": { options: { apiKey: "fixture-legacy-A" } } } };
  const save = () => fs.writeFile(path.join(v2, "config.json"), JSON.stringify(config));
  await save();
  const options = { home, env: { TOKENTRACKER_ZCODE_DISABLE_LOG_FALLBACK: "1" }, nowMs: now };
  await zcode.fetchZcodeLimits({ ...options, fetchImpl: async () => quotaResponse(now) });
  assert.equal((await zcode.fetchZcodeLimits({ ...options, fetchImpl: unavailable })).source, "disk-cache");
  config.provider["builtin:bigmodel-coding-plan"].options.apiKey = "fixture-legacy-B";
  await save();
  assert.match((await zcode.fetchZcodeLimits({ ...options, fetchImpl: unavailable })).error, /503/);
  const file = path.join(home, ".tokentracker", "tracker", "zcode-usage-limits-cache.json");
  const cache = JSON.parse(await fs.readFile(file, "utf8"));
  cache["builtin:bigmodel-coding-plan"].identity = "account-B|";
  await fs.writeFile(file, JSON.stringify(cache));
  assert.match((await zcode.fetchZcodeLimits({ ...options, fetchImpl: unavailable })).error, /503/);
});

function logTimestamp(now) {
  const date = new Date(now), pad = (number, width = 2) => String(number).padStart(width, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

for (const family of ["bigmodel", "zai"]) for (const status of [401, 403]) {
  test(`ZCode ${family} account logs do not hide HTTP ${status} authentication failures`, async t => {
    const { home, v2, now } = await zcodeFixture(t, family);
    const logs = path.join(v2, "logs"), timestamp = logTimestamp(now);
    await fs.mkdir(logs);
    await fs.writeFile(path.join(logs, `${timestamp.slice(0, 10)}.log`), `[${timestamp}] [usage-stats] billing/balance 请求完成 ${JSON.stringify({
      success: true, code: 0, providerId: `account:${family}-individual-coding-plan`,
      payload: { code: 0, data: { balances: [{ total_units: 100, used_units: 17, remaining_units: 83, period_end: (now + 86400000) / 1000 }] } },
    })}\n`);
    const recovered = await zcode.fetchZcodeLimits({ home, env: {}, nowMs: now + 1000, fetchImpl: unavailable });
    assert.equal(recovered.source, "zcode-log");
    const expired = await zcode.fetchZcodeLimits({ home, env: {}, nowMs: now + 1000, fetchImpl: async () => ({ ok: false, status }) });
    assert.match(expired.error, /Not authenticated/);
    assert.equal(expired.primary_window, undefined);
    assert.equal(expired.source, undefined);
  });
}

test("WorkBuddy undated refusal overrides a prior local estimate and success starts a new estimate", async t => {
  const root = await temporaryRoot(t), account = { uid: "fixture-account" }, model = freeLimits.MODELS[0], at = Date.now();
  await freeLimits.update("workbuddy-ai", account, model, { at, usage: { prompt_tokens: 10, completion_tokens: 5 } }, { root });
  await freeLimits.update("workbuddy-ai", account, model, { at: at + 1000, refused: true }, { root });
  const refused = (await freeLimits.windows("workbuddy-ai", account, { root, nowMs: at + 2000 }))[0];
  assert.equal(refused.source, "vendor-refusal-unknown");
  assert.equal(refused.refused, true);
  assert.equal(refused.resetAt, null);
  assert.equal(refused.estimatedCap, null);
  await freeLimits.update("workbuddy-ai", account, model, { at: at + 3000, usage: { prompt_tokens: 2, completion_tokens: 3 } }, { root });
  const resumed = (await freeLimits.windows("workbuddy-ai", account, { root, nowMs: at + 4000 }))[0];
  assert.equal(resumed.source, "local-estimate");
  assert.equal(resumed.refused, false);
  assert.equal(resumed.usedTokens, 5);
  assert.equal(resumed.observations, 1);
  assert.equal(resumed.resetAt, new Date(at + 3000 + freeLimits.SPAN).toISOString());
});

test("WorkBuddy keeps a previously confirmed reset on undated refusals and clears exhaustion on success", async t => {
  const root = await temporaryRoot(t), account = { uid: "fixture-account" }, model = freeLimits.MODELS[0], at = Date.now();
  const reset = at + 3600000;
  await freeLimits.update("workbuddy-ai", account, model, { at, refused: true, refusedReset: reset }, { root });
  await freeLimits.update("workbuddy-ai", account, model, { at: at + 1000, refused: true }, { root });
  const refused = (await freeLimits.windows("workbuddy-ai", account, { root, nowMs: at + 2000 }))[0];
  assert.equal(refused.source, "vendor-refusal");
  assert.equal(refused.resetAt, new Date(reset).toISOString());
  await freeLimits.update("workbuddy-ai", account, model, { at: at + 3000, usage: { prompt_tokens: 2, completion_tokens: 3 } }, { root });
  assert.equal((await freeLimits.windows("workbuddy-ai", account, { root, nowMs: at + 4000 }))[0].refused, false);
});
