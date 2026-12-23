"use strict";
// Actual-core shutdown test; all files, credentials and inference are fixtures.
// Usage: node proxy-core-drain.cjs /absolute/cli-proxy-api [stop|restart|manager]
const fs = require("node:fs/promises"), sync = require("node:fs"), path = require("node:path"), os = require("node:os"), http = require("node:http"), cp = require("node:child_process"), assert = require("node:assert/strict");
const YAML = require("yaml");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const listen = server => new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
(async () => {
  const binary = process.argv[2]; assert.ok(path.isAbsolute(binary));
  const action = process.argv[3] || "stop"; assert.ok(["stop", "restart", "manager"].includes(action));
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-drain-"));
  let notify, child, bridge, api;
  const children = [], spawn = cp.spawn;
  // Keep the exact managed command line. On macOS/Windows an extra flag
  // correctly fails the manager's PID ownership check. Block background
  // fetches with a loopback proxy instead and track every fixture child.
  cp.spawn = (file, args, options) => {
    const offline = "http://127.0.0.1:1";
    const child = spawn(file, args, file !== binary ? options : {
      ...options,
      env: { ...(options?.env || process.env), HTTP_PROXY: offline, HTTPS_PROXY: offline,
        http_proxy: offline, https_proxy: offline, NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost" },
    });
    if (file === binary) children.push(child);
    return child;
  };
  const started = new Promise(resolve => { notify = resolve; });
  let calls = 0;
  const upstream = http.createServer(async (req, res) => {
    for await (const ignored of req) void ignored;
    if (++calls === 1) { notify(); await delay(7500); }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "fixture", object: "chat.completion", model: "fixture", choices: [{ index: 0, message: { role: "assistant", content: "drained" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }));
  });
  try {
    await listen(upstream);
    const reserver = http.createServer(); await listen(reserver); const port = reserver.address().port; await new Promise(resolve => reserver.close(resolve));
    const paths = require("../../src/lib/proxy/paths");
    const originalRoot = paths.proxyRoot;
    for (const [key, value] of Object.entries(paths)) if (typeof value === "string" && (value === originalRoot || value.startsWith(originalRoot + path.sep))) paths[key] = root + value.slice(originalRoot.length);
    paths.proxyRoot = root; paths.binPath = binary; paths.configPath = path.join(root, "config.yaml"); paths.pidPath = path.join(root, "core.pid");
    paths.usageDir = path.join(root, "usage"); paths.bucketsStatePath = path.join(paths.usageDir, "buckets.json");
    const config = { "config-version": 8, server: { host: "127.0.0.1", port, "shutdown-timeout": 12 }, management: { "secret-key": "fixture-management", "disable-control-panel": true }, access: { "api-keys": ["fixture-client"] }, oauth: { "auth-dir": path.join(root, "auth") }, observability: { usage: { "usage-statistics-enabled": true } }, "api-keys": { "openai-compatibility": [{ name: "fixture", "base-url": `http://127.0.0.1:${upstream.address().port}/v1`, keys: [{ "api-key": "fixture", "proxy-url": "direct" }], models: [{ name: "fixture", alias: "drain" }] }] } };
    await fs.mkdir(config.oauth["auth-dir"]); await fs.writeFile(paths.configPath, YAML.stringify(config));
    await fs.writeFile(paths.settingsPath, JSON.stringify({ managementKey: "fixture-management" }));
    const log = sync.openSync(path.join(root, "core.log"), "a");
    child = cp.spawn(binary, ["-config", paths.configPath], { cwd: root, stdio: ["ignore", log, log] }); sync.closeSync(log);
    await fs.writeFile(paths.pidPath, String(child.pid));
    require("../../src/lib/local-api").resolveQueuePath = () => path.join(root, "queue.jsonl");
    for (let i = 0; i < 80; i++) {
      try { if ((await fetch(`http://127.0.0.1:${port}/v1/models`, { headers: { authorization: "Bearer fixture-client" } })).ok) break; } catch {}
      await delay(100);
    }
    bridge = require("../../src/lib/proxy/usage-bridge"); bridge.startBridge(); await delay(300);
    const infer = () => fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: "POST", headers: { authorization: "Bearer fixture-client", "content-type": "application/json" }, body: JSON.stringify({ model: "drain", messages: [{ role: "user", content: "fixture" }] }), signal: AbortSignal.timeout(20000) }).then(async response => ({ status: response.status, body: await response.text() }));
    const { handleProxyApiRequest } = require("../../src/lib/proxy/api");
    api = http.createServer((req, res) => {
      handleProxyApiRequest(req, res, new URL(req.url, "http://localhost"), { isAuthorizedLocalMutation: () => true })
        .catch(error => { res.writeHead(500); res.end(error.message); });
    });
    await listen(api);
    const pending = infer();
    await Promise.race([started, delay(10000).then(() => { throw new Error("Fixture upstream was not called"); })]);
    const manager = require("../../src/lib/proxy/manager");
    assert.equal(manager.stopBudgetMs(config), 18000);
    const at = Date.now(), stop = action === "manager" ? manager.stop()
      : fetch(`http://127.0.0.1:${api.address().port}/api/proxy/${action}`, { method: "POST" }).then(async response => {
        const body = await response.json(); assert.equal(response.status, 200, JSON.stringify(body)); assert.equal(body.ok, true);
      });
    const answer = await pending; assert.equal(answer.status, 200); assert.ok(answer.body.includes("drained"));
    await stop;
    assert.ok(Date.now() - at >= 7000, "manager must outlive its former six-second cap");
    if (action === "restart") {
      for (let i = 0; i < 50 && !bridge.bridgeStatus().running; i++) await delay(100);
      assert.equal(bridge.bridgeStatus().running, true, "bridge reconnects to the replacement core");
      assert.equal((await infer()).status, 200);
    } else if (action === "stop") assert.equal(bridge.bridgeStatus().running, false);
    await delay(200); bridge.stopBridge();
    const names = await fs.readdir(paths.usageDir), records = (await Promise.all(names.filter(name => name.startsWith("records-")).map(name => fs.readFile(path.join(paths.usageDir, name), "utf8")))).join("").trim().split("\n").filter(Boolean).map(JSON.parse);
    const expected = action === "restart" ? 2 : 1;
    assert.equal(records.length, expected); assert.ok(records.every(row => row.failed === false));
    assert.equal(new Set(records.map(row => row.id)).size, expected);
    const queue = (await fs.readFile(path.join(root, "queue.jsonl"), "utf8")).trim().split("\n").map(JSON.parse);
    const latest = new Map(queue.map(row => [`${row.model}:${row.hour_start}`, row]));
    assert.equal([...latest.values()].reduce((total, row) => total + row.total_tokens, 0), expected * 12);
    assert.notEqual(child.exitCode, null);
    console.log(JSON.stringify({ action, elapsedMs: Date.now() - at, completed: true, usageRecords: records.length, coreExited: true }));
  } finally {
    bridge?.stopBridge();
    for (const core of children) if (core.exitCode === null) core.kill("SIGKILL");
    await Promise.all(children.filter(core => core.exitCode === null && core.signalCode === null).map(core => new Promise(resolve => core.once("exit", resolve))));
    cp.spawn = spawn;
    if (api) await new Promise(resolve => { api.close(resolve); api.closeAllConnections(); });
    await new Promise(resolve => { upstream.close(resolve); upstream.closeAllConnections(); });
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
