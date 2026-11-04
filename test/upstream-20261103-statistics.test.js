"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { loadDashboardModule } = require("./helpers/load-dashboard-module");
const { piUsageRecords } = require("../src/lib/pi-subagent-usage");

const child = { role: "assistant", provider: "anthropic", model: "fixture-child", timestamp: Date.parse("2026-11-03T01:00:00Z"), usage: { input: 10, output: 2, cacheRead: 30, cacheWrite: 4 } };
const result = mode => ({ id: "fixture-tool", type: "message", timestamp: "2026-11-03T01:00:01Z", message: { role: "toolResult", toolName: "subagent", details: { mode, results: [{ messages: [child], usage: { input: 999 } }] } } });

test("Pi official modes prefer child usage and skip linked projections", () => {
  for (const mode of ["single", "parallel", "chain"]) {
    const record = result(mode);
    assert.equal(piUsageRecords(record)[0].message.usage.input, 10);
    record.message.details.results[0].sessionFile = "/fixture/child.jsonl";
    assert.deepEqual(piUsageRecords(record), []);
  }
  assert.deepEqual(piUsageRecords(result("unknown")), []);
  const record = result("single");
  delete record.message.details.results[0].messages;
  assert.equal(piUsageRecords(record)[0].message.usage.input, 999);
});

test("Pi upgrades consumed files once and publishes matching project totals", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-1103-pi-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = path.join(root, "project"), file = path.join(root, "session.jsonl");
  await fs.mkdir(path.join(project, ".git"), { recursive: true });
  await fs.writeFile(path.join(project, ".git/config"), '[remote "origin"]\n url = https://github.com/example/fixture.git\n');
  const main = { ...result("single"), id: "fixture-main", message: { ...child, usage: { input: 7 } } };
  await fs.writeFile(file, [JSON.stringify({ type: "session", id: "fixture", cwd: project }), JSON.stringify(main)].join("\r\n") + "\r\n");
  const options = { sessionFiles: [file], cursors: {}, queuePath: path.join(root, "queue.jsonl"), projectQueuePath: path.join(root, "project.jsonl"), publicRepoResolver: async ({ projectRef }) => ({ status: "public_verified", projectKey: "example/fixture", projectRef }) };
  const parse = require("../src/lib/rollout").parsePiIncremental;
  await parse(options);
  await fs.appendFile(file, JSON.stringify(result("single")) + "\r\n");
  // Simulate the prior version consuming this exact child-containing file.
  const stat = await fs.stat(file);
  options.cursors.pi.fileOffsets[file] = { size: stat.size, ino: stat.ino };
  options.cursors.pi.projectFileOffsets[file] = { size: stat.size, ino: stat.ino };
  assert.equal((await parse(options)).eventsAggregated, 1);
  for (const queue of [options.queuePath, options.projectQueuePath]) {
    const rows = (await fs.readFile(queue, "utf8")).trim().split("\n").map(JSON.parse);
    assert.equal(rows.at(-1).total_tokens, 53);
    assert.equal(rows.at(-1).conversation_count, 2);
  }
  const { scanOmpSessions } = require("../src/lib/session-analytics");
  const estimates = await scanOmpSessions([file], { pi: true });
  assert.equal(estimates[0].source, "pi"); assert.equal(estimates[0].total_tokens, 53);
  assert.equal(estimates[0].usage_events, 2);
  assert.deepEqual(await scanOmpSessions([file], { pi: true }), estimates);
  const snapshot = JSON.stringify(options.cursors.hourly.buckets);
  assert.equal((await parse(options)).eventsAggregated, 0);
  assert.equal(JSON.stringify(options.cursors.hourly.buckets), snapshot);
});

test("zero-token requests survive provider/model aggregation without invented cost", async () => {
  const { buildFleetData, buildAllModels } = await loadDashboardModule("dashboard/src/lib/model-breakdown.ts");
  const fleet = buildFleetData({ sources: [{ source: "pi", totals: { conversation_count: 3, total_tokens: 0 }, models: [{ model_id: "fixture", totals: { conversation_count: 3, total_tokens: 0 }, pricing: { status: "unpriced" } }] }] });
  assert.equal(fleet.length, 1);
  assert.equal(fleet[0].requests, 3);
  assert.equal(fleet[0].models[0].usage, 0);
  assert.equal(buildAllModels(fleet)[0].requests, 3);
  assert.equal(buildAllModels(fleet)[0].unpriced, true);
});

test("speed tiers partition tokens and cost and do not invent old request counts", () => {
  const { speedBreakdown } = require("../src/lib/model-speed-breakdown");
  const row = { source: "codex", model: "gpt-6-astra", total_tokens: 100, input_tokens: 100, conversation_count: 3, priority_input_tokens: 20, priority_total_tokens: 20, priority_conversation_count: 1, ultrafast_input_tokens: 30, ultrafast_total_tokens: 30, ultrafast_conversation_count: 1 };
  const tiers = speedBreakdown(row);
  assert.deepEqual(tiers.map(tier => tier.tokens), [50, 20, 30]);
  assert.deepEqual(tiers.map(tier => tier.requests), [1, 1, 1]);
  assert.ok(Math.abs(tiers.reduce((sum, tier) => sum + tier.cost, 0) - require("../src/lib/pricing").computeRowCost(row)) < 1e-10);
  delete row.priority_conversation_count;
  assert.equal(speedBreakdown(row)[1].requests, null);
});
