"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path"), crypto = require("node:crypto");

async function localHome(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-easy-fixes-"));
  t.mock.method(os, "homedir", () => root);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
async function write(file, text) { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); }
const document = apps => ({ version: 1, servers: [{ id: "fixture", server: { command: "imported", args: [] }, apps }] });

test("MCP JSON preview reports native-only collisions across client formats", async t => {
  const cases = [
    ["claude", '{"mcpServers":{"fixture":{"command":"original"}}}'],
    ["gemini", '{"mcpServers":{"fixture":{"command":"original"}}}'],
    ["agy", '{"mcpServers":{"fixture":{"command":"original","disabled":true}}}'],
    ["codex", '[mcp_servers]\nfixture = {command="original"}\n'],
    ["grokbuild", 'mcp_servers.fixture.command = "original"\n'],
    ["opencode", '{"mcp":{"fixture":{"type":"local","command":["original"]}}}'],
    ["opencode", '{"mcp":{"servers":{"fixture":{"command":["original"]}}}}'],
    ["hermes", 'mcp_servers:\n  fixture:\n    command: original\n'],
    ["pi", '{"mcpServers":{"fixture":{"command":"original","enabled":false}}}'],
    ["omp", '{"mcpServers":{"fixture":{"command":"original"}}}'],
    ["mcode", '{"mcpServers":{"fixture":{"command":"original"}}}'],
    ["kimi", '{"mcpServers":{"fixture":{"command":"original"}}}'],
    ["openclaw", '{mcp: {servers: {fixture: {command:"original", enabled:false}}}}'],
  ];
  for (const [app, content] of cases) await t.test(`${app}: ${content}`, async t => {
    await localHome(t);
    const mcp = require("../src/lib/provider-switch/mcp"), file = mcp.mcpLiveFiles()[app].path;
    await write(file, content);
    const doc = document({ [app]: true }), preview = await mcp.importJson(doc);
    assert.deepEqual(preview.conflicts, [`${app}/fixture`]);
    await assert.rejects(mcp.importJson(doc, preview.revision), /conflicts/);
    assert.equal(await fs.readFile(file, "utf8"), content);
    assert.deepEqual(await mcp.listServers(), []);
  });
});

test("MCP import checks every DSH profile and the Hub recovery copy", async t => {
  const root = await localHome(t), mcp = require("../src/lib/provider-switch/mcp");
  const desktop = require("../src/lib/provider-switch/paths").targetFiles("dsh").find(file => file.id === "config_desktop").path;
  const native = '- insert:\n    - name: "@deepseek-ai/dsh-mcp-client"\n      config:\n        serverName: fixture\n        command: original\n';
  await write(desktop, native);
  assert.deepEqual((await mcp.importJson(document({ dsh: true }))).conflicts, ["dsh/fixture"]);
  const file = mcp.mcpLiveFiles().claude.path, backup = path.join(root, ".aitool/provider-switch/mcp-hub-recovery/fixture.bak");
  await write(file, '{"mcpServers":{}}');
  await write(backup, '{"mcpServers":{"fixture":{"command":"original"}}}');
  const hash = text => crypto.createHash("sha256").update(text).digest("hex");
  await write(path.join(root, ".aitool/provider-switch/mcp-hub.json"), JSON.stringify({ version: 1, enabled: true, token: "a".repeat(64), port: 7680,
    entries: { claude: { backup, beforeHash: hash(await fs.readFile(backup)), hash: hash(await fs.readFile(file)), ids: [] } } }));
  assert.deepEqual((await mcp.importJson(document({ claude: true }))).conflicts, ["claude/fixture"]);
});

test("MCP import rechecks native conflicts after waiting for the writer lock", async t => {
  const root = await localHome(t), mcp = require("../src/lib/provider-switch/mcp");
  await fs.mkdir(path.join(root, ".claude"));
  const file = mcp.mcpLiveFiles().claude.path, doc = document({ claude: true });
  const preview = await mcp.importJson(doc);
  const locks = require("../src/lib/provider-switch/native-save-lock"), originalLock = locks.withNativeSaveLock;
  let reached; const waiting = new Promise(resolve => { reached = resolve; });
  t.mock.method(locks, "withNativeSaveLock", (app, target, action) => { if (target === file) reached(); return originalLock(app, target, action); });
  let importing;
  const native = '{"mcpServers":{"fixture":{"command":"outside-edit"}}}';
  await require("../src/lib/fs").withFileLock(file + ".aitool", async () => {
    importing = mcp.importJson(doc, preview.revision);
    await waiting;
    await fs.writeFile(file, native);
  });
  await assert.rejects(importing, error => error.statusCode === 409 && /conflicts/.test(error.message));
  assert.equal(await fs.readFile(file, "utf8"), native);
  assert.deepEqual(await mcp.listServers(), []);
});

test("MCP import projects all native clients without reacquiring its locks", { timeout: 10000 }, async t => {
  await localHome(t);
  const mcp = require("../src/lib/provider-switch/mcp");
  for (const [app, file] of Object.entries(mcp.mcpLiveFiles())) {
    const content = app === "dsh" ? "[]\n" : ["codex", "grokbuild"].includes(app) ? "# original\n" : "{}\n";
    await write(file.path, content);
  }
  // Claude's MCP file lives outside the app directory.
  await fs.mkdir(path.join(os.homedir(), ".claude"));
  const doc = document(Object.fromEntries(mcp.MCP_APPS.map(app => [app, true]))), preview = await mcp.importJson(doc);
  const result = await mcp.importJson(doc, preview.revision);
  assert.deepEqual(result.failures, []);
  for (const app of mcp.MCP_APPS) assert.ok((await mcp.readServersFromApp(app)).some(row => row.id === "fixture"), app);
});

test("MCP JSON additions work with shared and direct Hub projections", { timeout: 10000 }, async t => {
  const root = await localHome(t), mcp = require("../src/lib/provider-switch/mcp"), hub = require("../src/lib/provider-switch/mcp-hub-config");
  await fs.mkdir(path.join(root, ".claude"));
  await hub.setEnabled(true, 7680);
  const shared = document({ claude: true }), preview = await mcp.importJson(shared);
  assert.deepEqual((await mcp.importJson(shared, preview.revision)).failures, []);
  assert.ok((await mcp.readServersFromApp("claude")).some(row => row.id === "aitool-hub"));
  const direct = { version: 1, servers: [{ ...shared.servers[0], id: "direct", hubMode: "direct" }] };
  assert.deepEqual((await mcp.importJson(direct, (await mcp.importJson(direct)).revision)).failures, []);
  assert.ok((await mcp.readServersFromApp("claude")).some(row => row.id === "direct"));
});

test("MCP import retains absent client directories while adding to the registry", async t => {
  const root = await localHome(t), mcp = require("../src/lib/provider-switch/mcp");
  const apps = mcp.MCP_APPS.filter(app => !["dsh", "mcode", "omp"].includes(app));
  const doc = document(Object.fromEntries(apps.map(app => [app, true])));
  const result = await mcp.importJson(doc, (await mcp.importJson(doc)).revision);
  assert.equal(result.changed, 1);
  assert.deepEqual(result.failures, []);
  assert.deepEqual(await fs.readdir(root), [".aitool"]);
});

test("MCP JSON import fails closed on malformed native files", async t => {
  await localHome(t); const mcp = require("../src/lib/provider-switch/mcp"), file = mcp.mcpLiveFiles().claude.path;
  for (const raw of ['{"mcpServers":', '{"mcpServers":[]}', 'null']) {
    await write(file, raw);
    await assert.rejects(mcp.importJson(document({ claude: true })));
    assert.equal(await fs.readFile(file, "utf8"), raw);
  }
  assert.deepEqual(await mcp.listServers(), []);
});

test("launch argv blocks native override aliases and retains client-specific safe options", async t => {
  await localHome(t); const options = require("../src/lib/provider-switch/client-options");
  for (const args of [["-c", 'model="other"'], ["-cmodel=other"], ["-c=model=other"], ["-p", "alternate"], ["-palternate"], ["-m", "other"], ["-mother"], ["--config=model_provider=other"], ["--oss"], ["--local-provider=ollama"], ["--remote", "ws://localhost:1234"], ["exec", "--ignore-user-config"]]) {
    assert.throws(() => options.validateArgs("codex", args), /override/, JSON.stringify(args));
    await assert.rejects(options.setArgs("codex", args, (await options.readArgs()).revision), /override/);
  }
  assert.deepEqual((await options.readArgs()).args, {});
  assert.deepEqual(options.validateArgs("claude", ["-p", "literal prompt", "--verbose"]), ["-p", "literal prompt", "--verbose"]);
  for (const args of [["--settings", '{"env":{}}'], ["--settings=alternate.json"], ["--fallback-model=other"]]) assert.throws(() => options.validateArgs("claude", args), /override/);
  for (const app of options.apps) assert.throws(() => options.validateArgs(app, ["-mother"]), /override/);
  const safe = ["--search", "--no-alt-screen", "--", "-c is literal prompt text"];
  assert.deepEqual(options.validateArgs("codex", safe), safe);
});

test("failed TLS saves preserve the armed recovery monitor", async t => {
  const root = await localHome(t), tls = require("../src/lib/proxy/tls-proxy");
  const configRoot = path.join(root, "tls"), options = { root: configRoot, corePort: 1, native: {} };
  const initial = await tls.status(options);
  tls.recovery.arm(); t.after(() => tls.recovery.disarm());
  const before = tls.recovery.snapshot();
  await assert.rejects(tls.configure({ enabled: false }, "stale", options), /changed/);
  assert.deepEqual(tls.recovery.snapshot(), before);
  await assert.rejects(tls.configure({ enabled: true, port: 8443, certPath: path.join(root, "missing.pem"), keyPath: path.join(root, "missing.key") }, initial.revision, options), /ENOENT/);
  assert.deepEqual(tls.recovery.snapshot(), before);
  const original = fs.rename;
  t.mock.method(fs, "rename", async (from, to) => { if (to === path.join(configRoot, "settings.json")) throw new Error("synthetic write failure"); return original(from, to); });
  await assert.rejects(tls.configure({ enabled: false }, initial.revision, options), /synthetic write failure/);
  assert.deepEqual(tls.recovery.snapshot(), before);
  assert.equal((await tls.status(options)).revision, initial.revision);
});
