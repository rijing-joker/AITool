"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { handleProxyApiRequest } = require("../src/lib/proxy/api");
const { probe } = require("../src/lib/proxy/provider-health");
async function server(t, handler) {
  const instance = http.createServer(handler);
  await new Promise(resolve => instance.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { instance.closeAllConnections(); instance.close(resolve); }));
  return `http://127.0.0.1:${instance.address().port}`;
}
async function replay(t, protocol, frames, type = "text/event-stream", split = false) {
  const upstream = await server(t, async (_req, res) => {
    res.writeHead(200, { "content-type": type });
    const bytes = Buffer.from(frames);
    if (split) for (const byte of bytes) { res.write(Buffer.from([byte])); await new Promise(resolve => setTimeout(resolve, 1)); }
    else res.write(bytes);
    res.end();
  });
  const api = await server(t, (req, res) => handleProxyApiRequest(req, res, new URL(req.url, "http://localhost"), { isAuthorizedLocalMutation: () => true }));
  const response = await fetch(api + "/api/proxy/provider-health-probe", { method: "POST", body: JSON.stringify({ request: { url: upstream, protocol, data: "{}" } }) });
  return response.json();
}
const sse = value => `data: ${JSON.stringify(value)}\n\n`;
for (const event of ["content.delta", "step.delta"]) test(`${event}: CRLF, multiline data, chunked Unicode via the public API`, async t => {
  const result = await replay(t, "interactions", `event: ${event}\r\ndata: {"delta":\r\ndata: {"type":"text","text":"你好"}}\r\n\r\n`, "text/event-stream", true);
  assert.equal(result.ok, true);
  assert.equal(result.result.budgetExhausted, false);
  assert.ok(result.result.firstTokenLatencyMs > 0);
});
for (const event of ["interaction.completed", "interaction.complete"]) for (const status of [undefined, "completed", "succeeded"]) test(`${event} ${status}: nested terminal text`, async t => {
  const result = await replay(t, "interactions", sse({ event_type: event, interaction: { ...(status ? { status } : {}), steps: [{ content: [{ type: "text", text: "OK" }] }] } }));
  assert.equal(result.ok, true);
  assert.ok(result.result.firstTokenLatencyMs > 0);
});
for (const content of [[], [{ type: "thinking", text: "reason" }], [{ type: "function_call", text: "tool", name: "tool", arguments: "{}" }]]) test(`empty or non-text completion is not healthy: ${JSON.stringify(content)}`, async t => {
  const result = await replay(t, "interactions", sse({ type: "interaction.completed", interaction: { status: "completed", outputs: content } }));
  assert.equal(result.ok, false);
  assert.match(result.error, /first text token/);
});
for (const protocol of ["gemini", "openai-chat", "openai-responses"]) test(`${protocol}: thinking-only budget is distinct, with no invented TTFT`, async t => {
  const frames = protocol === "gemini"
    ? [{ candidates: [{ content: { parts: [{ thought: true, text: "reason" }] } }] }, { candidates: [{ finishReason: "MAX_TOKENS" }] }, { usageMetadata: { thoughtsTokenCount: 16, totalTokenCount: 20 } }]
    : protocol === "openai-chat"
      ? [{ choices: [{ delta: { reasoning_content: "reason" }, finish_reason: "length" }] }, { usage: { completion_tokens: 16, completion_tokens_details: { reasoning_tokens: 16 } } }]
      : [{ type: "response.reasoning_text.delta", delta: "reason" }, { type: "response.incomplete", response: { incomplete_details: { reason: "max_output_tokens" }, usage: { output_tokens: 16, output_tokens_details: { reasoning_tokens: 16 } } } }];
  const result = await replay(t, protocol, frames.map(sse).join(""));
  assert.equal(result.ok, true);
  assert.equal(result.result.budgetExhausted, true);
  assert.equal(result.result.firstTokenLatencyMs, undefined);
  assert.ok(result.result.responseLatencyMs > 0);
});
test("HTTP 200 stream errors take precedence over text and budget, without echoing upstream secrets", async t => {
  for (const prior of [{ choices: [{ delta: { content: "OK" } }] }, { choices: [{ finish_reason: "length" }], usage: { completion_tokens: 16, completion_tokens_details: { reasoning_tokens: 16 } } }]) {
    const result = await replay(t, "openai-chat", sse(prior) + sse({ error: { message: "fixture-private-secret" } }));
    assert.equal(result.ok, false);
    assert.match(result.error, /health check error/);
    assert.ok(!result.error.includes("fixture-private-secret"));
  }
});
for (const type of ["application/x-ndjson", "application/json-seq"]) test(`${type}: complete records and fragmented text`, async t => {
  const record = JSON.stringify({ choices: [{ delta: { content: "OK" } }] });
  const result = await replay(t, "openai-chat", (type.endsWith("seq") ? "\x1e" : "") + record + "\n", type, true);
  assert.equal(result.ok, true);
});
test("unterminated SSE and malformed UTF-8 cannot report a token", async t => {
  assert.equal((await replay(t, "openai-chat", 'data: {"choices":[{"delta":{"content":"OK"}}]}')).ok, false);
  const upstream = await server(t, (_req, res) => { res.writeHead(200, { "content-type": "text/event-stream" }); res.end(Buffer.from([0xff])); });
  await assert.rejects(probe({ url: upstream, protocol: "claude", data: "{}" }), /UTF-8/);
});
test("size limit, timeout and unsupported response retain clear failures", async t => {
  const large = await server(t, (_req, res) => { res.writeHead(200, { "content-type": "text/event-stream" }); res.end(":" + "x".repeat(256 * 1024)); });
  await assert.rejects(probe({ url: large, protocol: "claude", data: "{}" }), /within the limit/);
  const hanging = await server(t, (_req, res) => { res.writeHead(200, { "content-type": "text/event-stream" }); res.flushHeaders(); });
  await assert.rejects(probe({ url: hanging, protocol: "claude", data: "{}", timeoutMs: 1000 }), /timed out/);
  const plain = await server(t, (_req, res) => res.end("{}"));
  await assert.rejects(probe({ url: plain, protocol: "claude", data: "{}" }), /streaming response/);
});
test("queued cancellation never reaches the upstream and releases four slots", async t => {
  let calls = 0;
  const upstream = await server(t, (_req, res) => { calls++; res.writeHead(200, { "content-type": "text/event-stream" }); res.flushHeaders(); });
  const controllers = Array.from({ length: 5 }, () => new AbortController());
  const pending = controllers.map(controller => probe({ url: upstream, protocol: "claude", data: "{}" }, { signal: controller.signal }).catch(error => error));
  while (calls < 4) await new Promise(resolve => setTimeout(resolve, 5));
  controllers[4].abort(new Error("queued canceled"));
  assert.match((await pending[4]).message, /queued canceled/);
  assert.equal(calls, 4);
  controllers.slice(0, 4).forEach(controller => controller.abort(new Error("canceled")));
  await Promise.all(pending);
  const healthy = await server(t, (_req, res) => { res.writeHead(200, { "content-type": "text/event-stream" }); res.end(sse({ choices: [{ delta: { content: "OK" } }] })); });
  assert.ok((await probe({ url: healthy, protocol: "openai-chat", data: "{}" })).firstTokenLatencyMs);
});
test("closing the API client cancels the actual upstream stream", async t => {
  let started, closed;
  const ready = new Promise(resolve => { started = resolve; }), disconnected = new Promise(resolve => { closed = resolve; });
  const upstream = await server(t, (_req, res) => { res.writeHead(200, { "content-type": "text/event-stream" }); res.flushHeaders(); res.once("close", closed); started(); });
  const api = await server(t, (req, res) => handleProxyApiRequest(req, res, new URL(req.url, "http://localhost"), { isAuthorizedLocalMutation: () => true }));
  const controller = new AbortController();
  const request = fetch(api + "/api/proxy/provider-health-probe", { method: "POST", body: JSON.stringify({ url: upstream, protocol: "claude", data: "{}" }), signal: controller.signal }).catch(() => {});
  await ready; controller.abort();
  await Promise.race([disconnected, new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error("upstream remained open")), 1000); timer.unref(); })]);
  await request;
});
test("SSE bare CR line endings and multiline JSON-seq remain readable", async t => {
  assert.equal((await replay(t, "claude", sse({ delta: { type: "text_delta", text: "OK" } }).replaceAll("\n", "\r"), "text/event-stream", true)).ok, true);
  assert.equal((await replay(t, "claude", '\x1e' + JSON.stringify({ delta: { text: "OK" } }, null, 2) + '\n', "application/json-seq", true)).ok, true);
});
