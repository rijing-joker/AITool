"use strict";

const assert = require("node:assert/strict");
const { execFile, spawnSync } = require("node:child_process");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { test } = require("node:test");
const { promisify } = require("node:util");
const run = promisify(execFile);
const { createOllamaProxyServer, resolveOllamaLedgerPath } = require("../src/lib/ollama-proxy");
const { changeMlxHook, readRecordedMlxHooks, resolveMlxLedgerPath } = require("../src/lib/mlx-hook");
const { getModelPricingInfo } = require("../src/lib/pricing");

async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-local-models-"));
  t.after(() => fs.rm(home, { force: true, recursive: true }));
  const tracker = path.join(home, ".tokentracker", "tracker");
  await fs.mkdir(tracker, { recursive: true });
  return { home, tracker };
}

async function listen(t, server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return `http://127.0.0.1:${server.address().port}`;
}

const rows = raw => raw.trim().split("\n").map(JSON.parse);
async function verifySync({ home, tracker }, source, total) {
  const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"), ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) };
  const sync = () => run(process.execPath, [path.resolve(__dirname, "../bin/tracker.js"), "sync", "--auto", "--from-notify", "--source", source, "--wait-for-lock"], { env, timeout: 30000 });
  const queue = path.join(tracker, "queue.jsonl");
  await sync();
  const first = await fs.readFile(queue, "utf8");
  await sync();
  assert.equal(await fs.readFile(queue, "utf8"), first);
  assert.equal(rows(first).filter(row => row.source === source).reduce((sum, row) => sum + row.total_tokens, 0), total);
  assert.deepEqual(getModelPricingInfo("gpt-5.5", { source }), { status: "free", source: "local_inference", input: 0, output: 0, cache_read: 0, cache_write: 0 });
}

test("Ollama JSON and SSE preserve responses and feed the normal local sync once", async t => {
  const f = await fixture(t);
  const native = { model: "native-fixture", response: "fixture completion", done: true, prompt_eval_count: 12, eval_count: 6 };
  const sse = [
    'data: {"model":"openai-fixture","choices":[{"delta":{"content":"fixture completion"}}]}',
    'data: {"model":"openai-fixture","choices":[],"usage":{"prompt_tokens":4,"completion_tokens":3}}',
    "data: [DONE]", "",
  ].join("\n\n");
  const requests = [];
  const upstream = await listen(t, http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    requests.push(body);
    if (req.url === "/v1/chat/completions") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(sse.slice(0, 30));
      res.end(sse.slice(30));
    } else {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(body.model === "cloud" ? { ...native, remote_model: "remote" } : native));
    }
  }));
  const ledgerPath = resolveOllamaLedgerPath(f.tracker);
  const proxy = await listen(t, createOllamaProxyServer({ upstream, ledgerPath }));
  const send = (endpoint, body) => fetch(proxy + endpoint, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  assert.deepEqual(await (await send("/api/generate", { model: "native-fixture", prompt: "fixture secret", stream: false })).json(), native);
  assert.equal(await (await send("/v1/chat/completions", { model: "openai-fixture", stream: true })).text(), sse);
  assert.equal(await (await send("/api/generate", { model: "cloud", stream: false })).json().then(row => row.remote_model), "remote");
  assert.deepEqual(requests[1].stream_options, { include_usage: true });
  const raw = await fs.readFile(ledgerPath, "utf8");
  assert.doesNotMatch(raw, /fixture secret|fixture completion|remote/);
  assert.deepEqual(rows(raw).map(row => [row.model, row.input_tokens, row.output_tokens]), [["native-fixture", 12, 6], ["openai-fixture", 4, 3]]);
  await verifySync(f, "ollama", 25);
});

test("the opt-in MLX hook records generator usage in the selected Python directory and can be removed", async t => {
  const python = ["python3", "python"].find(program => spawnSync(program, ["--version"], { timeout: 3000 }).status === 0);
  if (!python) return t.skip("Python is unavailable");
  const f = await fixture(t);
  const site = path.join(f.home, "site-packages"), mlx = path.join(site, "mlx_lm");
  await fs.mkdir(mlx, { recursive: true });
  await fs.writeFile(path.join(mlx, "__init__.py"), "from .utils import load\nfrom .generate import stream_generate\n");
  await fs.writeFile(path.join(mlx, "utils.py"), "def load(name): return object(), object()\n");
  await fs.writeFile(path.join(mlx, "generate.py"), "from types import SimpleNamespace\ndef stream_generate(*args):\n    yield SimpleNamespace(prompt_tokens=7, generation_tokens=1, text='private reply')\n    yield SimpleNamespace(prompt_tokens=7, generation_tokens=2, text='private reply')\n");
  const pythonCode = "import site, sys\nsite.addsitedir(sys.argv[1])\nfrom mlx_lm import load, stream_generate\nmodel, tokenizer = load('/private/owner/model-folder')\nlist(stream_generate(model, tokenizer, 'private prompt'))\n";
  const generate = () => run(python, ["-IS", "-c", pythonCode, site], { timeout: 10000, env: { ...process.env, TOKENTRACKER_MLX_LEDGER: "" } });
  await changeMlxHook(f.tracker, site, true);
  assert.deepEqual(readRecordedMlxHooks(f.tracker), [await fs.realpath(site)]);
  await generate();
  const ledger = resolveMlxLedgerPath(f.tracker);
  const recorded = await fs.readFile(ledger, "utf8");
  assert.doesNotMatch(recorded, /private|owner/);
  assert.deepEqual(rows(recorded).map(row => [row.model, row.input_tokens, row.output_tokens]), [["model-folder", 7, 2]]);
  await verifySync(f, "mlx", 9);
  await changeMlxHook(f.tracker, site, false);
  assert.deepEqual(readRecordedMlxHooks(f.tracker), []);
  await generate();
  assert.equal(await fs.readFile(ledger, "utf8"), recorded);
});
