"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { duration, summarize } = require("../src/lib/proxy/generation-speed");
const row = (output, latency, ttft, extra = {}) => ({ tokens: { outputTokens: output }, latencyMs: latency, ttftMs: ttft, ...extra });
test("speed uses weighted generation windows, includes short replies and excludes invalid samples", () => {
  const rows = [row(100, 10000, 8000), row(50, 5000, 4000), row(5, 1000, 950), row(1000, 1000, 200, { failed: true }), row(1000, 1000, 200, { canceled: true }), row(0, 1000, 200), row(10, 1000, null)];
  assert.deepEqual(summarize(rows), { speed_mode: "ttft", speed_tps: 50, speed_samples: 2 });
  const total = summarize(rows, "total"); assert.equal(total.speed_samples, 4); assert.equal(total.speed_tps, 165000 / 17000);
  assert.equal(duration(row(10, 1000, 900)), 100); assert.equal(duration(row(10, 1000, 901)), null); assert.equal(duration(row(10, 1000, 0)), null);
});
