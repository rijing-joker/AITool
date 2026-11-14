"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const rollout = require("../src/lib/rollout");
const T = Date.parse("2026-11-14T01:00:00Z");
async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-1114-sessions-"));
  t.after(() => fs.rm(home, { recursive: true, force: true })); t.mock.method(os, "homedir", () => home);
  return home;
}
async function write(file, records) { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, records.map(row => JSON.stringify(row)).join("\n") + "\n"); }
const latest = async file => [...new Map((await fs.readFile(file, "utf8")).trim().split("\n").map(JSON.parse).map(row => [`${row.source}:${row.model}:${row.hour_start}`, row])).values()];

test("Kimi Work discovery, alias resolution, fork dedup and incomplete records agree with analytics", async t => {
  const home = await fixture(t), work = require("../src/lib/kimi-work");
  const root = work.homes({ home, env: {}, platform: "linux" })[0];
  const file = path.join(root, "sessions/project/session-a/agents/main/wire.jsonl"), fork = path.join(root, "sessions/project/session-b/agents/main/wire.jsonl");
  const usage = { inputOther: 100, inputCacheRead: 50, inputCacheCreation: 10, output: 20 };
  const record = { type: "usage.record", agentId: "main", model: "daimon-kimi-code", usage, usageScope: "turn", time: T };
  await write(file, [{ type: "config.update", model: "daimon-kimi-code" }, { type: "step.end", uuid: "mirror", usage, time: T }, record]);
  await write(fork, [record]);
  await fs.writeFile(path.join(path.dirname(root), "config.toml"), '[models.daimon-kimi-code]\nprovider="local-relay"\nmodel="k2p6-agent"\n[providers.local-relay]\nbase_url="http://127.0.0.1:9001/v1"\n');
  const files = rollout.resolveKimiCodeWireFiles({}); assert.deepEqual(files, [file, fork]);
  const options = { wireFiles: files, cursors: {}, queuePath: path.join(home, "queue.jsonl"), env: {} };
  assert.equal((await rollout.parseKimiCodeIncremental(options)).eventsAggregated, 1);
  assert.equal((await latest(options.queuePath))[0].total_tokens, 180);
  assert.equal((await latest(options.queuePath))[0].model, "k2p6-agent");
  const { readKimiSessions } = require("../src/lib/kimi-session");
  assert.equal((await readKimiSessions(files)).reduce((sum, row) => sum + row.tokens.total_tokens, 0), 180);
  const next = JSON.stringify({ ...record, time: T + 1000 });
  await fs.appendFile(file, next.slice(0, -2));
  assert.equal((await rollout.parseKimiCodeIncremental(options)).eventsAggregated, 0);
  await fs.appendFile(file, next.slice(-2) + "\n");
  assert.equal((await rollout.parseKimiCodeIncremental(options)).eventsAggregated, 1);
  assert.equal((await rollout.parseKimiCodeIncremental(options)).eventsAggregated, 0);
  assert.equal((await latest(options.queuePath))[0].total_tokens, 360);
  assert.doesNotMatch(await fs.readFile(options.queuePath, "utf8"), /local-relay|base_url|usageScope/);
});

test("Pi discovers only related external subagent files and folds them into their lead by model", async t => {
  const home = await fixture(t), agent = path.join(home, ".pi/agent"), external = path.join(home, "custom-runs");
  const lead = path.join(agent, "sessions/project/lead.jsonl"), child = path.join(external, "run-1/session.jsonl"), unrelated = path.join(external, "run-2/session.jsonl");
  const message = (id, model, input) => ({ type: "message", id, timestamp: new Date(T).toISOString(), message: { role: "assistant", provider: "fixture", model, timestamp: T, usage: { input, output: 2 } } });
  await write(lead, [{ type: "session", id: "lead", cwd: home }, message("lead-turn", "parent-model", 10), { type: "message", id: "subtool", message: { role: "toolResult", toolName: "subagent", details: { mode: "single", results: [{ sessionFile: child, model: "child-model", usage: { input: 100, output: 2 } }] } } }]);
  await write(child, [{ type: "session", id: "scout", parentSession: lead, cwd: home }, message("child-turn", "child-model", 100)]);
  await write(unrelated, [{ type: "session", id: "outside", parentSession: "/unrelated/private.jsonl" }, message("outside-turn", "wrong", 999)]);
  await fs.mkdir(path.join(agent, "extensions/subagent"), { recursive: true });
  await fs.writeFile(path.join(agent, "extensions/subagent/config.json"), JSON.stringify({ defaultSessionDir: external }));
  const files = rollout.resolvePiSessionFiles({ HOME: home });
  assert.ok(files.includes(child)); assert.ok(!files.includes(unrelated));
  const options = { sessionFiles: files, cursors: {}, queuePath: path.join(home, "queue.jsonl") };
  await rollout.parsePiIncremental(options);
  const rows = await latest(options.queuePath);
  assert.equal(rows.find(row => row.model === "parent-model").total_tokens, 12);
  assert.equal(rows.find(row => row.model === "child-model").total_tokens, 102);
  assert.equal((await rollout.parsePiIncremental(options)).eventsAggregated, 0);
  const sessions = await require("../src/lib/session-analytics").scanOmpSessions(files, { pi: true });
  assert.equal(sessions.length, 1); assert.equal(sessions[0].total_tokens, 114);
  assert.equal(sessions[0].session_id, "lead");
});
