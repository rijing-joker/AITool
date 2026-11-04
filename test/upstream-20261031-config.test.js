"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), fss = require("node:fs"), path = require("node:path"), os = require("node:os");
async function home(t) { const directory = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-1031-")), old = process.env.HOME, oldDsh = process.env.DSH_HOME; process.env.HOME = directory; delete process.env.DSH_HOME; t.after(async () => { if (old === undefined) delete process.env.HOME; else process.env.HOME = old; if (oldDsh === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = oldDsh; await fs.rm(directory, { recursive: true, force: true }); }); return directory; }
const wait = async predicate => { for (let n = 0; n < 100; n++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); } throw new Error("Timed out waiting for fixture"); };
test("DSH stages independent Web/Desktop profiles and native refs without losing comments or account records", async t => {
  const dir = await home(t), dsh = require("../src/lib/provider-switch/dsh"), files = dsh.targetFiles(path.join(dir, ".dsh"));
  assert.deepEqual(files.map(row => row.id), ["config", "config_desktop", "credentials"]);
  const lives = Object.fromEntries(files.map(row => [row.id, { content: row.id === "credentials" ? "version: 1\nrefs: {}\nrecords:\n  official:\n    kind: grant\n" : `# ${row.id}\n- id: native-${row.id}\n  config: { retained: true }\n` }]));
  const target = { settingsConfig: { slotKey: "deepseek", provider: { apiKey: "fixture-secret", baseURL: "https://api.deepseek.com/v1", models: [{ id: "deepseek-chat" }] } } };
  const writes = dsh.stageProfiles(files, lives, null, target);
  for (const row of writes.filter(row => row.file.id !== "credentials")) { assert.match(row.content, /^# config/); assert.match(row.content, /native-config/); assert.equal(dsh.parse(row.content).providers.deepseek.apiKey, undefined); assert.equal(dsh.parse(row.content).providers.deepseek.apiKeyEnv, "AITOOL_DSH_DEEPSEEK"); }
  const credentials = dsh.credentialDocument(writes.at(-1).content); assert.equal(credentials.refs.AITOOL_DSH_DEEPSEEK, "fixture-secret"); assert.equal(credentials.records.official.kind, "grant");
  lives.config_desktop.content = dsh.serialize(lives.config_desktop.content, { providers: { deepseek: { apiKey: "outside-edit" } } });
  assert.throws(() => dsh.stageProfiles(files, lives, null, target), /all profiles were kept/);
});
test("native multi-file failure restores completed writes and leaves outside changes with private recovery evidence", async t => {
  const dir = await home(t), native = require("../src/lib/provider-switch/native-transaction"), a = path.join(dir, ".dsh", "a.yml"), b = path.join(dir, ".dsh", "b.yml");
  await fs.mkdir(path.dirname(a)); await fs.writeFile(a, "before-a"); await fs.writeFile(b, "before-b");
  const writes = [{ file: { path: a }, before: "before-a", content: "after-a" }, { file: { path: b }, before: "before-b", content: "after-b" }];
  await assert.rejects(native.apply("dsh", writes, { writer: async (file, content) => { if (file === b) throw new Error("fixture failure"); await fs.writeFile(file, content); } }), /rolled back/);
  assert.equal(await fs.readFile(a, "utf8"), "before-a"); assert.equal(await fs.readFile(b, "utf8"), "before-b");
  await assert.rejects(native.apply("dsh", writes, { writer: async (file, content) => { if (file === b) { await fs.writeFile(a, "outside-edit"); throw new Error("fixture failure"); } await fs.writeFile(file, content); } }), /outside changes kept; recovery required/);
  assert.equal(await fs.readFile(a, "utf8"), "outside-edit");
});
test("DSH PKCE validates callback state, saves shared native grants, reads balance without rewriting login and signs out", async t => {
  const dir = await home(t), root = path.join(dir, ".dsh"), file = path.join(root, ".credentials.yaml"); await fs.mkdir(root); await fs.writeFile(file, "version: 1\nrefs: {user: keep}\nrecords: {}\n");
  let initiation, calls = [];
  const manager = require("../src/lib/provider-switch/dsh-accounts").createManager({ root, fetchImpl: async (url, options) => {
    calls.push({ url, headers: options.headers }); assert.equal(new URL(url).origin, "https://platform.deepseek.com"); assert.equal(options.redirect, "error");
    let result = {};
    if (url.endsWith("auth_init")) { initiation = JSON.parse(options.body); result = { authorize_url: "https://platform.deepseek.com/dsh/authorize?fixture=1", authorize_id: "fixture-auth" }; assert.equal(initiation.code_challenge_method, "S256"); }
    if (url.endsWith("auth_exchange")) { const body = JSON.parse(options.body); assert.ok(body.device_id); assert.equal(require("node:crypto").createHash("sha256").update(body.code_verifier).digest("base64url"), initiation.code_challenge); result = { token: "fixture-official-token" }; }
    if (url.endsWith("/current")) result = { id: "fixture-id", id_profile: { name: "Account" }, email: "a***@example.com" };
    if (url.endsWith("get_user_summary")) result = { normal_wallets: [{ currency: "CNY", balance: "12.50" }], bonus_wallets: [{ currency: "CNY", balance: "1.00" }, { currency: "CNY", balance: "0" }] };
    return { ok: true, status: 200, json: async () => ({ code: 0, data: { biz_code: 0, biz_data: result } }) };
  } });
  const started = await manager.startLogin(); t.after(() => manager.cancel(started.flowId).catch(() => {}));
  const callback = new URL(initiation.redirect_uri); callback.searchParams.set("state", "wrong"); callback.searchParams.set("code", "fixture-code");
  assert.equal((await fetch(callback)).status, 400); assert.equal(calls.length, 1);
  callback.searchParams.set("state", initiation.state); assert.equal((await fetch(callback)).status, 200); assert.equal(manager.pollLogin(started.flowId).state, "complete");
  const before = await fs.readFile(file, "utf8"), count = calls.length; assert.equal((await manager.status()).signedIn, true); assert.equal(calls.length, count);
  const balance = await manager.quota(); assert.deepEqual(balance.wallets, [{ currency: "CNY", balance: "12.50" }]); assert.equal(balance.bonusWallets.length, 1); assert.equal(await fs.readFile(file, "utf8"), before);
  assert.equal((await manager.signOut()).signedIn, false); assert.equal(require("yaml").parse(await fs.readFile(file, "utf8")).refs.user, "keep");
});
test("MCP direct servers remain native beside the Hub and DSH projection covers both profiles", async t => {
  const dir = await home(t), mcp = require("../src/lib/provider-switch/mcp"), config = require("../src/lib/provider-switch/mcp-hub-config"), hubApi = require("../src/lib/provider-switch/mcp-hub");
  await fs.mkdir(path.join(dir, ".claude")); await fs.writeFile(path.join(dir, ".claude.json"), JSON.stringify({ mcpServers: { own: { command: "user" } } }));
  await mcp.upsertServer({ id: "shared", server: { command: "fixture-shared" }, apps: { claude: true, dsh: true } });
  await mcp.upsertServer({ id: "direct", hubMode: "direct", server: { command: "fixture-direct" }, apps: { claude: true, dsh: true } });
  let result = await config.setEnabled(true, 12345); assert.deepEqual(result.failures, []);
  let doc = JSON.parse(await fs.readFile(path.join(dir, ".claude.json"))); assert.ok(doc.mcpServers["aitool-hub"]); assert.ok(doc.mcpServers.direct); assert.ok(doc.mcpServers.own); assert.equal(doc.mcpServers.shared, undefined);
  for (const profile of ["web", "desktop"]) { const entries = require("../src/lib/provider-switch/dsh").mcpEntries(await fs.readFile(path.join(dir, ".dsh", "profiles", profile, "cordis.patch.yml"), "utf8")); assert.deepEqual(entries.map(row => row.config.serverName).sort(), ["aitool-hub", "direct"]); assert.equal(entries.find(row => row.config.serverName === "direct").config.cwd, undefined); }
  let starts = 0; const rows = await mcp.listServers(); const hub = hubApi.createHub({ listServers: async () => rows, enabled: async () => true, connect: async () => { starts++; return { send: async request => ({ jsonrpc: "2.0", id: request.id, result: request.method === "initialize" ? { protocolVersion: "2025-03-26", capabilities: {} } : {} }), close: async () => {} }; } }); t.after(() => hub.close());
  await hub.request("all", { jsonrpc: "2.0", id: 1, method: "tools/list" }); assert.equal(starts, 1);
  rows[0].hubMode = "direct"; await hub.prune(); assert.equal(hub.activeConnections(), 0);
  result = await config.setEnabled(false, 12345); assert.deepEqual(result.failures, []); doc = JSON.parse(await fs.readFile(path.join(dir, ".claude.json"))); assert.ok(doc.mcpServers.shared); assert.ok(doc.mcpServers.direct); assert.equal(doc.mcpServers["aitool-hub"], undefined);
});
test("Skill updates preserve runtime trees including internal symlinks while source and lockfile edits remain detectable", async t => {
  const dir = await home(t), previous = path.join(dir, "previous"), next = path.join(dir, "next"), dependencies = require("../src/lib/skill-dependencies");
  await fs.mkdir(path.join(previous, "node_modules", ".bin"), { recursive: true }); await fs.mkdir(next); await fs.writeFile(path.join(previous, "SKILL.md"), "source"); await fs.writeFile(path.join(previous, "package-lock.json"), "lock"); await fs.writeFile(path.join(previous, "node_modules", "tool"), "dependency"); await fs.symlink("../tool", path.join(previous, "node_modules", ".bin", "tool"));
  const before = dependencies.inspect(previous); assert.deepEqual(before.dependencies, ["node_modules"]); await fs.writeFile(path.join(previous, "node_modules", "tool"), "runtime updated"); assert.equal(dependencies.inspect(previous).sourceHash, before.sourceHash);
  await fs.writeFile(path.join(previous, "package-lock.json"), "user edit"); assert.notEqual(dependencies.inspect(previous).sourceHash, before.sourceHash); assert.throws(() => dependencies.preserve(previous, next, before), /changed during download/);
  const fresh = dependencies.inspect(previous), moved = dependencies.preserve(previous, next, fresh); assert.equal(await fs.readFile(path.join(next, "node_modules", "tool"), "utf8"), "runtime updated"); assert.equal((await fs.lstat(path.join(next, "node_modules", ".bin", "tool"))).isSymbolicLink(), true); dependencies.restore(previous, next, moved);
  assert.throws(() => require("../src/lib/shared-skills").treeHash(previous), /unsupported links/);
});
test("mise shims resolve the selected installation without using project shell configuration", async t => {
  if (process.platform === "win32") return t.skip(); const dir = await home(t), shim = path.join(dir, "shims", "claude"), mise = path.join(dir, "bin", "mise"), selected = path.join(dir, "selected-claude");
  await fs.mkdir(path.dirname(shim)); await fs.mkdir(path.dirname(mise)); await fs.writeFile(mise, "fixture"); await fs.writeFile(selected, "fixture"); await fs.symlink(mise, shim);
  const calls = []; const resolved = await require("../src/lib/command-runner").resolveBinaryPath("claude", { home: dir, commandRunner: (command, args, options) => { calls.push({ command, args, options }); return { status: 0, stdout: command === mise ? selected : shim }; } }); assert.equal(resolved, selected); const call = calls.find(row => row.command === mise); assert.deepEqual(call.args, ["which", "claude"]); assert.equal(call.options.cwd, dir); assert.equal(call.options.useShell, false);
});
test("large Claude Keychain credentials are piped to native APIs and absent from process arguments", async t => {
  const dir = await home(t), calls = [], runtime = require("../src/lib/provider-switch/claude-account-runtime").createRuntime({ home: dir, platform: "darwin", runner: (command, args, options) => { calls.push({ command, args, input: options.input }); return { status: 0 }; } });
  const secret = { claudeAiOauth: { refreshToken: "fixture-" + "x".repeat(10000) } }; await runtime.credentials.write(runtime.defaultSlot, secret); const write = calls.find(row => row.command === "/usr/bin/swift"); assert.ok(write); assert.equal(write.input, JSON.stringify(secret)); assert.equal(JSON.stringify(write.args).includes("fixture-"), false); assert.equal(calls.some(row => row.args.includes("-w")), false);
});

test("OpenCode V2 resolves explicit format, empty fallback and native SDK defaults", () => {
  const { resolve } = require("../src/lib/provider-switch/opencode-provider"), { endpointOf } = require("../src/lib/provider-switch/diagnostics");
  const entry = { package: "@opencode/ai/providers/openai/responses", settings: { baseURL: " https://v2.test/v1 ", apiKey: "v2-key" }, npm: "@ai-sdk/anthropic", options: { baseURL: "https://v1.test", apiKey: "v1-key" } };
  assert.equal(resolve(entry).baseURL, "https://v2.test/v1");
  assert.equal(resolve(entry, { opencodeConfigFormat: "v1" }).apiKey, "v1-key");
  assert.equal(endpointOf("opencode", { settingsConfig: { provider: entry }, meta: { opencodeConfigFormat: "v1" } }), "https://v1.test");
  assert.equal(resolve({ ...entry, settings: { baseURL: " " } }).baseURL, "https://v1.test");
  for (const [packageName, endpoint] of Object.entries(require("../src/lib/provider-switch/opencode-packages.json"))) assert.equal(resolve({ package: packageName }).baseURL, endpoint);
  assert.equal(resolve({ package: "@opencode/ai/providers/openai-compatible" }).baseURL, "");
});

test("DSH accounts and fingerprint APIs reject unauthorized requests before body reads or discovery", async t => {
  const { Readable } = require("node:stream");
  const dsh = require("../src/lib/provider-switch/dsh-accounts"), fingerprint = require("../src/lib/proxy/fingerprint");
  t.mock.method(dsh, "manager", () => { throw new Error("must not discover credentials"); });
  t.mock.method(fingerprint, "controller", () => { throw new Error("must not read jobs or sample"); });
  for (const [handler, prefix, routes] of [
    [require("../src/lib/provider-switch/api").handleProviderSwitchApiRequest, "/api/provider-switch/dsh/accounts", [["", "GET"], ["", "DELETE"], ["/login", "POST"], ["/login", "DELETE"], ["/quota", "GET"]]],
    [require("../src/lib/proxy/api").handleProxyApiRequest, "/api/proxy/fingerprint", [["", "GET"], ["/models", "POST"], ["/start", "POST"], ["/cancel", "POST"], ["/reference", "POST"]]]
  ]) for (const [route, method] of routes) {
    const req = Readable.from([]); req.method = method; req.headers = {}; let code;
    req.on("data", () => { throw new Error("unauthorized body was read"); });
    const res = { writeHead: value => { code = value; }, setHeader() {}, end() {} };
    assert.equal(await handler(req, res, new URL(prefix + route, "http://localhost"), { isAuthorizedLocalMutation: () => false }), true);
    assert.equal(code, 401);
  }
});
