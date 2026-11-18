"use strict";
// Native protocol gates for the exact external release. All credentials,
// inference, background network, configuration and usage are isolated.
const assert = require("node:assert/strict"), fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path"), http = require("node:http");
const { spawn } = require("node:child_process"), { randomBytes } = require("node:crypto"), YAML = require("yaml");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const listen = server => new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const close = server => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
const encode = value => JSON.stringify(value);
(async () => {
  const core = process.argv[2]; assert.ok(path.isAbsolute(core || ""), "pass absolute release binary");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-core-protocols-")), clientKey = randomBytes(24).toString("hex"), managerKey = randomBytes(24).toString("hex");
  const calls = [], blocked = [], rejectedThreadKeys = new Set(), checks = [], schema = { type: "object", properties: { title: { type: "string" } }, required: ["title"], additionalProperties: false };
  let child, bridge;
  const upstream = http.createServer(async (req, res) => {
    try {
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString()), credential = req.headers['x-api-key'] || req.headers.authorization; calls.push({ path: req.url, body, credential });
      if (body.thread && rejectedThreadKeys.has(credential)) {
        res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"type":"error","error":{"type":"authentication_error","message":"fixture owner unavailable"}}'); return;
      }
      const mode = JSON.stringify(body).match(/fixture_(sig|nested|string|notype|sseerror|retry|date)/)?.[1];
      if (mode === "sseerror") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end('event: error\ndata: {"error":{"code":400,"status":"INVALID_ARGUMENT","message":"fixture SSE event error"}}\n\n'); return;
      }
      if (mode && mode !== "sig") {
        const status = ["retry", "date"].includes(mode) ? 429 : 400;
        res.writeHead(status, { "content-type": "application/json", ...(["retry", "date"].includes(mode) ? { "Retry-After": mode === "date" ? new Date(Date.now() + 45000).toUTCString() : "45" } : {}) });
        const error = mode === "string" ? { error: "fixture string error" } : mode === "notype" ? { error: { message: "fixture no-type error" } } : { error: { code: status, status: status === 429 ? "RESOURCE_EXHAUSTED" : "INVALID_ARGUMENT", message: "fixture nested error" } };
        res.end(encode(error)); return;
      }
      if (req.url.includes("/models/")) {
        const stream = req.url.includes("streamGenerateContent"), image = req.url.includes("image"), signature = mode === "sig";
        const response = { candidates: [{ content: { role: "model", parts: signature ? [{ thoughtSignature: "fixture-signature", text: "" }] : image ? [{ inlineData: { mimeType: "image/png", data: "RklOQUxfSU1BR0U=" } }] : [{ text: "fixture native Gemini" }], }, ...(!signature ? { finishReason: "STOP" } : {}) }],
          usageMetadata: { promptTokenCount: 12, candidatesTokenCount: signature ? 0 : 2, totalTokenCount: signature ? 12 : 14 }, modelVersion: image ? "gemini-3.1-flash-image" : "gemini-3-pro-preview", responseId: "resp_native_fixture" };
        // Complete JSON only rejects abnormal terminal zero output; plain
        // signature-only EOF detection applies to the streaming guard.
        if (signature && !stream) response.candidates[0].finishReason = "MALFORMED_FUNCTION_CALL";
        res.writeHead(200, { "content-type": stream ? "text/event-stream" : "application/json" });
        if (stream && image) res.write("data: " + encode({ candidates: [{ content: { role: "model", parts: [{ thought: true, inlineData: { mimeType: "image/png", data: "RFJBRlRfVEhPVUdIVA==" } }] } }], modelVersion: "gemini-3.1-flash-image" }) + "\n\n");
        res.end(stream ? "data: " + encode(response) + "\n\n" : encode(response)); return;
      }
      if (req.url.includes("/messages")) {
        const response = { id: "msg_native_fixture_" + calls.length, type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: '{"title":"fixture schema"}' }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 12, output_tokens: 2 } };
        if (!body.stream) { res.writeHead(200, { "content-type": "application/json" }); res.end(encode(response)); return; }
        res.writeHead(200, { "content-type": "text/event-stream" });
        const event = (type, value) => res.write(`event: ${type}\ndata: ${encode({ type, ...value })}\n\n`);
        event("message_start", { message: { ...response, content: [], stop_reason: null, usage: { input_tokens: 12, output_tokens: 0 } } });
        event("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
        event("content_block_delta", { index: 0, delta: { type: "text_delta", text: '{"title":"fixture schema"}' } });
        event("content_block_stop", { index: 0 }); event("message_delta", { delta: { stop_reason: "end_turn" }, usage: { output_tokens: 2 } }); event("message_stop", {}); res.end(); return;
      }
      throw new Error("unexpected fixture path " + req.url);
    } catch (error) { res.writeHead(500); res.end(encode({ error: { message: error.message } })); }
  });
  const tripwire = http.createServer((req, res) => { blocked.push(req.url); res.writeHead(502); res.end("outbound blocked"); });
  tripwire.on("connect", (req, socket) => { blocked.push(req.url); socket.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n"); });
  try {
    await listen(upstream); await listen(tripwire); const reservation = http.createServer(); await listen(reservation); const port = reservation.address().port; await close(reservation);
    const baseUpstream = `http://127.0.0.1:${upstream.address().port}`, proxy = `http://127.0.0.1:${tripwire.address().port}`;
    const config = { "config-version": 8, server: { host: "127.0.0.1", port }, management: { "secret-key": managerKey, "allow-remote": false, "disable-control-panel": true }, access: { "api-keys": [clientKey] }, oauth: { "auth-dir": path.join(root, "auths") },
      observability: { logs: { "request-log": false, "error-logs-max-files": 0 }, usage: { "usage-statistics-enabled": true, "redis-usage-queue-retention-seconds": 3600 } },
      routing: { retry: { "request-retry": 0 }, "session-affinity": false },
      "api-keys": { gemini: [{ name: "native-gemini-fixture", "base-url": baseUpstream, keys: [{ "api-key": "fixture-gemini-key", "proxy-url": "direct" }],
        models: [{ name: "gemini-3-pro-preview", alias: "r1-thinking" }, { name: "gemini-3.1-flash-image", alias: "r1-image" }, ...["sig", "nested", "string", "notype", "sseerror", "retry", "date"].map(name => ({ name: `gemini-fixture-${name}`, alias: `r1-${name}` }))] }],
        claude: [{ name: "native-claude-fixture", "base-url": baseUpstream, keys: [{ "api-key": "fixture-claude-key-a", "proxy-url": "direct" }, { "api-key": "fixture-claude-key-b", "proxy-url": "direct" }], models: [{ name: "claude-sonnet-5-5", alias: "r1-schema" }] }] } };
    await fs.mkdir(config.oauth["auth-dir"]); await fs.mkdir(path.join(root, "launch")); await fs.writeFile(path.join(root, "config.yaml"), YAML.stringify(config), { mode: 0o600 });
    const log = require("node:fs").openSync(path.join(root, "core.log"), "a");
    child = spawn(core, ["-config", path.join(root, "config.yaml"), "-local-model"], { cwd: path.join(root, "launch"), env: { ...process.env, HOME: root, HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy, NO_PROXY: "127.0.0.1,localhost", http_proxy: proxy, https_proxy: proxy, all_proxy: proxy, no_proxy: "127.0.0.1,localhost" }, stdio: ["ignore", log, log] }); require("node:fs").closeSync(log);
    const base = `http://127.0.0.1:${port}`, headers = { authorization: `Bearer ${clientKey}`, "content-type": "application/json" };
    let ready = false;
    for (let i = 0; i < 80; i++) { try { ready = (await fetch(base + "/v1/models", { headers, signal: AbortSignal.timeout(500) })).ok; } catch {} if (ready || child.exitCode !== null) break; await delay(100); }
    assert.ok(ready, "core failed startup");
    const nativeResponse = await fetch(base + '/v8/management/config', { headers: { authorization: `Bearer ${managerKey}` }, signal: AbortSignal.timeout(5000) });
    assert.equal(nativeResponse.status, 200); const nativeConfig = await nativeResponse.json();
    // The management snapshot preserves the submitted sparse document, not
    // every effective default. The release's default-off contract is checked
    // by the separate pinned-source config/executor gates.
    assert.equal(nativeConfig.upstream?.antigravity?.['tos-pause-window'], undefined);
    checks.push('native sparse config leaves pool TOS pause unset');
    const paths = require("../../src/lib/proxy/paths"), proxyConfig = require("../../src/lib/proxy/config"); paths.usageDir = path.join(root, "usage"); paths.bucketsStatePath = path.join(root, "usage/buckets.json");
    proxyConfig.getServerPort = () => port; proxyConfig.getManagementKey = () => managerKey; require("../../src/lib/local-api").resolveQueuePath = () => path.join(root, "queue.jsonl");
    bridge = require("../../src/lib/proxy/usage-bridge"); bridge.startBridge(); for (let i = 0; i < 40 && !bridge.bridgeStatus().running; i++) await delay(50); await delay(150);
    const request = (route, body) => fetch(base + route, { method: "POST", headers, body: encode(body), signal: AbortSignal.timeout(15000) });
    for (const stream of [false, true]) {
      const response = await request(`/v1beta/models/r1-thinking:${stream ? "streamGenerateContent?alt=sse" : "generateContent"}`, { contents: [{ role: "user", parts: [{ text: "fixture native thinking" }] }], generationConfig: { thinkingConfig: { thinkingLevel: "high" } } });
      assert.equal(response.status, 200); assert.ok((await response.text()).includes("fixture native Gemini"));
      assert.equal(calls.at(-1).body.generationConfig.thinkingConfig.thinkingLevel, "high"); assert.equal(calls.at(-1).body.generationConfig.thinkingConfig.thinkingBudget, undefined); checks.push(`Gemini native thinkingLevel:${stream ? "SSE" : "JSON"}`);
      const image = await request("/v1/responses", { model: "r1-image", input: "fixture image", stream }); assert.equal(image.status, 200);
      const imageText = await image.text(); assert.ok(imageText.includes("image_generation_call") && imageText.includes("RklOQUxfSU1BR0U="), imageText); assert.ok(!imageText.includes("RFJBRlRfVEhPVUdIVA==")); checks.push(`Gemini image to Responses:${stream ? "SSE" : "JSON"}`);
      for (const format of ["chat", "responses"]) {
        const body = format === "chat" ? { model: "r1-schema", messages: [{ role: "user", content: "fixture schema" }], stream, response_format: { type: "json_schema", json_schema: { name: "fixture", strict: true, schema } } }
          : { model: "r1-schema", input: "fixture schema", stream, text: { format: { type: "json_schema", name: "fixture", strict: true, schema } } };
        const response = await request(format === "chat" ? "/v1/chat/completions" : "/v1/responses", body); assert.equal(response.status, 200); assert.ok((await response.text()).includes("fixture schema"));
        assert.deepEqual(calls.at(-1).body.output_config.format, { type: "json_schema", schema }); checks.push(`Claude JSON Schema from ${format}:${stream ? "SSE" : "JSON"}`);
      }
      const sig = await request("/v1/messages", { model: "r1-sig", messages: [{ role: "user", content: "fixture_sig" }], max_tokens: 128, stream });
      const sigText = await sig.text(); assert.equal(sig.status, 502, sigText); assert.ok(!sigText.includes('"type":"message_start"'), "signature-only output committed HTTP success"); checks.push(stream ? "signature-only SSE EOF before commit" : "abnormal terminal zero-output JSON");
    }
    for (const mode of ["nested", "string", "notype", "sseerror", "retry", "date"]) {
      const response = await request("/v1/chat/completions", { model: `r1-${mode}`, messages: [{ role: "user", content: `fixture_${mode}` }], stream: mode === "sseerror" });
      const text = await response.text();
      if (mode === "sseerror") assert.ok(response.status >= 400, `SSE event error committed success: ${response.status} ${text}`);
      else assert.equal(response.status, ["retry", "date"].includes(mode) ? 429 : 400, text);
      assert.ok(JSON.parse(text).error, text);
      if (["retry", "date"].includes(mode)) {
        assert.ok(Number(response.headers.get("retry-after")) >= 30, encode(Object.fromEntries(response.headers)));
        const before = calls.length, cooled = await request("/v1/chat/completions", { model: `r1-${mode}`, messages: [{ role: "user", content: "fixture cooled" }] });
        assert.equal(cooled.status, 429, await cooled.text()); assert.equal(calls.length, before, "cooldown called upstream again");
      }
      checks.push(`native errors:${mode}`);
    }
    for (const stream of [false, true]) {
      const body = { model: 'r1-schema', max_tokens: 128, stream, messages: [{ role: 'user', content: 'fixture thread' }], thread: { type: 'create' } };
      const created = await request('/v1/messages', body); assert.equal(created.status, 200); const createdText = await created.text(), owner = calls.at(-1).credential;
      assert.ok(typeof owner === 'string' && owner.includes('fixture-claude-key-'), 'native fixture did not observe credential identity');
      const createdId = stream ? JSON.parse(createdText.match(/data: (\{"type":"message_start"[^\n]*)/)[1]).message.id : JSON.parse(createdText).id;
      assert.equal(calls.at(-1).body.thread.type, 'create');
      const continued = await request('/v1/messages', { ...body, thread: { type: 'continue', previous_message_id: createdId } }); assert.equal(continued.status, 200); const continuedText = await continued.text();
      assert.equal(calls.at(-1).credential, owner, 'thread changed upstream owner');
      const continuedId = stream ? JSON.parse(continuedText.match(/data: (\{"type":"message_start"[^\n]*)/)[1]).message.id : JSON.parse(continuedText).id;
      rejectedThreadKeys.add(owner); const before = calls.length;
      const unavailable = await request('/v1/messages', { ...body, thread: { type: 'continue', previous_message_id: continuedId } });
      const unavailableText = await unavailable.text(); assert.equal(unavailable.status, 404, unavailableText); assert.ok(unavailableText.includes('thread_not_found'), unavailableText);
      assert.equal(calls.length, before + 1, 'unavailable owner was replayed to another credential'); assert.equal(calls.at(-1).credential, owner);
      checks.push(`Claude bound thread owner unavailable:${stream ? 'SSE' : 'JSON'}`);
    }
    for (let i = 0; i < 100 && bridge.bridgeStatus().eventsSeenSinceConnect < calls.length; i++) await delay(50);
    const records = await require("../../src/lib/proxy/usage-records").createUsageRecordStore().readRecords(paths.usageDir);
    assert.equal(records.length, calls.length); assert.equal(new Set(records.map(row => row.execution_id)).size, calls.length);
    console.log(encode({ checks, upstreamCalls: calls.length, usageRecords: records.length, actualExternalCore: true, isolated: true, blockedNetworkRequests: blocked.length }));
  } catch (error) { console.error((await fs.readFile(path.join(root, "core.log"), "utf8").catch(() => "")).slice(-3500)); throw error; }
  finally {
    if (child && child.exitCode === null && child.signalCode === null) { const exited = new Promise(resolve => child.once("exit", resolve)); child.kill("SIGINT"); await Promise.race([exited, delay(5000)]); if (child.exitCode === null && child.signalCode === null) { child.kill("SIGKILL"); await exited; } }
    bridge?.stopBridge(); await close(upstream); await close(tripwire); await fs.rm(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
