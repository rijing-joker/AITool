"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { test } = require("node:test");
const envs = require("../src/lib/provider-switch/config-environments");
const paths = require("../src/lib/provider-switch/paths");
const kimi = require("../src/lib/provider-switch/kimi");
const store = require("../src/lib/provider-switch/store");
const mcp = require("../src/lib/provider-switch/mcp");

async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-native-save-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  t.mock.method(os, "homedir", () => home);
  for (const [key, value] of Object.entries({ HOME: home, USERPROFILE: home, KIMI_CODE_HOME: path.join(home, ".kimi-code") })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  return home;
}

test("client settings revisions reject writes from another configuration directory", async t => {
  const home = await fixture(t);
  const alternate = path.join(home, "alternate-claude");
  const settings = '{"language":"English"}\n';
  await fs.mkdir(path.join(home, ".claude"));
  await fs.mkdir(alternate);
  await fs.writeFile(path.join(home, ".claude", "settings.json"), settings);
  await fs.writeFile(path.join(alternate, "settings.json"), settings);
  const options = require("../src/lib/provider-switch/client-options");
  const original = await envs.run({}, async () => ({
    args: await options.readArgs(),
    language: await options.readLanguage(),
    cache: await options.readCacheTtl(),
  }));
  await envs.run({ claude: alternate }, async () => {
    const next = await options.readArgs();
    assert.notEqual(next.revision, original.args.revision, "missing files still belong to different environments");
    const conflict = error => error.statusCode === 409;
    await assert.rejects(options.setArgs("claude", ["--verbose"], original.args.revision), conflict);
    await assert.rejects(options.setLanguage("French", original.language.revision), conflict);
    await assert.rejects(options.setCacheTtl({ promptCacheTtl: "1h" }, original.cache.revision), conflict);
    assert.equal(await fs.readFile(path.join(alternate, "settings.json"), "utf8"), settings);
    await options.setArgs("claude", ["--verbose"], next.revision);
    assert.deepEqual(await options.launchArgs("claude"), ["--verbose"]);
  });
  assert.deepEqual((await envs.run({}, () => options.readArgs())).args, {});
  assert.equal(await fs.readFile(path.join(home, ".claude", "settings.json"), "utf8"), settings);
});

function document() {
  return {
    default_model: "official/m",
    providers: {
      "managed:kimi-code": { type: "kimi", base_url: "https://api.kimi.com/coding/v1", oauth: { key: "oauth/kimi-code" } },
      relay: { type: "openai", base_url: "https://before.example/v1", api_key: "old-key" },
    },
    models: {
      "official/m": { provider: "managed:kimi-code", model: "official", max_context_size: 8192 },
      "relay/m": { provider: "relay", model: "relay-model", max_context_size: 8192 },
    },
  };
}

async function writeConfig(home, doc) {
  await fs.mkdir(home, { recursive: true });
  await fs.writeFile(path.join(home, "config.toml"), kimi.serializeDocument(doc));
}

async function request(route, method, body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body || {}))]);
  req.method = method;
  let status, payload;
  const res = { writeHead(value) { status = value; }, end(value) { payload = JSON.parse(value); } };
  const handled = await require("../src/lib/provider-switch/api").handleProviderSwitchApiRequest(
    req, res, new URL(`http://localhost/api/provider-switch/${route}`), { isAuthorizedLocalMutation: () => true },
  );
  assert.equal(handled, true);
  return { status, payload };
}

async function selectedKimi(t, doc = document()) {
  const home = await fixture(t), root = path.join(home, "alternate-kimi"), roots = { kimi: root };
  await writeConfig(root, doc);
  await fs.mkdir(path.join(home, ".aitool", "provider-switch"), { recursive: true });
  await fs.writeFile(path.join(home, ".aitool", "provider-switch", "config-environments.json"), JSON.stringify(roots));
  const row = await envs.run(roots, () => store.createProvider("kimi", {
    name: "Relay", settingsConfig: { slotKey: "relay", provider: doc.providers.relay, models: { "relay/m": doc.models["relay/m"] } },
  }));
  return { home, root, roots, row };
}

function saveBody(base, edited, onConflict) {
  return { app: "kimi", settingsConfig: { slotKey: "relay", provider: edited.providers.relay,
    models: Object.fromEntries(Object.entries(edited.models).filter(([, model]) => model.provider === "relay")) },
  editor: { base, edited, ...(onConflict ? { onConflict } : {}) } };
}

test("three-way TOML merging accepts an outside deletion of an untouched JSON editor table", () => {
  const { mergeDocument, equalDocument } = require("../src/lib/provider-switch/three-way-document");
  const base = kimi.parseDocument('custom = { enabled = true, options = { mode = "fixture" } }');
  const edited = JSON.parse(JSON.stringify(base));
  assert.equal(equalDocument(base, edited), true);
  assert.deepEqual(mergeDocument(base, edited, {}), { document: {}, conflicts: [] });
  edited.custom.options.mode = "edited";
  assert.equal(equalDocument(base, edited), false);
  assert.deepEqual(mergeDocument(base, edited, {}).conflicts, ["custom"]);
});

test("Kimi resolves selected directories while retaining explicit-home and environment overrides", async t => {
  const home = await fixture(t), alternate = path.join(home, "alternate"), explicit = path.join(home, "explicit");
  const env = { KIMI_CODE_HOME: path.join(home, "env-override") };
  assert.equal(kimi.homeOf({ env }), env.KIMI_CODE_HOME);
  assert.equal(kimi.homeOf({ env: {} }), path.join(home, ".kimi-code"));
  await envs.run({ kimi: alternate }, async () => {
    assert.equal(kimi.configPathOf(), paths.targetFiles("kimi")[0].path);
    assert.equal(kimi.homeOf({ env }), alternate);
    assert.equal(kimi.credentialsDirOf(), path.join(alternate, "credentials"));
    assert.equal(kimi.homeOf({ home: explicit }), explicit);
    assert.equal(kimi.homeOf({ home: () => explicit }), explicit);
  });
});

test("Kimi native add, switch and remove only write the selected directory", async t => {
  const home = await fixture(t), originalHome = path.join(home, ".kimi-code"), alternate = path.join(home, "alternate");
  await writeConfig(originalHome, document());
  await writeConfig(alternate, document());
  const original = await fs.readFile(path.join(originalHome, "config.toml"), "utf8");
  await envs.run({ kimi: alternate }, async () => {
    const config = { provider: { type: "openai", base_url: "https://new.example/v1", api_key: "new-key" },
      models: { "new/m": { provider: "new", model: "new-model", max_context_size: 8192 } } };
    await kimi.setProvider("new", config);
    assert.equal((await kimi.readDocument()).default_model, "official/m");
    await kimi.useProvider("new", config);
    assert.equal((await kimi.readDocument()).default_model, "new/m");
    await kimi.useProvider("relay");
    await kimi.removeProvider("new");
    assert.equal((await kimi.readDocument()).providers.new, undefined);
    assert.ok((await fs.readdir(paths.backupsDir("kimi"))).length > 0);
  });
  assert.equal(await fs.readFile(path.join(originalHome, "config.toml"), "utf8"), original);
});

test("Kimi account managers isolate native files, identity stores and credentials across environments", async t => {
  const home = await fixture(t), accounts = require("../src/lib/provider-switch/kimi-accounts");
  const alternate = path.join(home, "alternate"), roots = { kimi: alternate };
  for (const [scope, name, authenticated] of [[{}, "Default", true], [roots, "Alternate", false]]) {
    await envs.run(scope, async () => {
      await writeConfig(kimi.homeOf(), document());
      await fs.mkdir(paths.providerSwitchRoot(), { recursive: true });
      await fs.writeFile(path.join(paths.providerSwitchRoot(), "kimi-accounts.json"), JSON.stringify({
        accounts: { "managed:kimi-code": { nickname: name, userId: name } }, dismissed: [], detached: {},
      }));
      if (authenticated) {
        await fs.mkdir(kimi.credentialsDirOf(), { recursive: true });
        await fs.writeFile(path.join(kimi.credentialsDirOf(), "kimi-code.json"), JSON.stringify({
          access_token: "fixture-token", refresh_token: "fixture-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600,
        }));
      }
    });
  }
  const defaultManager = accounts.manager(), alternateManager = envs.run(roots, () => accounts.manager());
  assert.notEqual(defaultManager, alternateManager);
  assert.equal(envs.run(roots, () => accounts.manager()), alternateManager);
  const defaultStatus = await defaultManager.status();
  const alternateStatus = await envs.run(roots, () => alternateManager.status());
  assert.equal(defaultStatus.accounts[0].nickname, "Default");
  assert.equal(defaultStatus.accounts[0].authenticated, true);
  assert.equal(alternateStatus.accounts[0].nickname, "Alternate");
  assert.equal(alternateStatus.accounts[0].authenticated, false);
  await envs.run(roots, () => assert.rejects(alternateManager.useAccount("managed:kimi-code"), /Sign in/));
  assert.equal(accounts.manager(), defaultManager);
});

for (const policy of [undefined, "keepMine", "keepTheirs"]) {
  test(`Kimi editor saves preserve concurrent native fields and persist the accepted merge (${policy || "disjoint"})`, async t => {
    const { root, roots, row } = await selectedKimi(t);
    const base = JSON.parse(JSON.stringify(kimi.parseDocument(await fs.readFile(path.join(root, "config.toml"), "utf8"))));
    const edited = structuredClone(base), live = structuredClone(base);
    edited.providers.relay.base_url = "https://edited.example/v1";
    edited.models["relay/m"].max_context_size = 16384;
    live.providers.relay.api_key = "rotated-key";
    live.models["relay/m"].capabilities = ["tool_use"];
    live.models["relay/external"] = { provider: "relay", model: "external", max_context_size: 8192 };
    if (policy) live.providers.relay.base_url = "https://outside.example/v1";
    await writeConfig(root, live);
    const saved = await request(`providers/${row.id}`, "PUT", saveBody(base, edited, policy));
    assert.equal(saved.status, 200, JSON.stringify(saved.payload));
    const after = JSON.parse(JSON.stringify(await kimi.readDocument({ home: root })));
    assert.equal(after.providers.relay.base_url, policy === "keepTheirs" ? live.providers.relay.base_url : edited.providers.relay.base_url);
    assert.equal(after.providers.relay.api_key, "rotated-key");
    assert.equal(after.models["relay/m"].max_context_size, 16384);
    assert.deepEqual(after.models["relay/m"].capabilities, ["tool_use"]);
    assert.deepEqual(after.models["relay/external"], live.models["relay/external"]);
    assert.deepEqual(after.providers["managed:kimi-code"], base.providers["managed:kimi-code"]);
    assert.deepEqual(after.models["official/m"], base.models["official/m"]);
    assert.equal(after.default_model, base.default_model);
    const persisted = await envs.run(roots, () => store.getProvider("kimi", row.id));
    assert.deepEqual(persisted.settingsConfig.provider, after.providers.relay);
    assert.deepEqual(persisted.settingsConfig.models, { "relay/m": after.models["relay/m"], "relay/external": after.models["relay/external"] });
  });
}

test("Kimi editor conflicts preserve native and SSOT content until a policy is chosen", async t => {
  const { root, roots, row } = await selectedKimi(t), base = document(), edited = document(), live = document();
  edited.providers.relay.base_url = "https://edited.example/v1";
  live.providers.relay.base_url = "https://outside.example/v1";
  await writeConfig(root, live);
  const before = await fs.readFile(path.join(root, "config.toml"), "utf8");
  const result = await request(`providers/${row.id}`, "PUT", saveBody(base, edited));
  assert.equal(result.status, 409);
  assert.deepEqual(result.payload.conflicts, ["providers.relay.base_url"]);
  assert.equal(await fs.readFile(path.join(root, "config.toml"), "utf8"), before);
  assert.deepEqual((await envs.run(roots, () => store.getProvider("kimi", row.id))).settingsConfig, row.settingsConfig);
});

for (const section of ["provider", "model"]) {
  test(`Kimi editor still rejects actual official ${section} changes`, async t => {
    const { root, roots, row } = await selectedKimi(t), base = document(), edited = document();
    edited.providers.relay.base_url = "https://edited.example/v1";
    if (section === "provider") edited.providers["managed:kimi-code"].base_url = "https://outside.example/v1";
    else edited.models["official/m"].max_context_size = 16384;
    const before = await fs.readFile(path.join(root, "config.toml"), "utf8");
    const result = await request(`providers/${row.id}`, "PUT", saveBody(base, edited));
    assert.equal(result.status, 400);
    assert.match(result.payload.error, /account center/);
    assert.equal(await fs.readFile(path.join(root, "config.toml"), "utf8"), before);
    assert.deepEqual((await envs.run(roots, () => store.getProvider("kimi", row.id))).settingsConfig, row.settingsConfig);
  });
}

test("Kimi editor can create a merged provider but refuses an existing native slot", async t => {
  const { root } = await selectedKimi(t), base = document(), edited = document();
  edited.providers.added = { type: "openai", base_url: "https://added.example/v1", api_key: "added-key" };
  edited.models["added/m"] = { provider: "added", model: "added-model", max_context_size: 8192 };
  const body = { app: "kimi", name: "Added", settingsConfig: { slotKey: "added", provider: edited.providers.added, models: { "added/m": edited.models["added/m"] } }, editor: { base, edited } };
  const result = await request("providers", "POST", body);
  assert.equal(result.status, 200, JSON.stringify(result.payload));
  const after = await kimi.readDocument({ home: root });
  assert.equal(after.providers.added.api_key, "added-key");
  assert.equal(after.default_model, "official/m");
  assert.equal((await request("providers", "POST", body)).status, 400);
});

for (const app of ["codex", "claude"]) {
  test(`MCP enable, disable and delete project into an existing alternate ${app} directory without the default installation`, async t => {
    const home = await fixture(t), alternate = path.join(home, "alternate", app), roots = { [app]: alternate };
    await fs.mkdir(alternate, { recursive: true });
    await envs.run(roots, async () => {
      const file = mcp.mcpLiveFiles()[app].path;
      const input = { id: "fixture", server: { command: "fixture-command" }, apps: { [app]: true } };
      const enabled = await mcp.upsertServer(input);
      assert.deepEqual(enabled.failures, []);
      assert.equal(enabled.servers[0].apps[app], true);
      assert.equal((await mcp.readServersFromApp(app))[0].id, "fixture");
      assert.ok((await fs.stat(file)).isFile());
      if (app === "claude") assert.equal(file, path.join(path.dirname(alternate), ".claude.json"));
      const disabled = await mcp.toggleServerApp("fixture", app, false);
      assert.deepEqual(disabled.failures, []);
      assert.deepEqual(await mcp.readServersFromApp(app), []);
      assert.deepEqual((await mcp.toggleServerApp("fixture", app, true)).failures, []);
      assert.deepEqual((await mcp.deleteServer("fixture")).failures, []);
      assert.deepEqual(await mcp.readServersFromApp(app), []);
    });
    await assert.rejects(fs.stat(path.join(home, `.${app}`)), { code: "ENOENT" });
  });
}
