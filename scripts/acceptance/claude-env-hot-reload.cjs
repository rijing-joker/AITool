"use strict";
// Observe settings reload in one actual Claude Code process. All inference and
// proxy endpoints and keys are synthetic, native HOME/config/cwd are isolated.
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os"), http = require("node:http");
const assert = require("node:assert/strict"), { spawn, execFileSync } = require("node:child_process");
const tls = require("node:tls");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const listen = server => new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const close = server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
(async () => {
  const cli = process.argv[2]; assert.ok(path.isAbsolute(cli || ""));
  const alias = process.argv.includes("--alias") ? process.argv[process.argv.indexOf("--alias") + 1] : "sonnet";
  assert.ok(["sonnet", "haiku", "opus", "native"].includes(alias));
  const modelKey = alias === "native" ? "ANTHROPIC_MODEL" : "ANTHROPIC_DEFAULT_" + alias.toUpperCase() + "_MODEL";
  const credential = process.argv.includes("--credential") ? process.argv[process.argv.indexOf("--credential") + 1] : "api-key";
  assert.ok(["api-key", "auth"].includes(credential));
  const interactive = process.argv.includes("--interactive");
  const integrated = process.argv.includes("--aitool"), originalHome = os.homedir;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-claude-env-")), configDir = path.join(root, "config");
  await fs.mkdir(configDir, { recursive: true });
  const settings = path.join(configDir, "settings.json"), calls = [], blocked = [], results = [], events = [];
  let child, stderr = "", pending = "", terminal = "", nativeContext, integration;
  const upstream = name => http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    let body; try { body = JSON.parse(Buffer.concat(chunks).toString() || "{}"); } catch { res.writeHead(400); res.end(); return; }
    if (!req.url.startsWith("/v1/messages")) { res.writeHead(404); res.end(); return; }
    calls.push({ name, model: body.model, apiKey: req.headers["x-api-key"], authorization: req.headers.authorization, customHeader: req.headers["x-fixture-owned"], stream: body.stream });
    const message = { id: "msg_fixture_" + calls.length, type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: "OK" }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } };
    if (!body.stream) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(message)); return; }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const event = (type, value) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`);
    event("message_start", { message: { ...message, content: [], stop_reason: null, usage: { input_tokens: 5, output_tokens: 0 } } });
    event("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    event("content_block_delta", { index: 0, delta: { type: "text_delta", text: "OK" } });
    event("content_block_stop", { index: 0 });
    event("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } });
    event("message_stop", {}); res.end();
  });
  const first = upstream("A"), second = upstream("B"), official = upstream("official-fixture");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(root, "fixture-key.pem"), "-out", path.join(root, "fixture-cert.pem"), "-days", "1", "-subj", "/CN=api.anthropic.com", "-addext", "subjectAltName=DNS:api.anthropic.com"], { stdio: "ignore" });
  const secureContext = tls.createSecureContext({ key: await fs.readFile(path.join(root, "fixture-key.pem")), cert: await fs.readFile(path.join(root, "fixture-cert.pem")) });
  const proxy = http.createServer((req, res) => { blocked.push(req.url); res.writeHead(403); res.end("Synthetic outbound tripwire"); });
  proxy.on("connect", (req, socket, head) => {
    if (req.url !== "api.anthropic.com:443") { blocked.push(req.url); socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n"); return; }
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) socket.unshift(head);
    const connection = new tls.TLSSocket(socket, { isServer: true, secureContext });
    connection.on("error", () => {}); official.emit("connection", connection);
  });
  const rewrite = async env => { const file = settings + ".tmp"; await fs.writeFile(file, JSON.stringify({ env }), { mode: 0o600 }); await fs.rename(file, settings); await delay(3500); };
  const turn = async text => {
    const count = results.length, before = calls.length;
    if (interactive) {
      child.stdin.write(text + "\r");
      for (let i = 0; i < 400 && calls.length === before && child.exitCode === null; i++) await delay(50);
      assert.ok(calls.length > before, JSON.stringify({ terminal: terminal.slice(-6000), stderr, calls }));
      await delay(1500);
      return { calls: calls.slice(before), result: { subtype: "observed-upstream-response", is_error: false } };
    }
    child.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text }] }, parent_tool_use_id: null, session_id: "" }) + "\n");
    for (let i = 0; i < 400 && results.length === count && child.exitCode === null; i++) await delay(50);
    assert.equal(results.length, count + 1, JSON.stringify({ stderr: stderr.slice(-3000), events: events.slice(-5), calls, blocked }));
    return { calls: calls.slice(before), result: results.at(-1) };
  };
  try {
    await Promise.all([listen(first), listen(second), listen(proxy)]);
    const baseA = `http://127.0.0.1:${first.address().port}`, baseB = `http://127.0.0.1:${second.address().port}`, proxyUrl = `http://127.0.0.1:${proxy.address().port}`;
    const selected = { ANTHROPIC_BASE_URL: baseA, ANTHROPIC_API_KEY: "fixture-A", ANTHROPIC_AUTH_TOKEN: "fixture-token-A", ANTHROPIC_CUSTOM_HEADERS: "X-Fixture-Owned: A", [modelKey]: "claude-opus-4-6" };
    await fs.writeFile(settings, JSON.stringify({ env: selected }), { mode: 0o600 });
    const targetCredential = credential === "auth" ? { ANTHROPIC_AUTH_TOKEN: "fixture-token-B" } : { ANTHROPIC_API_KEY: interactive ? "fixture-A" : "fixture-B" };
    if (integrated) {
      os.homedir = () => root;
      const directory = path.join(root, ".aitool", "provider-switch"); await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(path.join(directory, "config-environments.json"), JSON.stringify({ claude: configDir }));
      const scope = require("../../src/lib/provider-switch/config-environments"), store = require("../../src/lib/provider-switch/store"), api = require("../../src/lib/provider-switch/api"), retractions = require("../../src/lib/provider-switch/claude-env-retraction");
      integration = await scope.withSelected(async () => {
        const a = await store.createProvider("claude", { name: "Synthetic A", category: "custom", settingsConfig: { env: selected } });
        const b = await store.createProvider("claude", { name: "Synthetic B", category: "custom", settingsConfig: { env: targetCredential } });
        nativeContext = retractions.__test.context(); await api.switchProvider({ app: "claude", id: a.id });
        return { a, b, scope, api, retractions, switchTo: row => scope.withSelected(() => api.switchProvider({ app: "claude", id: row.id })) };
      });
    }
    const env = { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: configDir,
      ANTHROPIC_BASE_URL: baseB, ANTHROPIC_API_KEY: "fixture-shell-B", [modelKey]: "claude-sonnet-4-6",
      HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl, ALL_PROXY: proxyUrl, NO_PROXY: "127.0.0.1,localhost",
      NODE_EXTRA_CA_CERTS: path.join(root, "fixture-cert.pem"),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", CLAUDE_CODE_DISABLE_AUTO_UPDATE: "1" };
    const bare = process.argv.includes("--bare") ? ["--bare", "--settings", settings] : [];
    const args = [...bare, ...(interactive ? [] : ["--print", "--verbose", "--input-format", "stream-json", "--output-format", "stream-json"]),
      "--tools", "", "--permission-mode", "dontAsk", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
      ...(interactive ? [] : ["--no-session-persistence"]), "--system-prompt", "Reply OK. This is an isolated protocol fixture.", ...(alias === "native" ? [] : ["--model", alias])];
    if (interactive) {
      const config = JSON.stringify({ hasCompletedOnboarding: true, theme: "dark", projects: { [root]: { hasTrustDialogAccepted: true } }, apiKeyApprovals: { approved: ["fixture-A", "fixture-B", "fixture-shell-B"] } });
      await fs.writeFile(path.join(configDir, ".claude.json"), config); await fs.writeFile(path.join(root, ".claude.json"), config);
      const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
      child = spawn("script", ["-qfec", [cli, ...args].map(quote).join(" "), "/dev/null"], { cwd: root, env, stdio: ["pipe", "pipe", "pipe"] });
    } else child = spawn(cli, args, { cwd: root, env, stdio: ["pipe", "pipe", "pipe"] });
    child.stderr.on("data", bytes => { stderr = (stderr + bytes).slice(-12000); });
    child.stdout.on("data", bytes => {
      terminal = (terminal + bytes.toString()).slice(-12000);
      pending += bytes;
      let end; while ((end = pending.indexOf("\n")) !== -1) {
        const line = pending.slice(0, end); pending = pending.slice(end + 1);
        try { const value = JSON.parse(line); events.push({ type: value.type, subtype: value.subtype }); if (value.type === "result") results.push({ subtype: value.subtype, is_error: value.is_error, result: value.result, errors: value.errors }); } catch { /* bounded diagnostics below */ }
      }
    });
    if (interactive) {
      await delay(2000);
      if (terminal.includes("fixture-A") && !terminal.includes("shift+tab")) { child.stdin.write("\x1b[A\r"); await delay(1500); }
    }
    const initial = await turn("fixture initial");
    assert.equal(initial.result.is_error, false); assert.ok(initial.calls.some(row => row.name === "A"));
    if (integrated) {
      const transition = await integration.switchTo(integration.b);
      assert.ok(transition.claudeEnv.keys.length >= 3);
      if (alias === "native") assert.deepEqual(transition.claudeEnv.restartKeys, ["ANTHROPIC_MODEL"]);
      await delay(3500); const retracted = await turn("fixture AiTool retracted");
      assert.ok(retracted.calls.length && retracted.calls.every(row => row.name === "official-fixture"));
      assert.ok(retracted.calls.every(row => row.customHeader === undefined));
      // The ten-second visibility period precedes the bounded native/root
      // lock wait. A busy real CLI can legitimately delay the cleanup.
      for (let i = 0; i < 1000; i++) {
        const doc = JSON.parse(await fs.readFile(settings, "utf8"));
        if (transition.claudeEnv.keys.every(key => !Object.hasOwn(doc.env || {}, key))) break;
        await delay(50);
      }
      const settledDocument = JSON.parse(await fs.readFile(settings, "utf8"));
      if (JSON.stringify(settledDocument.env) !== JSON.stringify(targetCredential)) {
        const doc = await integration.retractions.__test.readJournal(nativeContext);
        console.error(JSON.stringify({ settledDocument, journal: doc, calls, alias }));
      }
      assert.deepEqual(settledDocument.env, targetCredential);
      const settled = await turn("fixture AiTool settled"); assert.ok(settled.calls.every(row => row.name === "official-fixture"));
      await integration.switchTo(integration.a); await delay(3500);
      await integration.switchTo(integration.b); await integration.switchTo(integration.a);
      await delay(11000); const latest = await turn("fixture latest provider wins");
      assert.ok(latest.calls.length && latest.calls.every(row => row.name === "A" && row.authorization === "Bearer fixture-token-A"));
      assert.equal(JSON.parse(await fs.readFile(settings, "utf8")).env.ANTHROPIC_AUTH_TOKEN, "fixture-token-A");
      console.log(JSON.stringify({ version: execFileSync(cli, ["--version"], { env, encoding: "utf8" }).trim(), alias, credential, mode: interactive ? "aitool-interactive" : "aitool-print", initial, retracted, settled, latest, transition: transition.claudeEnv, automaticCleanup: true, rapidSwitch: true, parentShellUnchanged: env.ANTHROPIC_BASE_URL === baseB, calls, blocked, actualNative: true, actualAiToolSwitch: true, isolated: true }));
      return;
    }
    await rewrite(targetCredential);
    const deletedModel = await turn("fixture deleted model override");
    await rewrite({ ANTHROPIC_BASE_URL: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", ANTHROPIC_CUSTOM_HEADERS: "", [modelKey]: "", ...targetCredential });
    const blankModel = await turn("fixture blank model override");
    await rewrite(targetCredential);
    const settledModel = await turn("fixture settled model override");
    assert.ok([deletedModel, blankModel, settledModel].every(value => !value.result.is_error));
    console.log(JSON.stringify({ version: execFileSync(cli, ["--version"], { env, encoding: "utf8" }).trim(), alias, credential, mode: interactive ? "user-settings-interactive" : bare.length ? "bare-print" : "user-settings-print", initial, deletedModel, blankModel, settledModel, calls, blocked, actualNative: true, isolated: true }));
  } finally {
    if (child && child.exitCode === null) { child.stdin.end(); child.kill("SIGTERM"); await Promise.race([new Promise(resolve => child.once("exit", resolve)), delay(2000)]); if (child.exitCode === null) child.kill("SIGKILL"); }
    if (nativeContext) integration?.retractions.__test.stopTimer(nativeContext);
    os.homedir = originalHome;
    await Promise.all([close(first), close(second), close(proxy), close(official)]); await fs.rm(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
