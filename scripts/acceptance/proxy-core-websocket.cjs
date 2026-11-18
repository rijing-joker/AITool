"use strict";
// Public Responses WebSocket through the actual external core and a deterministic
// loopback SSE upstream. No installed core, native account or user queue changes.
const assert = require("node:assert/strict"), fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path"), http = require("node:http");
const { spawn } = require("node:child_process"), { randomBytes } = require("node:crypto");
const YAML = require("yaml"), { WebSocket } = require(require("node:module").createRequire(path.resolve(__dirname, "../../dashboard/package.json")).resolve("ws"));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const listen = server => new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const close = server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
(async () => {
  const core = process.argv[2]; assert.ok(path.isAbsolute(core || ""));
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-core-ws-")), clientKey = randomBytes(24).toString("hex"), managerKey = randomBytes(24).toString("hex");
  const calls = [], modes = new Map(), sockets = new Set(); let canceled = false, child, bridge;
  const upstream = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const activeInput = body.messages?.filter(value => value.role === "user").at(-1) ?? body;
    const mode = JSON.stringify(activeInput).match(/fixture_(before|after|cancel|normal|follow)/)?.[1] || "normal";
    calls.push({ mode, messages: body.messages }); modes.set(mode, (modes.get(mode) || 0) + 1);
    if (mode === "before" && modes.get(mode) === 1) { res.writeHead(503, { "content-type": "application/json" }); res.end('{"error":{"message":"temporary fixture error","type":"server_error"}}'); return; }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const event = (delta, finish = null, usage) => res.write(`data: ${JSON.stringify({ id: "chatcmpl-ws-fixture", object: "chat.completion.chunk", model: "fixture-model", choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`);
    if (mode === "cancel") { res.flushHeaders(); res.once("close", () => { canceled = true; }); return; }
    event({ role: "assistant", content: "fixture OK" });
    if (mode === "after") { await delay(100); res.end(); return; }
    event({}, "stop", { prompt_tokens: 12, completion_tokens: 2, total_tokens: 14 }); res.end("data: [DONE]\n\n");
  });
  try {
    await listen(upstream); const reservation = http.createServer(); await listen(reservation); const port = reservation.address().port; await close(reservation);
    const config = { "config-version": 8, server: { host: "127.0.0.1", port }, management: { "secret-key": managerKey, "allow-remote": false, "disable-control-panel": true },
      access: { "api-keys": [clientKey] }, oauth: { "auth-dir": path.join(root, "auths") },
      observability: { logs: { "request-log": false, "error-logs-max-files": 0 }, usage: { "usage-statistics-enabled": true, "redis-usage-queue-retention-seconds": 3600 } },
      routing: { retry: { "request-retry": 1 }, "session-affinity": false },
      "api-keys": { "openai-compatibility": [{ name: "ws-fixture", "base-url": `http://127.0.0.1:${upstream.address().port}/v1`, keys: [{ "api-key": "fixture-a", "proxy-url": "direct" }, { "api-key": "fixture-b", "proxy-url": "direct" }], models: [{ name: "fixture-model", alias: "ws-smoke" }] }] } };
    await fs.mkdir(config.oauth["auth-dir"]); await fs.writeFile(path.join(root, "config.yaml"), YAML.stringify(config), { mode: 0o600 });
    await fs.mkdir(path.join(root, "launch"));
    const output = require("node:fs").openSync(path.join(root, "core.log"), "a");
    child = spawn(core, ["-config", path.join(root, "config.yaml"), "-local-model"], { cwd: path.join(root, "launch"), stdio: ["ignore", output, output] }); require("node:fs").closeSync(output);
    const base = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let i = 0; i < 80; i++) { try { ready = (await fetch(base + "/v1/models", { headers: { authorization: `Bearer ${clientKey}` }, signal: AbortSignal.timeout(500) })).ok; } catch {} if (ready || child.exitCode !== null) break; await delay(100); }
    assert.ok(ready, "core startup failed");
    const paths = require("../../src/lib/proxy/paths"), proxyConfig = require("../../src/lib/proxy/config");
    paths.usageDir = path.join(root, "usage"); paths.bucketsStatePath = path.join(root, "usage/buckets.json");
    proxyConfig.getServerPort = () => port; proxyConfig.getManagementKey = () => managerKey;
    require("../../src/lib/local-api").resolveQueuePath = () => path.join(root, "queue.jsonl");
    bridge = require("../../src/lib/proxy/usage-bridge"); bridge.startBridge();
    for (let i = 0; i < 40 && !bridge.bridgeStatus().running; i++) await delay(50);
    assert.equal(bridge.bridgeStatus().lastError, null); await delay(150);
    const connect = () => new Promise((resolve, reject) => { const socket = new WebSocket(`ws://127.0.0.1:${port}/v1/responses`, { headers: { authorization: `Bearer ${clientKey}` } }); sockets.add(socket); socket.once("close", () => sockets.delete(socket)); socket.once("open", () => resolve(socket)); socket.once("error", reject); });
    const turn = (socket, message) => new Promise((resolve, reject) => {
      const events = [], timer = setTimeout(() => { cleanup(); socket.terminate(); reject(new Error("WS fixture turn timed out: " + events.map(value => value.type).join(","))); }, 10000);
      const cleanup = () => { clearTimeout(timer); socket.removeListener("message", receive); socket.removeListener("close", ended); socket.removeListener("error", failed); };
      const ended = () => { cleanup(); resolve({ events, closed: true }); };
      const failed = error => { cleanup(); reject(error); };
      const receive = bytes => { const value = JSON.parse(bytes.toString()); events.push(value); if (["response.completed", "response.failed", "error"].includes(value.type)) { cleanup(); resolve({ events, closed: false }); } };
      socket.on("message", receive); socket.once("close", ended); socket.once("error", failed); socket.send(JSON.stringify(message));
    });
    const message = input => ({ type: "response.create", model: "ws-smoke", input: Array.isArray(input) ? input : [{ role: "user", content: [{ type: "input_text", text: input }] }], stream: true });
    const checks = [];
    let socket = await connect();
    const normal = await turn(socket, message("fixture_normal"));
    assert.ok(JSON.stringify(normal.events).includes("fixture OK")); assert.ok(normal.events.some(value => value.type === "response.completed"));
    const id = normal.events.find(value => value.type === "response.completed").response.id;
    const follow = await turn(socket, { ...message("fixture_follow"), previous_response_id: id });
    assert.ok(follow.events.some(value => value.type === "response.completed"));
    assert.equal(modes.get("normal"), 1); assert.equal(modes.get("follow"), 1); socket.close(); checks.push("text/follow-up");
    socket = await connect(); const prewarmCount = calls.length;
    const prewarm = await turn(socket, { ...message([]), generate: false });
    assert.ok(prewarm.events.some(value => value.type === "response.completed")); assert.equal(calls.length, prewarmCount); socket.close(); checks.push("local prewarm");
    socket = await connect(); const before = await turn(socket, message("fixture_before"));
    assert.ok(before.events.some(value => value.type === "response.completed"), JSON.stringify(before)); assert.equal(modes.get("before"), 2); socket.close(); checks.push("retry before commit");
    socket = await connect(); const after = await turn(socket, message("fixture_after"));
    assert.ok(JSON.stringify(after.events).includes("fixture OK")); assert.ok(after.closed || after.events.some(value => ["response.failed", "error"].includes(value.type)), JSON.stringify(after));
    await delay(300); assert.equal(modes.get("after"), 1, "a submitted turn must not execute twice"); socket.close(); checks.push("no retry after text commit");
    socket = await connect(); socket.send(JSON.stringify(message("fixture_cancel")));
    for (let i = 0; i < 30 && !modes.get("cancel"); i++) await delay(50); socket.close();
    for (let i = 0; i < 40 && !canceled; i++) await delay(50);
    assert.ok(canceled, "upstream did not observe client disconnect"); checks.push("client cancellation");
    for (let i = 0; i < 40 && bridge.bridgeStatus().eventsSeenSinceConnect < calls.length; i++) await delay(50);
    const records = await require("../../src/lib/proxy/usage-records").createUsageRecordStore().readRecords(paths.usageDir);
    assert.equal(records.length, calls.length, "one retained usage record per actual upstream attempt");
    const identities = records.map(({ id, request_id, execution_id, timestamp, failed, canceled, source_hash }) => ({ id, request_id, execution_id, timestamp, failed, canceled, source_hash }));
    assert.ok(records.every(row => typeof row.execution_id === "string" && row.execution_id), JSON.stringify(identities));
    assert.equal(new Set(records.map(row => row.execution_id)).size, calls.length, "actual attempts retain unique execution identities");
    assert.equal(new Set(records.map(row => row.request_id)).size, 4, "connection request identity is shared by turns/retries");
    console.log(JSON.stringify({ checks, upstreamCalls: calls.length, usageRecords: records.length, uniqueRequests: new Set(records.map(row => row.request_id)).size, identities, modes: Object.fromEntries(modes), actualExternalCore: true }));
  } catch (error) { console.error((await fs.readFile(path.join(root, "core.log"), "utf8").catch(() => "")).slice(-3000)); throw error; }
  finally {
    for (const socket of sockets) socket.terminate();
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once("exit", resolve));
      child.kill("SIGINT"); await Promise.race([exited, delay(5000)]);
      if (child.exitCode === null && child.signalCode === null) { child.kill("SIGKILL"); await exited; }
    }
    if (bridge) bridge.stopBridge(); await close(upstream); await fs.rm(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
