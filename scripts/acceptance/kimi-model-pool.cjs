"use strict";

// Usage: node scripts/acceptance/kimi-model-pool.cjs /absolute/path/to/kimi
// Valid configurations through the official CLI and a loopback upstream.
// Text prompt mode does not reject every bad pool at startup; negative
// write-admission cases are covered by upstream-20261118-kimi-references.test.js.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const { execFile } = require("node:child_process");
const kimi = require("../../src/lib/provider-switch/kimi");

const run = (binary, args, options) => new Promise(resolve => execFile(binary, args, {
  timeout: 25000, maxBuffer: 1024 * 1024, ...options,
}, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })));

(async () => {
  const binary = process.argv[2];
  assert.ok(binary && path.isAbsolute(binary), "Pass the absolute Kimi CLI binary path");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-kimi-native-pool-"));
  let calls = 0;
  const upstream = http.createServer(async (req, res) => {
    if (req.url?.endsWith("/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "fixture-model" }] }));
      return;
    }
    assert.equal(req.url, "/v1/chat/completions");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    calls++;
    const usage = { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 };
    if (body.stream) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const [delta, finish_reason, finalUsage] of [[{ role: "assistant", content: "OK" }, null, undefined], [{}, "stop", usage]]) {
        res.write(`data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", model: "fixture-model", choices: [{ index: 0, delta, finish_reason }], ...(finalUsage ? { usage: finalUsage } : {}) })}\n\n`);
      }
      res.end("data: [DONE]\n\n");
    } else {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "fixture", object: "chat.completion", model: "fixture-model", choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }], usage }));
    }
  });
  try {
    await new Promise(resolve => upstream.listen(0, "127.0.0.1", resolve));
    const provider = { type: "openai", base_url: `http://127.0.0.1:${upstream.address().port}/v1`, api_key: "fixture-key" };
    const model = { provider: "fixture", model: "fixture-model", max_context_size: 8192, capabilities: ["thinking"], support_efforts: ["medium", "high"] };
    const base = { providers: { fixture: provider }, models: { kept: model, poolOnly: model }, default_model: "kept", secondary_model: { default_model: "kept", default_effort: "medium", models: { kept: "default", poolOnly: "specialist" } } };
    const cases = [
      ["valid-pool", true, () => {}],
      ["legacy-default", true, doc => { doc.secondary_model = { model: "poolOnly", default_effort: "high" }; }],
    ];
    const version = await run(binary, ["--version"], { cwd: root });
    assert.equal(version.code, 0);
    const results = [];
    for (const [name, accepted, mutate] of cases) {
      const home = path.join(root, name), doc = structuredClone(base);
      await fs.mkdir(home);
      mutate(doc);
      await fs.writeFile(path.join(home, "config.toml"), kimi.serializeDocument(doc));
      const before = calls;
      const result = await run(binary, ["-p", "Say OK without using tools", "--output-format", "stream-json"], {
        cwd: home, env: { ...process.env, KIMI_CODE_HOME: home, NO_COLOR: "1" },
      });
      assert.equal(result.code, 0, `${name}: ${result.stderr}\n${result.stdout}`);
      assert.equal(calls - before, 1, `${name} must reach only the fixture upstream once`);
      assert.ok(result.stdout.includes("OK"), name);
      results.push({ name, accepted, inferenceCalls: calls - before });
    }
    console.log(JSON.stringify({ nativeVersion: version.stdout.trim(), results }, null, 2));
  } finally {
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
