"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { parseRolloutIncremental } = require("../src/lib/rollout");

const HOUR = "2026-02-27T18:00:00.000Z";
const HOUR2 = "2026-07-09T22:30:00.000Z";
const totals = (n) => ({
  input_tokens: n,
  output_tokens: 0,
  cached_input_tokens: 0,
  cache_creation_input_tokens: 0,
  reasoning_output_tokens: 0,
  total_tokens: n,
  billable_total_tokens: n,
  conversation_count: 1,
});
const lines = (records) => records.map((row) => `${JSON.stringify(row)}\n`).join("");
async function latestByModelHour(queuePath) {
  const rows = new Map();
  const raw = (await fs.readFile(queuePath, "utf8")).trim();
  if (!raw) return rows;
  for (const row of raw.split("\n").map(JSON.parse)) {
    rows.set(`${row.model}|${row.hour_start}`, row);
  }
  return rows;
}

// #1052: a pre-#1031 repair flattened per-model hourly keys into
// `codex|unknown|<hour>` while leaving groupQueued + named queue rows intact.
// Upgrading must not re-emit that flattened unknown beside the named rows.
test("#1052 flattened unknown+groupQueued does not re-emit unknown beside named queue rows", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tt-1052-flat-"));
  try {
    const queuePath = path.join(dir, "queue.jsonl");
    await fs.writeFile(queuePath, lines([
      { source: "codex", model: "gpt-5.3-codex", hour_start: HOUR, ...totals(462841) },
      { source: "codex", model: "gpt-5.6-sol", hour_start: HOUR2, ...totals(51133406) },
    ]));
    let cursors = {
      hourly: {
        version: 3,
        buckets: {
          [`codex|unknown|${HOUR}`]: { totals: totals(462841), queuedKey: "old" },
          [`codex|unknown|${HOUR2}`]: {
            totals: totals(96003),
            queuedKey: "old2",
            alignedModel: "gpt-5.6-sol",
          },
        },
        groupQueued: {
          [`codex|${HOUR}`]: "group-key-1",
          [`codex|${HOUR2}`]: "group-key-2",
        },
      },
    };
    const before = await fs.readFile(queuePath, "utf8");
    const result = await parseRolloutIncremental({ rolloutFiles: [], cursors, queuePath });
    assert.equal(result.bucketsQueued, 0);
    assert.equal(await fs.readFile(queuePath, "utf8"), before);
    const rows = await latestByModelHour(queuePath);
    assert.equal(rows.has(`unknown|${HOUR}`), false);
    assert.equal(rows.has(`unknown|${HOUR2}`), false);
    assert.equal(rows.get(`gpt-5.3-codex|${HOUR}`).total_tokens, 462841);
    assert.equal(rows.get(`gpt-5.6-sol|${HOUR2}`).total_tokens, 51133406);
    assert.deepEqual(cursors.hourly.groupQueued, {});
    assert.deepEqual(cursors.hourly.modelAttributionPolicy, { codex: "observed" });

    cursors = JSON.parse(JSON.stringify(cursors));
    const stable = await fs.readFile(queuePath, "utf8");
    const second = await parseRolloutIncremental({ rolloutFiles: [], cursors, queuePath });
    assert.equal(second.bucketsQueued, 0);
    assert.equal(await fs.readFile(queuePath, "utf8"), stable);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

// Named models still present in hourly buckets keep the #927 split path.
test("#1052 legacy groups with named buckets still split and zero stale unknown", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tt-1052-named-"));
  try {
    const queuePath = path.join(dir, "queue.jsonl");
    await fs.writeFile(queuePath, lines([
      { source: "codex", model: "unknown", hour_start: HOUR, ...totals(300) },
    ]));
    const cursors = {
      hourly: {
        version: 3,
        buckets: {
          [`codex|gpt-6-astra|${HOUR}`]: { totals: totals(100), queuedKey: "old-a" },
          [`codex|gpt-6.1-sol|${HOUR}`]: { totals: totals(200), queuedKey: "old-b" },
        },
        groupQueued: { [`codex|${HOUR}`]: "old-group-key" },
      },
    };
    await parseRolloutIncremental({ rolloutFiles: [], cursors, queuePath });
    const rows = await latestByModelHour(queuePath);
    assert.equal(rows.get(`gpt-6-astra|${HOUR}`).total_tokens, 100);
    assert.equal(rows.get(`gpt-6.1-sol|${HOUR}`).total_tokens, 200);
    assert.equal(rows.get(`unknown|${HOUR}`).total_tokens, 0);
    assert.deepEqual(cursors.hourly.groupQueued, {});
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

for (const aligned of [false, true]) for (const model of ["gpt-5.3-codex", "gpt-6.1-sol", "unknown"]) {
  test(`flattened Codex repair preserves later ${model} increments (aligned=${aligned})`, async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tt-flat-codex-increment-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const queuePath = path.join(dir, "queue.jsonl"), file = path.join(dir, "rollout-2026-02-27T18-00-00-019f16bd-1007-7000-8000-aaaaaaaaaaaa.jsonl");
    const baseline = { ...totals(200), cached_input_tokens: 20, cache_creation_input_tokens: 10,
      input_tokens: 160, output_tokens: 10, cache_creation_1h_input_tokens: 5,
      priority_input_tokens: 40, priority_total_tokens: 50,
      ultrafast_input_tokens: 10, ultrafast_total_tokens: 20 };
    const foreign = { source: "cliproxy", model: "gpt-5.3-codex", hour_start: HOUR, ...totals(999) };
    await fs.writeFile(queuePath, lines([
      { source: "codex", model: "gpt-5.3-codex", hour_start: HOUR, ...totals(300) },
      foreign,
      { source: "codex", model: "gpt-5.3-codex", hour_start: HOUR, ...baseline },
    ]));
    let cursors = { hourly: { version: 3,
      buckets: { [`codex|unknown|${HOUR}`]: { totals: totals(200), queuedKey: "old",
        ...(aligned ? { alignedModel: "gpt-5.3-codex" } : {}) } },
      groupQueued: { [`codex|${HOUR}`]: "legacy" },
    } };
    const initial = await fs.readFile(queuePath, "utf8");
    await parseRolloutIncremental({ rolloutFiles: [], cursors, queuePath });
    assert.equal(await fs.readFile(queuePath, "utf8"), initial);
    cursors = JSON.parse(JSON.stringify(cursors));
    await fs.writeFile(file, lines([
      { type: "session_meta", payload: { id: "019f16bd-1007-7000-8000-aaaaaaaaaaaa" } },
      ...(model === "unknown" ? [] : [{ type: "turn_context", payload: { model } }]),
      { type: "event_msg", timestamp: "2026-02-27T18:10:00Z", payload: { type: "token_count",
        info: { last_token_usage: totals(10), total_token_usage: totals(10) } } },
    ]));
    await parseRolloutIncremental({ rolloutFiles: [file], cursors, queuePath });
    const rows = (await fs.readFile(queuePath, "utf8")).trim().split("\n").map(JSON.parse);
    const latest = new Map(rows.filter(row => row.source === "codex").map(row => [row.model, row]));
    assert.equal([...latest.values()].reduce((sum, row) => sum + row.total_tokens, 0), 210);
    assert.equal(latest.get("gpt-5.3-codex").total_tokens, model === "gpt-5.3-codex" ? 210 : 200);
    if (model !== "gpt-5.3-codex") assert.equal(latest.get(model).total_tokens, 10);
    for (const field of ["cached_input_tokens", "cache_creation_1h_input_tokens", "priority_input_tokens", "priority_total_tokens", "ultrafast_input_tokens", "ultrafast_total_tokens"]) {
      assert.equal(latest.get("gpt-5.3-codex")[field], baseline[field], field);
    }
    assert.deepEqual(rows.filter(row => row.source !== "codex"), [foreign]);
    const committed = await fs.readFile(queuePath, "utf8");
    cursors = JSON.parse(JSON.stringify(cursors));
    await parseRolloutIncremental({ rolloutFiles: [file], cursors, queuePath });
    assert.equal(await fs.readFile(queuePath, "utf8"), committed);
  });
}

test("flattened repair restores genuine unknown usage alongside named queue buckets", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tt-flat-codex-unknown-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const queuePath = path.join(dir, "queue.jsonl");
  await fs.writeFile(queuePath, lines([
    { source: "codex", model: "gpt-5.3-codex", hour_start: HOUR, ...totals(190) },
    { source: "codex", model: "unknown", hour_start: HOUR, ...totals(10) },
  ]));
  const cursors = { hourly: { version: 3,
    buckets: { [`codex|unknown|${HOUR}`]: { totals: totals(200), queuedKey: "old", alignedModel: "gpt-5.3-codex" } },
    groupQueued: { [`codex|${HOUR}`]: "legacy" },
  } };
  const before = await fs.readFile(queuePath, "utf8");
  await parseRolloutIncremental({ rolloutFiles: [], cursors, queuePath });
  assert.equal(await fs.readFile(queuePath, "utf8"), before);
  assert.equal(cursors.hourly.buckets[`codex|unknown|${HOUR}`].totals.total_tokens, 10);
  assert.equal(cursors.hourly.buckets[`codex|unknown|${HOUR}`].alignedModel, undefined);
  assert.equal(cursors.hourly.buckets[`codex|gpt-5.3-codex|${HOUR}`].totals.total_tokens, 190);
});

test("unavailable flattened model baselines preserve cursors and can retry after queue recovery", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tt-flat-codex-retry-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const queuePath = path.join(dir, "queue.jsonl");
  const cursors = { hourly: { version: 3,
    buckets: { [`codex|unknown|${HOUR}`]: { totals: totals(200), queuedKey: "old" } },
    groupQueued: { [`codex|${HOUR}`]: "legacy" },
  } };
  const before = structuredClone(cursors);
  await assert.rejects(parseRolloutIncremental({ rolloutFiles: [], cursors, queuePath }), { code: "CODEX_MODEL_BASELINE_UNAVAILABLE" });
  assert.deepEqual(cursors, before);
  const recovered = lines([{ source: "codex", model: "gpt-5.3-codex", hour_start: HOUR, ...totals(200) }]);
  await fs.writeFile(queuePath, recovered);
  await parseRolloutIncremental({ rolloutFiles: [], cursors, queuePath });
  assert.equal(await fs.readFile(queuePath, "utf8"), recovered);
  assert.equal(cursors.hourly.buckets[`codex|unknown|${HOUR}`], undefined);
  assert.equal(cursors.hourly.buckets[`codex|gpt-5.3-codex|${HOUR}`].totals.total_tokens, 200);
});

test("dropped Codex buckets recover from published rows even without another live bucket", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tt-flat-codex-dropped-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const queuePath = path.join(dir, "queue.jsonl");
  await fs.writeFile(queuePath, lines([{ source: "codex", model: "gpt-5.3-codex", hour_start: HOUR, ...totals(200) }]));
  const cursors = { hourly: { version: 3, buckets: {}, groupQueued: { [`codex|${HOUR}`]: "legacy" } } };
  await parseRolloutIncremental({ rolloutFiles: [], cursors, queuePath });
  assert.equal(cursors.hourly.buckets[`codex|gpt-5.3-codex|${HOUR}`].totals.total_tokens, 200);
  assert.deepEqual(cursors.hourly.groupQueued, {});
});

for (const replacement of [false, true]) {
  test(`flattened model recovery handles a concurrent queue ${replacement ? "replacement" : "proxy append"}`, async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tt-flat-codex-queue-race-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const queuePath = path.join(dir, "queue.jsonl");
    const row = { source: "codex", model: "gpt-5.3-codex", hour_start: HOUR, ...totals(200) };
    await fs.writeFile(queuePath, lines([row]));
    const cursors = { hourly: { version: 3,
      buckets: { [`codex|unknown|${HOUR}`]: { totals: totals(200), queuedKey: "old" } },
      groupQueued: { [`codex|${HOUR}`]: "legacy" },
    } };
    const before = structuredClone(cursors), open = fs.open, syncFs = require("node:fs");
    const foreign = { ...row, source: "cliproxy", ...totals(999) };
    t.mock.method(fs, "open", async (...args) => {
      const handle = await open(...args);
      if (args[0] === queuePath) {
        const createReadStream = handle.createReadStream.bind(handle);
        handle.createReadStream = options => {
          if (replacement) {
            const staged = queuePath + ".replacement";
            syncFs.writeFileSync(staged, lines([row, foreign]));
            syncFs.renameSync(staged, queuePath);
          } else syncFs.appendFileSync(queuePath, lines([foreign]));
          return createReadStream(options);
        };
      }
      return handle;
    });
    if (replacement) {
      await assert.rejects(parseRolloutIncremental({ rolloutFiles: [], cursors, queuePath }), /queue changed/);
      assert.deepEqual(cursors, before);
    } else {
      await parseRolloutIncremental({ rolloutFiles: [], cursors, queuePath });
      assert.equal(cursors.hourly.buckets[`codex|gpt-5.3-codex|${HOUR}`].totals.total_tokens, 200);
    }
    assert.deepEqual((await fs.readFile(queuePath, "utf8")).trim().split("\n").map(JSON.parse), [row, foreign]);
  });
}
