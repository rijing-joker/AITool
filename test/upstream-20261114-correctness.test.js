"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const rollout = require("../src/lib/rollout");

test("Qoder recognizes inclusive cache counts without changing older or malformed contracts", () => {
  const usage = { input_tokens: 10000, cache_read_input_tokens: 8000, cache_creation_input_tokens: 500, output_tokens: 1000 };
  const inclusive = rollout.normalizeQoderNewTokens({ ...usage, context_usage_ratio: 0.1 });
  assert.equal(inclusive.input_tokens, 1500); assert.equal(inclusive.total_tokens, 11000);
  for (const ratio of [undefined, "0.1", NaN, Infinity]) {
    assert.equal(rollout.normalizeQoderNewTokens({ ...usage, context_usage_ratio: ratio }).total_tokens, 19500);
  }
  assert.equal(rollout.normalizeQoderNewTokens({ ...usage, input_tokens: 100, context_usage_ratio: 0 }).input_tokens, 100);
});

for (const [sourceKey, cursorKey] of [["qoder", "qoderNew"], ["qoder-cn", "qoderCnNew"]]) {
  test(`${sourceKey} corrects old contributions and the next two syncs append nothing`, async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-qoder-cache-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    require("node:child_process").execFileSync("git", ["init", "-q", dir]);
    require("node:child_process").execFileSync("git", ["-C", dir, "remote", "add", "origin", "https://github.com/fixture/project.git"]);
    const queuePath = path.join(dir, "queue.jsonl"), projectQueuePath = path.join(dir, "projects.jsonl"), file = path.join(dir, "session.jsonl");
    const record = { type: "assistant", timestamp: "2026-11-14T01:00:00Z", uuid: "message", sessionId: "session", cwd: dir,
      message: { role: "assistant", model: "fixture-model", usage: { input_tokens: 10000, cache_read_input_tokens: 8000, cache_creation_input_tokens: 500, output_tokens: 1000 } } };
    const cursors = {}, options = { sessionFiles: [file], cursors, queuePath, projectQueuePath, sourceKey, cursorKey,
      publicRepoResolver: async ({ projectRef }) => ({ status: "public_verified", projectKey: "fixture/project", projectRef }) };
    await fs.writeFile(file, JSON.stringify(record) + "\n");
    await rollout.parseQoderNewIncremental(options);
    const before = await fs.readFile(queuePath, "utf8");
    assert.equal(JSON.parse(before.trim().split("\n").at(-1)).total_tokens, 19500);
    record.message.usage.context_usage_ratio = 0.1;
    await fs.writeFile(file, JSON.stringify(record) + "\n");
    await rollout.parseQoderNewIncremental(options);
    const corrected = await fs.readFile(queuePath, "utf8"), projects = await fs.readFile(projectQueuePath, "utf8");
    assert.ok(corrected.startsWith(before));
    const row = JSON.parse(corrected.trim().split("\n").at(-1));
    assert.equal(row.total_tokens, 11000); assert.equal(row.input_tokens, 1500); assert.equal(row.conversation_count, 1);
    assert.equal(JSON.parse(projects.trim().split("\n").at(-1)).total_tokens, 11000);
    for (let i = 0; i < 2; i++) {
      const result = await rollout.parseQoderNewIncremental(options);
      assert.equal(result.eventsAggregated, 0); assert.equal(result.bucketsQueued, 0);
      assert.equal(await fs.readFile(queuePath, "utf8"), corrected);
      assert.equal(await fs.readFile(projectQueuePath, "utf8"), projects);
    }
  });
}

test("ZCode rejects invalid context and reasoning without rewriting a native file", () => {
  const native = require("../src/lib/provider-switch/zcode-native");
  const base = { schemaVersion: 1, config: { modelConfigRules: { manualProviderModelRules: [{ providerId: "fixture", modelId: "fixture", config: { properties: { contextWindow: 200000 }, optionSpecs: { maxOutputTokens: { max: 1000 }, reasoningLevel: { values: ["low", "high"] } } } }] } } };
  for (const context of [0, -1, 1.5, "200000"]) {
    const next = structuredClone(base); next.config.modelConfigRules.manualProviderModelRules[0].config.properties.contextWindow = context;
    assert.throws(() => native.validate("catalog", JSON.stringify(next), JSON.stringify(base)), { code: "NATIVE_CONTEXT_WINDOW" });
  }
  for (const levels of [[], [""], ["high", "high"], [" high"], ["hi\n"]]) {
    const next = structuredClone(base); next.config.modelConfigRules.manualProviderModelRules[0].config.optionSpecs.reasoningLevel.values = levels;
    assert.throws(() => native.validate("catalog", JSON.stringify(next), JSON.stringify(base)), { code: "NATIVE_REASONING_LEVELS" });
  }
  assert.doesNotThrow(() => native.validate("catalog", JSON.stringify(base), JSON.stringify(base)));
});
