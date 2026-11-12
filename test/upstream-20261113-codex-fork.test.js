"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { parseRolloutIncremental } = require("../src/lib/rollout");
const sessions = require("../src/lib/sessions");
const { buildSessionAnalytics } = require("../src/lib/session-analytics");
const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "33333333-3333-4333-8333-333333333333";
const at = seconds => new Date(Date.UTC(2026, 10, 13, 3, 0, seconds)).toISOString();
const usage = (input, output = 0, cached = 0) => ({ input_tokens: input, output_tokens: output, cached_input_tokens: cached, total_tokens: input + output });
const meta = (id, seconds) => ({ type: "session_meta", timestamp: at(seconds), payload: { id, cwd: "/fixture" } });
const context = seconds => ({ type: "turn_context", timestamp: at(seconds), payload: { model: "gpt-5.5" } });
const token = (seconds, total, last) => ({ type: "event_msg", timestamp: at(seconds), payload: { type: "token_count", info: { total_token_usage: total, last_token_usage: last } } });
async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-ordinal-fork-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const directory = path.join(home, ".codex/sessions/2026/11/13");
  await fs.mkdir(directory, { recursive: true });
  const parent = path.join(directory, `rollout-2026-11-13T03-00-00-${PARENT}.jsonl`);
  const child = path.join(directory, `rollout-2026-11-13T03-00-20-${CHILD}.jsonl`);
  const write = (file, rows) => fs.writeFile(file, rows.map(JSON.stringify).join("\n") + "\n");
  const root = { ...meta(CHILD, 20), ordinal: 5, payload: { ...meta(CHILD, 20).payload, forked_from_id: PARENT, forked_from_ordinal_exclusive: 5 } };
  const rows = [root, context(21), token(25, usage(135, 35, 24), usage(15, 5, 4))];
  await write(parent, [meta(PARENT, 0), context(0), token(1, usage(120, 30, 20), usage(120, 30, 20))]);
  await write(child, rows);
  return { home, parent, child, rows, root, write, queuePath: path.join(home, "queue.jsonl"), cursors: { files: {} } };
}
async function totals(file) {
  const rows = (await fs.readFile(file, "utf8")).trim().split("\n").filter(Boolean).map(JSON.parse);
  const last = new Map(rows.map(row => [`${row.source}:${row.model}:${row.hour_start}`, row]));
  return [...last.values()].reduce((sum, row) => sum + row.total_tokens, 0);
}
test("ordinal forks of an idle parent share correct usage across sync, analytics and transcript reads", async t => {
  const x = await fixture(t);
  const options = { rolloutFiles: [x.child, x.parent], cursors: x.cursors, queuePath: x.queuePath };
  await parseRolloutIncremental(options);
  assert.equal(await totals(x.queuePath), 170);
  assert.equal((await parseRolloutIncremental(options)).eventsAggregated, 0);
  const transcript = await sessions.readSession({ app: "codex", sourcePath: x.child, home: x.home });
  assert.equal(transcript.usage.totalTokens, 20);
  assert.equal(transcript.usage.cacheReadTokens, 4);
  const analytics = await buildSessionAnalytics({ home: x.home, env: {}, force: true });
  assert.equal(analytics.find(row => row.session_id === CHILD).total_tokens, 20);
  await fs.unlink(x.parent);
  const onlyChild = { rolloutFiles: [x.child], cursors: { files: {} }, queuePath: path.join(x.home, "child-only.jsonl") };
  await parseRolloutIncremental(onlyChild);
  assert.equal(await totals(onlyChild.queuePath), 20);
  assert.equal((await parseRolloutIncremental(onlyChild)).eventsAggregated, 0);
  assert.equal((await sessions.readSession({ app: "codex", sourcePath: x.child, home: x.home })).usage.totalTokens, 20);
});
test("compressed ordinal forks retain append and re-scan dedup", async t => {
  const x = await fixture(t);
  const zst = x.child + ".zst";
  await fs.writeFile(zst, await require("@mongodb-js/zstd").compress(Buffer.from(x.rows.map(JSON.stringify).join("\n") + "\n"), 3));
  await fs.unlink(x.child);
  const options = { rolloutFiles: [zst], cursors: x.cursors, queuePath: x.queuePath };
  await parseRolloutIncremental(options);
  assert.equal(await totals(x.queuePath), 20);
  assert.equal((await parseRolloutIncremental(options)).eventsAggregated, 0);
  await x.write(x.child, [...x.rows, token(26, usage(140, 40, 25), usage(5, 5, 1))]);
  await parseRolloutIncremental({ ...options, rolloutFiles: [x.child, zst] });
  assert.equal(await totals(x.queuePath), 30);
});
test("unproven ordinal boundaries and inherited events retain the deferred path", async t => {
  for (const variant of ["missing-boundary", "zero-ordinal", "copied-event", "missing-last", "invalid-last", "conflicting-parent", "partial-tail"]) {
    await t.test(variant, async t => {
      const x = await fixture(t), rows = structuredClone(x.rows);
      if (variant === "missing-boundary") delete rows[0].payload.forked_from_ordinal_exclusive;
      if (variant === "zero-ordinal") rows[0].ordinal = 0;
      if (variant === "copied-event") rows[2].timestamp = at(1);
      if (variant === "missing-last") delete rows[2].payload.info.last_token_usage;
      if (variant === "invalid-last") rows[2].payload.info.last_token_usage.input_tokens = -1;
      if (variant === "conflicting-parent") rows[0].payload.parent_thread_id = "22222222-2222-4222-8222-222222222222";
      await x.write(x.child, rows);
      if (variant === "partial-tail") await fs.appendFile(x.child, '{"type":"event_msg"');
      await parseRolloutIncremental({ rolloutFiles: [x.parent, x.child], cursors: x.cursors, queuePath: x.queuePath });
      assert.equal(await totals(x.queuePath), 150);
      assert.equal(Object.hasOwn(x.cursors.files, x.child), false);
    });
  }
});
