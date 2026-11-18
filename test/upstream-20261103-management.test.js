"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
async function fixture(t) { const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-1103-management-")); t.after(() => fs.rm(home, { recursive: true, force: true })); t.mock.method(os, "homedir", () => home); return home; }

test("native API errors expose localization codes and preserve invalid or conflicting files", async t => {
  const home = await fixture(t), { Readable } = require("node:stream"), { handleProviderSwitchApiRequest } = require("../src/lib/provider-switch/api");
  const request = async (route, method, body) => {
    const req = Readable.from([Buffer.from(JSON.stringify(body || {}))]); req.method = method;
    let status, payload;
    const res = { writeHead: value => { status = value; }, end: value => { payload = JSON.parse(value); } };
    await handleProviderSwitchApiRequest(req, res, new URL(`http://127.0.0.1/api/provider-switch/${route}`), { isAuthorizedLocalMutation: () => true });
    return { status, payload };
  };
  assert.equal((await request("environments", "PUT", { app: "codex", directory: "relative" })).payload.code, "NATIVE_DIRECTORY_ABSOLUTE");
  assert.equal((await request("environments", "PUT", { app: "codex", directory: path.join(home, "missing") })).payload.code, "NATIVE_DIRECTORY_EXISTING");
  const conflict = await request("environments", "PUT", { app: "codex", directory: "", revision: "stale" });
  assert.equal(conflict.status, 409); assert.equal(conflict.payload.code, "NATIVE_CONFIG_CONFLICT");
  const dir = path.join(home, ".zcode/v2"); await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, "provider_config.json"), catalog = { schemaVersion: 1, config: { modelConfigRules: { providerModelRules: [] } } };
  await fs.writeFile(file, JSON.stringify(catalog));
  const before = (await request("zcode/native", "GET")).payload;
  const invalid = await request("zcode/native", "PUT", { revision: before.revision, files: [{ id: "catalog", content: JSON.stringify({ ...catalog, schemaVersion: 2 }) }] });
  assert.equal(invalid.status, 400); assert.equal(invalid.payload.code, "NATIVE_SCHEMA_UNSUPPORTED");
  const restore = await request("zcode/native", "POST", { revision: "stale", recovery: "" });
  assert.equal(restore.status, 409); assert.equal(restore.payload.code, "NATIVE_CONFIG_CONFLICT");
  assert.deepEqual(JSON.parse(await fs.readFile(file)), catalog);
});

test("configuration environments isolate presets, projections, backups and concurrent roots", async t => {
  const home = await fixture(t), envs = require("../src/lib/provider-switch/config-environments"), paths = require("../src/lib/provider-switch/paths"), mcp = require("../src/lib/provider-switch/mcp");
  const roots = [path.join(home, "wsl-A", ".codex"), path.join(home, "wsl-B", ".codex")]; await Promise.all(roots.map(root => fs.mkdir(root, { recursive: true })));
  const seen = await Promise.all(roots.map(directory => envs.run({ codex: directory }, async () => {
    await new Promise(resolve => setImmediate(resolve));
    const store = require("../src/lib/provider-switch/store");
    await store.createProvider("codex", { name: "fixture", settingsConfig: { config: { model: "fixture" } } });
    assert.equal(paths.targetFiles("codex")[0].path, path.join(directory, "config.toml"));
    assert.equal(mcp.mcpLiveFiles().codex.path, path.join(directory, "config.toml"));
    assert.equal(require("../src/lib/provider-switch/prompts").promptFilePath("codex"), path.join(directory, "AGENTS.md"));
    return paths.storePath();
  })));
  assert.notEqual(seen[0], seen[1]); assert.equal(paths.storePath(), path.join(home, ".aitool/provider-switch/providers.json"));
  const status = await envs.status(); await envs.select({ app: "codex", directory: roots[0], revision: status.revision });
  await assert.rejects(envs.select({ app: "codex", directory: roots[1], revision: status.revision }), /changed/);
  assert.equal((await envs.status()).roots.codex, roots[0]);
});

test("ZCode native schema preserves outside fields, rejects conflicts and restores verified backups", async t => {
  const home = await fixture(t), root = path.join(home, ".zcode/v2"); await fs.mkdir(root, { recursive: true });
  const catalog = { schemaVersion: 1, user: "keep", config: { modelConfigRules: { providerModelRules: [{ providerId: "mine", modelId: "fixture", config: { properties: { contextWindow: 200000 }, optionSpecs: { reasoningLevel: { values: ["low", "high"] } } } }] } } };
  const file = path.join(root, "provider_config.json"); await fs.writeFile(file, JSON.stringify(catalog)); await fs.writeFile(path.join(root, "setting.json"), '{"defaultSubagentModel":"mine/fixture","user":"keep"}');
  const native = require("../src/lib/provider-switch/zcode-native"), before = await native.snapshot(); assert.equal(before.supported, true);
  const edited = structuredClone(catalog); edited.config.modelConfigRules.providerModelRules[0].config.optionSpecs.maxOutputTokens = { max: 1024, map: '{"max_tokens": maxOutputTokens}' };
  const saved = await native.save({ revision: before.revision, files: [{ id: "catalog", content: JSON.stringify(edited) }] });
  assert.equal(JSON.parse(await fs.readFile(file)).user, "keep"); assert.equal((await fs.stat(saved.backups[0])).mode & 0o777, 0o600);
  await assert.rejects(native.save({ revision: before.revision, files: [] }), /changed/);
  await native.restore({ recovery: saved.recovery, revision: saved.revision }); assert.deepEqual(JSON.parse(await fs.readFile(file)), catalog);
  const bad = structuredClone(edited); bad.config.modelConfigRules.providerModelRules[0].config.properties.maxOutputTokens = 100;
  assert.throws(() => native.validate("catalog", JSON.stringify(bad)), /optionSpecs/);
});

test("tags distinguish duplicate names and reject changed authoritative credential identities", async t => {
  const home = await fixture(t), { createTagStore, identity } = require("../src/lib/proxy/credential-tags");
  const file = path.join(home, "tags.json"), tags = createTagStore(file), rows = [{ id: "same.json", auth_index: "A", provider: "codex", email: "same@fixture" }, { id: "same.json", auth_index: "B", provider: "codex", email: "same@fixture" }];
  assert.notEqual(identity(rows[0]), identity(rows[1]));
  const selection = [{ authIndex: "A", identity: identity(rows[0]) }]; await tags.set(selection, [" team ", "team"], rows);
  const decorated = await tags.decorate(rows); assert.deepEqual(decorated[0].tags, ["team"]); assert.deepEqual(decorated[1].tags, []);
  await assert.rejects(tags.set(selection, ["wrong"], [{ ...rows[0], email: "new@fixture" }]), /changed/);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
});

test("Hub descriptions only use cached metadata and invalidate after config changes", async t => {
  const home = await fixture(t), { createMetadataCache } = require("../src/lib/provider-switch/mcp-hub-metadata");
  const file = path.join(home, "metadata.json"), cache = createMetadataCache({ file }), row = { id: "fixture", name: "Search", server: { command: "fixture", env: { TOKEN: "private-fixture-secret" } } };
  assert.match(await cache.instructions([row]), /Search/);
  await cache.remember(row, { title: "private-fixture-secret tool server" }, [{ name: "search", description: "Find docs" }]);
  assert.match(await cache.instructions([row]), /Find docs/); assert.doesNotMatch(await fs.readFile(file, "utf8"), /private-fixture-secret/);
  assert.doesNotMatch(await cache.instructions([{ ...row, server: { ...row.server, args: ["changed"] } }]), /Find docs/);
});

test("environment refs supplement only missing values on explicit checks, in memory", async () => {
  const { resolveEnvironment, cachedEnvironment } = require("../src/lib/provider-switch/mcp-envrefs"), env = { SHELL: "/bin/sh", PATH: "fixture-envrefs", PRESENT: "process-value" };
  let calls = 0;
  assert.equal(cachedEnvironment(env).MISSING, undefined);
  const runner = async (file, args) => { calls++; assert.equal(file, "/bin/sh"); assert.match(args[2], /AITOOL_ENVREFS/); return { stdout: "Profile greeting\n\0AITOOL_ENVREFS\0MISSING\0supplement\0" }; };
  const result = await resolveEnvironment({ env: { MISSING: "${MISSING}", PRESENT: "${PRESENT}" } }, { env, runner });
  assert.equal(result.PRESENT, "process-value"); assert.equal(result.MISSING, "supplement");
  await resolveEnvironment({ env: { MISSING: "${MISSING}" } }, { env, runner }); assert.equal(calls, 1);
});

test("specific account pin requests fail before model discovery or inference", async t => {
  const home = await fixture(t); let calls = 0;
  const controller = require("../src/lib/proxy/fingerprint").createController({ root: home, settings: { readConfig: () => ({ access: { "api-keys": ["fixture-key"] } }), getServerPort: () => 1 }, fetchImpl: async () => { calls++; throw new Error("unexpected network"); } });
  await assert.rejects(controller.start({ accountId: "fixture", model: "fixture" }), /unavailable/);
  await assert.rejects(controller.models(0, { authIndex: "fixture" }), /unavailable/); assert.equal(calls, 0);
  assert.equal((await controller.status()).capabilities.accountPin, false);
});

test("OpenCode Free aliases refused names with collisions, history and tool choice", () => {
  const { buildRequest } = require("../src/lib/proxy/opencode-free/server");
  for (const protocol of ["chat", "responses"]) {
    const names = ["ReportFindings", "ScheduleWakeup", "findings_report", "RunTerminal", "mcp__ide__terminal_run"];
    const body = { model: "fixture", tools: names.map(name => ({ type: "function", function: { name, parameters: { type: "object" } } })), messages: [{ role: "assistant", tool_calls: [{ id: "c", type: "function", function: { name: "ReportFindings", arguments: "{}" } }] }], tool_choice: { type: "function", function: { name: "ScheduleWakeup" } } };
    const result = buildRequest(body, { id: "fixture", protocol });
    assert.equal(result.aliasToOriginal.get("findings_report_2"), "ReportFindings"); assert.equal(result.aliasToOriginal.get("RunConsole"), "RunTerminal");
    assert.equal(result.payload.tool_choice.function?.name || result.payload.tool_choice.name, "wakeup_schedule");
    assert.equal(protocol === "responses" ? result.payload.input[0].name : result.payload.messages.find(row => row.tool_calls)?.tool_calls[0].function.name, "findings_report_2");
    assert.equal(body.tools[0].function.name, "ReportFindings");
  }
});

test("ZCode legacy output properties remain editable without accepting new misplaced budgets", () => {
  const native = require("../src/lib/provider-switch/zcode-native");
  const before = { schemaVersion: 1, config: { modelConfigRules: { providerModelRules: [{ providerId: 'fixture', modelId: 'old', config: { properties: { maxOutputTokens: 200 }, optionSpecs: {} } }] } } };
  const next = structuredClone(before); next.config.modelConfigRules.providerModelRules[0].config.optionSpecs.reasoningLevel = { values: ['high'] };
  native.validate('catalog', JSON.stringify(next), JSON.stringify(before));
  next.config.modelConfigRules.providerModelRules[0].config.properties.maxOutputTokens = 300;
  assert.throws(() => native.validate('catalog', JSON.stringify(next), JSON.stringify(before)), /optionSpecs/);
});

test("external root skill locks support update while keeping the handover identity and refusing edits", async t => {
  const home = await fixture(t), dir = path.join(home, '.agents/skills/fixture'), locks = path.join(home, '.agents/.skill-lock.json');
  const priorCodex = process.env.CODEX_HOME; process.env.CODEX_HOME = path.join(home, '.codex'); t.after(() => { if (priorCodex === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = priorCodex; });
  await fs.mkdir(dir, { recursive: true }); const marker = path.join(dir, 'SKILL.md'); await fs.writeFile(marker, '---\nname: fixture\n---\nOriginal');
  await fs.writeFile(locks, JSON.stringify({ skills: { fixture: { sourceType: 'github', source: 'fixture/repo', skillPath: 'SKILL.md', sourceRef: 'master', installedAt: new Date().toISOString() } } }));
  const origin = require('../src/lib/external-skill-origin'); assert.equal(origin.externalOrigin('fixture', dir).sourceDirectory, '.');
  const manager = require('../src/lib/skills-manager'), registry = path.join(home, '.tokentracker/skills/registry.json');
  const moved = manager.handOverSharedSkills(['fixture']); assert.equal(moved.results[0].ok, true, JSON.stringify(moved));
  const row = JSON.parse(await fs.readFile(registry)).skills[0]; const dest = path.join(home, '.tokentracker/skills/managed/fixture');
  t.mock.method(global, 'fetch', async () => new Response('---\nname: fixture\n---\nUpdated'));
  const updated = await manager.installSkill({ repoOwner: 'fixture', repoName: 'repo', directory: '.', repoBranch: 'master' }, row.targets, { branch: 'master', commit: 'a'.repeat(40), tree: [{ type: 'blob', path: 'SKILL.md', sha: 'new' }] }, { expectExistingId: row.id });
  assert.equal(updated.id, row.id); assert.equal(updated.directory, 'fixture'); assert.equal(updated.sharedHandover, row.sharedHandover); assert.equal(updated.externalOrigin, undefined);
  assert.match(await fs.readFile(path.join(dest, 'SKILL.md'), 'utf8'), /Updated/);
  assert.equal(manager.handBackSharedSkill(row.id).ok, true);
  await fs.writeFile(marker, 'User changed it'); await fs.utimes(marker, new Date(Date.now() + 10000), new Date(Date.now() + 10000)); assert.equal(origin.externalOrigin('fixture', dir), null);
});

test("routing samples assign unique credentials and keep duplicate keys unassigned", async () => {
  const { routingStats } = await require('./helpers/load-dashboard-module').loadDashboardModule('dashboard/src/lib/routing-stats.js');
  const groups = [{ priority: 5, keys: [{ 'api-key': 'A', priority: 9 }, { 'api-key': 'B' }] }, { priority: 1, keys: [{ 'api-key': 'B' }] }];
  const rows = await routingStats('codex-api-key', groups, [{ provider: 'codex', source_hash: 'A', failed: true }, { provider: 'codex', source_hash: 'B' }, { provider: 'claude', source_hash: 'A' }], async key => key);
  assert.equal(rows[0].priority, 9); assert.equal(rows[0].requests, 1); assert.equal(rows[0].failed, 1); assert.equal(rows[1].requests + rows[2].requests, 0);
});
