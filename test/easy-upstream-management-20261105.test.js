"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path"), http = require("node:http"), https = require("node:https"), { execFileSync } = require("node:child_process");
async function localHome(t) { const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-easy-management-")); t.mock.method(os, "homedir", () => root); t.after(() => fs.rm(root, { recursive: true, force: true })); return root; }
test("MCP JSON preview rejects conflicts and stale revisions before any live writes", async t => {
  await localHome(t); const mcp = require("../src/lib/provider-switch/mcp");
  const document = { version: 1, servers: [{ id: "synthetic", server: { command: "node", args: ["-v"] }, apps: {} }] };
  const preview = await mcp.importJson(document); assert.deepEqual(preview.conflicts, []);
  await mcp.upsertServer({ id: "other", server: { command: "node" }, apps: {} });
  await assert.rejects(mcp.importJson(document, preview.revision), /changed/); assert.equal((await mcp.listServers()).length, 1);
  const fresh = await mcp.importJson(document); await mcp.importJson(document, fresh.revision);
  const conflict = await mcp.importJson(document); assert.deepEqual(conflict.conflicts, ["synthetic"]);
  await assert.rejects(mcp.importJson(document, conflict.revision), /conflicts/);
  const redacted = await mcp.exportJson(); assert.equal(redacted.servers.find(row => row.id === "synthetic").server.args[0], "<redacted>");
  await assert.rejects(mcp.importJson(redacted), /redacted/);
});
test("OpenClaw native transport, disabled entry, ownership and transaction recovery", async t => {
  const root = await localHome(t), mcp = require("../src/lib/provider-switch/mcp"), file = path.join(root, ".openclaw", "openclaw.json");
  await fs.mkdir(path.dirname(file)); await fs.writeFile(file, '{ // JSON5\n other: true, mcp: { servers: { unmanaged: {command:"keep"} }, extra: 1 } }');
  const row = { id: "owned", server: { type: "http", url: "https://fixture.invalid/mcp", headers: { Authorization: "${TOKEN}" } }, apps: { openclaw: true } };
  const result = await mcp.upsertServer(row); assert.deepEqual(result.failures, []);
  const read = async () => JSON.parse(await fs.readFile(file, "utf8")); let doc = await read();
  assert.equal(doc.mcp.servers.owned.transport, "streamable-http"); assert.equal(doc.mcp.servers.owned.type, undefined); assert.equal(doc.other, true); assert.equal(doc.mcp.extra, 1);
  await mcp.toggleServerApp("owned", "openclaw", false); doc = await read(); assert.equal(doc.mcp.servers.owned.enabled, false);
  await mcp.toggleServerApp("owned", "openclaw", true); doc = await read(); doc.mcp.servers.owned.url = "https://outside-edit.invalid"; await fs.writeFile(file, JSON.stringify(doc));
  const failed = await mcp.deleteServer("owned"); assert.ok(failed.failures.some(message => message.includes("outside AiTool"))); assert.equal((await read()).mcp.servers.owned.url, "https://outside-edit.invalid");
  assert.equal((await read()).mcp.servers.unmanaged.command, "keep");
  const recovery = await fs.readdir(path.join(root, ".aitool", "provider-switch", "native-recovery")); assert.ok(recovery.length >= 3);
});
test("skill file reading clamps identities, links, size and content revisions", async t => {
  const root = await localHome(t), skillRoot = path.join(root, ".claude", "skills", "synthetic"); await fs.mkdir(skillRoot, { recursive: true });
  await fs.writeFile(path.join(skillRoot, "SKILL.md"), "---\nname: Synthetic\n---\n# Fixture"); await fs.writeFile(path.join(root, "outside"), "not readable"); await fs.symlink(path.join(root, "outside"), path.join(skillRoot, "link"));
  const skills = require("../src/lib/skills-manager"), listing = skills.skillFiles("local:synthetic"); assert.equal(listing.files.length, 1); const file = listing.files[0];
  assert.match(skills.readSkillFile("local:synthetic", file.path, file.revision).text, /Fixture/);
  assert.throws(() => skills.readSkillFile("local:synthetic", "../outside", file.revision), /Invalid/);
  assert.throws(() => skills.readSkillFile("local:synthetic", "link", file.revision), /links/);
  for (const [name, bytes, error] of [["oversize.txt", Buffer.alloc(262145, 65), /exceeds 256 KiB/], ["binary.dat", Buffer.from([65, 0, 66]), /Binary/], ["invalid-utf8.txt", Buffer.from([0xc3, 0x28]), /not UTF-8/]]) {
    await fs.writeFile(path.join(skillRoot, name), bytes);
    const reference = skills.skillFiles("local:synthetic").files.find(entry => entry.path === name);
    assert.throws(() => skills.readSkillFile("local:synthetic", name, reference.revision), error);
  }
  await fs.writeFile(path.join(skillRoot, "SKILL.md"), "changed"); assert.throws(() => skills.readSkillFile("local:synthetic", file.path, file.revision), /changed/);
  assert.throws(() => skills.skillFiles("not-installed"), /not found/);
});
test("client language is sparse, revision protected, private and launch argv stays literal", async t => {
  const root = await localHome(t), options = require("../src/lib/provider-switch/client-options"), file = path.join(root, ".claude", "settings.json"); await fs.mkdir(path.dirname(file)); await fs.writeFile(file, JSON.stringify({ env: { KEEP: "fixture" }, language: "English", other: true }));
  const before = await options.readLanguage(); await options.setLanguage("Simplified Chinese", before.revision); const written = JSON.parse(await fs.readFile(file)); assert.equal(written.env.KEEP, "fixture"); assert.equal(written.other, true);
  await assert.rejects(options.setLanguage(null, before.revision), /changed/);
  const args = ["--verbose", "literal $(never-run) `never-run`"];
  const snapshot = await options.readArgs(); await options.setArgs("claude", args, snapshot.revision); assert.deepEqual(await options.launchArgs("claude"), args);
  for (const flag of ["--model=x", "--gemini_dir=x", "--config-dir", "--api-key=x"]) assert.throws(() => options.validateArgs("claude", [flag]), /override/);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
});
test("TLS proxy preserves JSON/SSE while denying management, traversal and untrusted certificates", async t => {
  const root = await localHome(t), cert = path.join(root, "cert.pem"), key = path.join(root, "key.pem"); execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1"], { stdio: "ignore" });
  const tls = require("../src/lib/proxy/tls-proxy"), { safePath, headers, createProxy } = require("../src/lib/proxy/tls-runtime");
  assert.equal(safePath("/v8/management/config"), null); assert.equal(safePath("/v1/../v8/management"), null); assert.equal(safePath("/v1/%2e%2e%2fv8/x"), null); assert.equal(safePath("/v1/models?q=x"), "/v1/models?q=x"); assert.equal(headers({ connection: "x-private", "x-private": "secret", authorization: "Bearer fixture" })["x-private"], undefined);
  await assert.rejects(tls.validate({ enabled: true, host: "0.0.0.0", port: 8443, certPath: cert, keyPath: key }), /explicitly/);
  const oversizedCert = path.join(root, "oversized-cert.pem"); await fs.writeFile(oversizedCert, Buffer.alloc(1048577, 65));
  await assert.rejects(tls.certificate({ certPath: oversizedCert, keyPath: key }), /Invalid certificate/);
  const upstream = http.createServer((req, res) => { assert.equal(req.headers.authorization, "Bearer fixture"); res.setHeader("content-type", req.url.endsWith("stream") ? "text/event-stream" : "application/json"); res.end(req.url.endsWith("stream") ? "event: data\ndata: fixture\n\n" : '{"ok":true}'); }); await new Promise(resolve => upstream.listen(0, "127.0.0.1", resolve));
  const proxy = createProxy({}, await tls.certificate({ certPath: cert, keyPath: key }), upstream.address().port); await new Promise(resolve => proxy.listen(0, "127.0.0.1", resolve));
  t.after(() => { proxy.stop(); upstream.close(); upstream.closeAllConnections(); });
  const request = (route, ca) => new Promise((resolve, reject) => https.get({ hostname: "127.0.0.1", port: proxy.address().port, path: route, ca, headers: { authorization: "Bearer fixture" } }, res => { let body = ""; res.on("data", chunk => { body += chunk; }); res.on("end", () => resolve({ status: res.statusCode, body })); }).on("error", reject));
  const ca = await fs.readFile(cert); assert.equal((await request("/v1/models", ca)).body, '{"ok":true}'); assert.match((await request("/v1/stream", ca)).body, /event: data/); assert.equal((await request("/v8/management/config", ca)).status, 404); await assert.rejects(request("/v1/models"), /self-signed/);
});
test("system CA installs a union while preserving explicitly configured roots", () => {
  const { installSystemCA } = require("../src/lib/system-ca"); let roots;
  assert.equal(installSystemCA({ getCACertificates: kind => kind === "default" ? ["bundled", "extra"] : ["system", "extra"], setDefaultCACertificates: value => { roots = value; } }), true); assert.deepEqual(roots, ["bundled", "extra", "system"]); assert.equal(installSystemCA({}), false);
});
test("cached media subsets survive normalization without changing ledger totals", () => {
  const { normalizeRecord } = require("../src/lib/proxy/usage-record"); const raw = { id: "synthetic", timestamp: new Date().toISOString(), model: "fixture", tokens: { input_tokens: 100, output_tokens: 20, total_tokens: 120, cached_tokens: 25, cached_image_tokens: 8, cached_audio_tokens: 4 } };
  const once = normalizeRecord(raw), twice = normalizeRecord(once); assert.equal(once.tokens.totalTokens, 120); assert.equal(once.usageDetails.modalities.cached_image_tokens, 8); assert.deepEqual(twice.usageDetails, once.usageDetails);
});
test("MCP exchange retains tool filters and reference names while removing literal credentials", async t => {
  await localHome(t); const mcp = require("../src/lib/provider-switch/mcp");
  await mcp.upsertServer({ id: "refs", server: { type: "http", url: "https://fixture.invalid/mcp", headers: { Authorization: "Bearer ${TOKEN}", "x-key": "synthetic-secret" } }, apps: {}, disabledTools: { codex: ["unsafe_tool"] } });
  await mcp.upsertServer({ id: "refs", server: { type: "http", url: "https://fixture.invalid/mcp", headers: { Authorization: "Bearer ${TOKEN}", "x-key": "synthetic-secret" } }, apps: {} });
  const doc = await mcp.exportJson(), row = doc.servers[0]; assert.equal(row.server.headers.Authorization, "Bearer ${TOKEN}"); assert.equal(row.server.headers["x-key"], "<redacted>"); assert.deepEqual(row.disabledTools.codex, ["unsafe_tool"]);
  assert.equal(JSON.stringify(doc).includes("synthetic-secret"), false);
});
test("per-Key quota resolves fresh native identity and rejects changed, duplicated and foreign credentials", async () => {
  const quota = require("../src/lib/proxy/upstream-quota"), group = { name: "fixture", "base-url": "https://api.z.ai/api/paas/v4", keys: [{ "api-key": "synthetic-one" }, { "api-key": "synthetic-two" }] };
  const id = quota.identity("openai-compatibility", group, group.keys[1]); let seen;
  const options = { request: async () => ({ ok: true, data: [group] }), fetchImpl: async (_url, args) => { seen = args.headers.Authorization || args.headers.authorization; return { ok: true, status: 200, json: async () => ({ code: 200, data: { limits: [{ type: "TOKENS_LIMIT", unit: 6, percentage: 30 }] } }) }; } };
  const result = await quota.query("openai-compatibility", id, options); assert.equal(result.tiers[0].used_percent, 30); assert.match(seen, /synthetic-two/);
  group.keys[1]["api-key"] = "changed"; await assert.rejects(quota.query("openai-compatibility", id, options), /changed/);
  const fresh = quota.identity("openai-compatibility", group, group.keys[1]); group.keys.push({ ...group.keys[1] }); await assert.rejects(quota.query("openai-compatibility", fresh, options), /ambiguous/);
  group.keys.pop(); group["base-url"] = "https://api.z.ai.foreign.invalid"; await assert.rejects(quota.query("openai-compatibility", quota.identity("openai-compatibility", group, group.keys[1]), options), /supported/);
});
test("live config reads preserve symlinks while private stores and malformed OpenClaw maps fail closed", async t => {
  const root = await localHome(t), options = require("../src/lib/provider-switch/client-options"); await fs.mkdir(path.join(root, ".claude")); const outside = path.join(root, "outside.json"); await fs.writeFile(outside, '{}'); await fs.symlink(outside, path.join(root, ".claude", "settings.json")); assert.equal((await options.readLanguage()).language, null); assert.ok((await fs.lstat(path.join(root, ".claude", "settings.json"))).isSymbolicLink());
  const privateFile = path.join(require("../src/lib/provider-switch/paths").providerSwitchRoot(), "client-options.json"); await fs.mkdir(path.dirname(privateFile), { recursive: true }); await fs.symlink(outside, privateFile); await assert.rejects(options.readArgs(), /Invalid/);
  const file = path.join(root, ".openclaw", "openclaw.json"); await fs.mkdir(path.dirname(file)); await fs.writeFile(file, '{"mcp":{"servers":[]}}'); await assert.rejects(require("../src/lib/provider-switch/openclaw-mcp").project({ path: file }, "fixture", { command: "node" }), /Invalid OpenClaw/); assert.equal(await fs.readFile(file, "utf8"), '{"mcp":{"servers":[]}}');
  await assert.rejects(require("../src/lib/provider-switch/mcp-hub-config").connection("openclaw"), /unsupported/);
});
test("detached TLS lifecycle uses fresh revisions, authenticated control and canceled recovery", async t => {
  const root = await localHome(t), certPath = path.join(root, "cert.pem"), keyPath = path.join(root, "key.pem"); execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", keyPath, "-out", certPath, "-days", "1", "-subj", "/CN=localhost"], { stdio: "ignore" });
  const tls = require("../src/lib/proxy/tls-proxy"), portServer = http.createServer(); await new Promise(resolve => portServer.listen(0, "127.0.0.1", resolve)); const port = portServer.address().port; await new Promise(resolve => portServer.close(resolve));
  const options = { root: path.join(root, "tls"), corePort: 1, native: {} }; t.after(() => tls.stop(options)); const before = await tls.status(options);
  const active = await tls.configure({ enabled: true, host: "127.0.0.1", port, certPath, keyPath, allowRemote: false }, before.revision, options); assert.equal(active.running, true); assert.equal(active.token, undefined);
  await assert.rejects(tls.configure({ enabled: false }, before.revision, options), /changed/); await tls.stop(options); assert.equal((await tls.status(options)).running, false);
  let scheduled, canceled = false;
  const recovery = tls.createTlsRecovery(options, { delays: [1], schedule: callback => { scheduled = callback; return 1; }, cancel: () => { canceled = true; } }); recovery.arm(); await recovery.tick(); await recovery.tick(); assert.equal(recovery.snapshot().state, "waiting"); recovery.disarm(); await scheduled(); assert.equal(canceled, true); assert.equal((await tls.status(options)).running, false);
  await tls.configure({ enabled: false }, (await tls.status(options)).revision, options); await tls.startEnabled(options); assert.equal((await tls.status(options)).running, false);
});
