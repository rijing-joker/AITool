"use strict";
// Official Kimi CLI loads runtime options saved through AiTool in a disposable
// HOME. The only model endpoint and key belong to the loopback fixture.
const fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path"), http = require("node:http"), assert = require("node:assert/strict");
const { execFile } = require("node:child_process"), { promisify } = require("node:util");
const run = promisify(execFile), kimi = require("../../src/lib/provider-switch/kimi");
(async () => {
  const binary = process.argv[2]; assert.ok(binary && path.isAbsolute(binary));
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-kimi-runtime-native-"));
  const calls = [], results = [];
  const server = http.createServer(async (req, res) => {
    if (req.url.endsWith("/models")) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "fixture-model" }] })); return; }
    assert.equal(req.url, "/v1/chat/completions");
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks)); calls.push(body);
    assert.equal(req.headers.authorization, "Bearer fixture-key");
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", model: "fixture-model", choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", model: "fixture-model", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } })}\n\ndata: [DONE]\n\n`);
  });
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const model = { provider: "fixture", model: "fixture-model", max_context_size: 8192, capabilities: ["thinking"], support_efforts: ["medium", "high"], off_effort: "none" };
    const base = { providers: { fixture: { type: "openai", base_url: `http://127.0.0.1:${server.address().port}/v1`, api_key: "fixture-key" } }, models: { main: model, worker: model }, default_model: "main", modelCatalog: { refreshOnStart: false } };
    for (const [name, config] of [
      ["saved-pool", { thinking: { enabled: true, effort: "high" }, secondary: { defaultModel: "worker", models: { main: "primary", worker: "review" }, defaultEffort: "medium" } }],
      ["disabled-thinking", { thinking: { enabled: false, effort: "high" }, secondary: { defaultModel: "worker", models: null, defaultEffort: "high" } }],
      ["reset-inheritance", { thinking: { enabled: null, effort: null }, secondary: { defaultModel: null, models: null, defaultEffort: null } }],
    ]) {
      const home = path.join(root, name), configPath = path.join(home, ".kimi-code/config.toml"); await fs.mkdir(path.dirname(configPath), { recursive: true }); await fs.writeFile(configPath, kimi.serializeDocument(base));
      const env = { ...process.env, HOME: home, USERPROFILE: home, KIMI_CODE_HOME: path.dirname(configPath), NO_COLOR: "1" };
      for (const key of ["KIMI_API_KEY", "KIMI_MODEL", "KIMI_MODEL_THINKING_EFFORT", "OPENAI_API_KEY", "OPENAI_BASE_URL", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "GOOGLE_API_KEY", "VERTEXAI_API_KEY"]) delete env[key];
      const source = `const o=require(${JSON.stringify(path.resolve(__dirname, "../../src/lib/provider-switch/kimi-options"))});(async()=>{const s=await o.read();await o.save(${JSON.stringify(config)},s.revision);console.log('saved');})().catch(e=>{console.error(e.message);process.exitCode=1});`;
      await run(process.execPath, ["-e", source], { env, cwd: home, timeout: 15000 });
      const before = calls.length;
      const result = await run(binary, ["-p", "Say OK without using tools", "--output-format", "stream-json"], { env, cwd: home, timeout: 25000, maxBuffer: 1024 * 1024 });
      assert.ok(result.stdout.includes("OK"), name); assert.equal(calls.length - before, 1, name);
      const doc = kimi.parseDocument(await fs.readFile(configPath, "utf8"));
      assert.deepEqual(JSON.parse(JSON.stringify(doc.providers)), base.providers);
      if (name === "disabled-thinking") assert.equal(doc.thinking.effort, "high");
      if (name === "reset-inheritance") { assert.equal(doc.thinking, undefined); assert.equal(doc.secondary_model, undefined); }
      results.push({ name, savedThroughAiTool: true, inferenceCalls: 1 });
    }
    const version = await run(binary, ["--version"], { timeout: 10000 });
    console.log(JSON.stringify({ nativeVersion: version.stdout.trim(), results }, null, 2));
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
