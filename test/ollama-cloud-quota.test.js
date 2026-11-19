"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const quota = require("../src/lib/ollama-cloud-quota");

test("Ollama current allowance and purchased credit remain separate, with native period", () => {
  const result = quota.parse({ included: { balance_usd: "72.5", allowance_usd: 100, period: { from: "2026-09-15T09:30:00Z", until: "2026-10-15T09:30:00Z" } }, purchased: { balance_usd: 25 } });
  assert.ok(Math.abs(result.tiers[0].usedPercent - 27.5) < 1e-9);
  assert.equal(result.tiers[0].windowSeconds, 30 * 86400);
  assert.equal(result.purchased.remaining, 25);
  assert.equal(result.tiers[0].remaining, 72.5);
  const zero = quota.parse({ included: { balance_usd: 0, allowance_usd: 100 } });
  assert.equal(zero.tiers[0].usedPercent, 100);
  assert.equal(zero.purchased, undefined);
  assert.equal(zero.tiers[0].resetsAt, null);
});
test("Ollama legacy session has no invented five-hour duration and missing values are unknown", () => {
  const result = quota.parse({ included: { session: { remaining_percent: 0, resets_at: "2026-10-01T07:00:00Z" }, weekly: { remaining_percent: 40 } } });
  assert.equal(result.tiers[0].id, "session");
  assert.equal(result.tiers[0].windowSeconds, undefined);
  assert.equal(result.tiers[0].usedPercent, 100);
  assert.equal(result.tiers[1].usedPercent, 60);
  for (const body of [{}, { included: {} }, { included: { allowance_usd: 10, balance_usd: null } }, { included: { weekly: { remaining_percent: true } } }]) assert.throws(() => quota.parse(body), { code: "OLLAMA_QUOTA_UNKNOWN" });
  assert.equal(quota.parse({ included: { allowance_usd: 0 }, purchased: { balance_usd: 0 } }).status, "pay_as_you_go");
  assert.equal(quota.parse({ purchased: { balance_usd: 25 } }).status, "pay_as_you_go");
});
test("only the exact official HTTPS cloud origin sends the selected key", async () => {
  let calls = 0;
  const fetchImpl = async (url, options) => {
    calls++; assert.equal(url, quota.ENDPOINT); assert.equal(options.headers.authorization, "Bearer fixture-key"); assert.equal(options.redirect, "error");
    return Response.json({ included: { allowance_usd: 10, balance_usd: 5 } });
  };
  for (const baseUrl of ["http://ollama.com", "http://localhost:11434", "https://ollama.com.evil.test", "https://relay.test/ollama.com", "https://foo.ollama.com", "https://ollama.com:8443", "https://user@ollama.com"]) await assert.rejects(quota.query({ baseUrl, apiKey: "fixture-key", fetchImpl }), { code: "OLLAMA_QUOTA_ORIGIN" });
  assert.equal(calls, 0);
  await quota.query({ baseUrl: "https://OLLAMA.com/v1", apiKey: "fixture-key", fetchImpl }); assert.equal(calls, 1);
});
test("expired, suspended, throttled and server responses expose status without response bodies", async () => {
  for (const [status, code] of [[401, "AUTH_EXPIRED"], [403, "AUTH_SUSPENDED"], [429, "OLLAMA_QUOTA_RATE_LIMIT"], [503, "OLLAMA_QUOTA_HTTP"]]) await assert.rejects(quota.query({ apiKey: "fixture-key", fetchImpl: async () => new Response("private fixture body", { status }) }), error => error.code === code && !error.message.includes("private"));
});
test("large and malformed responses fail closed and external cancellation reaches the transport", async () => {
  await assert.rejects(quota.query({ apiKey: "fixture-key", fetchImpl: async () => new Response("x".repeat(512 * 1024 + 1)) }), { code: "OLLAMA_QUOTA_LIMIT" });
  await assert.rejects(quota.query({ apiKey: "fixture-key", fetchImpl: async () => new Response("not JSON") }), { code: "OLLAMA_QUOTA_UNKNOWN" });
  const controller = new AbortController();
  const pending = quota.query({ apiKey: "fixture-key", signal: controller.signal, fetchImpl: async (url, options) => new Promise((resolve, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true })) });
  controller.abort(); await assert.rejects(pending, { name: "AbortError" });
});
