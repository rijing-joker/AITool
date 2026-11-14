"use strict";
// Actual-core shutdown test; all files, credentials and inference are fixtures.
const fs = require("node:fs/promises"), sync = require("node:fs"), path = require("node:path"), os = require("node:os"), http = require("node:http"), cp = require("node:child_process"), assert = require("node:assert/strict");
const YAML = require("yaml");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const listen = server => new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
(async () => {
  const binary = process.argv[2]; assert.ok(path.isAbsolute(binary));
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-drain-"));
  let notify, child, bridge;
  const started = new Promise(resolve => { notify = resolve; });
  const upstream = http.createServer(async (req, res) => {
    for await (const ignored of req) void ignored;
    notify(); await delay(7500);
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
    const log = sync.openSync(path.join(root, "core.log"), "a");
    child = cp.spawn(binary, ["-config", paths.configPath, "-local-model"], { cwd: root, stdio: ["ignore", log, log] }); sync.closeSync(log);
    await fs.writeFile(paths.pidPath, String(child.pid));
    const configModule = require("../../src/lib/proxy/config"); configModule.getManagementKey = () => "fixture-management";
    require("../../src/lib/local-api").resolveQueuePath = () => path.join(root, "queue.jsonl");
    for (let i = 0; i < 80; i++) {
      try { if ((await fetch(`http://127.0.0.1:${port}/v1/models`, { headers: { authorization: "Bearer fixture-client" } })).ok) break; } catch {}
      await delay(100);
    }
    bridge = require("../../src/lib/proxy/usage-bridge"); bridge.startBridge(); await delay(300);
    const pending = fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: "POST", headers: { authorization: "Bearer fixture-client", "content-type": "application/json" }, body: JSON.stringify({ model: "drain", messages: [{ role: "user", content: "fixture" }] }), signal: AbortSignal.timeout(20000) }).then(async response => ({ status: response.status, body: await response.text() }));
    await Promise.race([started, delay(10000).then(() => { throw new Error("Fixture upstream was not called"); })]);
    const manager = require("../../src/lib/proxy/manager");
    assert.equal(manager.stopBudgetMs(config), 18000);
    const at = Date.now(), stop = manager.stop();
    const answer = await pending; assert.equal(answer.status, 200); assert.ok(answer.body.includes("drained"));
    await stop;
    assert.ok(Date.now() - at >= 7000, "manager must outlive its former six-second cap");
    await delay(200); bridge.stopBridge();
    const names = await fs.readdir(paths.usageDir), records = (await Promise.all(names.filter(name => name.startsWith("records-")).map(name => fs.readFile(path.join(paths.usageDir, name), "utf8")))).join("").trim().split("\n").filter(Boolean).map(JSON.parse);
    assert.equal(records.length, 1); assert.equal(records[0].failed, false);
    console.log(JSON.stringify({ elapsedMs: Date.now() - at, completed: true, usageRecords: records.length, coreExited: child.exitCode !== null }));
  } finally {
    bridge?.stopBridge(); if (child && child.exitCode === null) child.kill("SIGKILL");
    await new Promise(resolve => { upstream.close(resolve); upstream.closeAllConnections(); });
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
