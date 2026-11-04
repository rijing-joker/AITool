const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { parseKimiTiers } = require("../src/lib/kimi-usage");
const { normalizeQoderRpcUsage } = require("../src/lib/qoder-limits");
const { normalizeRecord } = require("../src/lib/proxy/usage-record");

test("Qoder percentages use their own bucket on either API percentage scale", () => {
  for (const totalUsagePercentage of [0.25, 25, 100]) {
    const result = normalizeQoderRpcUsage({ userQuota: { used: 25, total: 100, remaining: 75 }, totalUsagePercentage });
    assert.equal(result.primary_window.used_percent, 25);
  }
});
test("Kimi monthly code is a fallback and numeric/camelCase resets survive", () => {
  const code = { usedRatio: 0.4, resetTime: 1793491200 };
  assert.equal(parseKimiTiers({ usages: { limitMonthCode: code } })[0].usedPercent, 40);
  assert.equal(parseKimiTiers({ usages: { limitMonthCode: code } })[0].resetsAt, "2026-11-01T00:00:00.000Z");
  const result = parseKimiTiers({ usages: { limit_month_code: code, limit_month_total: { used_ratio: 0.3, reset_time: 1793491200000 } } });
  assert.equal(result.length, 1); assert.equal(result[0].usedPercent, 30);
  assert.equal(parseKimiTiers({ usages: { limit_month_total: { used_ratio: 0 } } })[0].usedPercent, 0);
});
test("core usage details preserve zero, clamp TTL subsets, redact unknown detail fields and round-trip", () => {
  const record = normalizeRecord({ api_key: "private-client", source: "private-provider", tokens: { input_tokens: 10, output_tokens: 20, cache_creation_tokens: 100, cache_creation_1h_tokens: 200 },
    tool_usage_details: { web_search_calls: 0, api_key: "secret", mcp_calls: -1 }, cache_details: { ephemeral_1h_input_tokens: 200 }, cost_details: { cost: 0, is_byok: false, prompt: "body" } });
  assert.equal(record.tokens.cacheCreation1hTokens, 100);
  assert.deepEqual(record.usageDetails.tools, { web_search_calls: 0 });
  assert.deepEqual(record.usageDetails.cost, { cost: 0, is_byok: false });
  assert.equal(JSON.stringify(record).includes("secret"), false);
  assert.deepEqual(normalizeRecord(record), record);
});
test("Codex legacy totals and timestamp dedup agree across queue and session summaries", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-1031-ledger-"));
  try {
    const id = "22222222-2222-4222-8222-222222222222", file = path.join(root, `rollout-2026-07-02T00-00-00-${id}.jsonl`);
    const timestamp = "2026-07-02T00:00:00.001Z", usage = n => ({ input_tokens: n, output_tokens: 0, cached_input_tokens: 0, reasoning_output_tokens: 0, total_tokens: n });
    const rows = [{ timestamp, type: "session_meta", payload: { id } },
      { timestamp, type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { ...usage(0), total_tokens: 42 }, total_token_usage: usage(10000) } } },
      { timestamp, type: "turn_context", payload: { model: "model-a" } },
      { timestamp, type: "event_msg", payload: { type: "token_count", info: { last_token_usage: usage(60), total_token_usage: usage(10060) } } }];
    await fs.writeFile(file, rows.map(row => JSON.stringify(row) + "\n").join(""));
    const cursors = { hourly: { version: 3, buckets: {}, groupQueued: {} } };
    await require("../src/lib/rollout").parseRolloutIncremental({ rolloutFiles: [file], cursors, queuePath: path.join(root, "queue.jsonl") });
    const row = await require("../src/lib/session-analytics").scanCodexSession(file);
    assert.equal(row.total_tokens, 42);
    assert.equal(row.total_tokens, Object.values(cursors.hourly.buckets).reduce((sum, bucket) => sum + bucket.totals.total_tokens, 0));
    assert.deepEqual(row.model_usage.filter(row => row.total_tokens > 0).map(row => [row.model, row.total_tokens]), [["unknown", 42]]);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
