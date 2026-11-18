"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { parseQoderNewIncremental, listQoderNewSessionFilesWithStatus } = require("../src/lib/rollout");
const timestamp = minute => `2026-11-17T08:${String(minute).padStart(2, "0")}:00Z`;
const config = (model, minute = 0, sessionId = "s") => ({ type: "runtime-config", model, sessionId, timestamp: timestamp(minute) });
const usage = (id, minute = 1, model = "auto", sessionId = "s") => ({ type: "assistant", uuid: id, sessionId, timestamp: timestamp(minute), message: { id, role: "assistant", model, usage: { input_tokens: 7, cache_read_input_tokens: 3, output_tokens: 2 } } });
const write = (file, records, terminated = true) => fs.writeFile(file, records.map(JSON.stringify).join("\n") + (terminated ? "\n" : ""));
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-qoder-timeline-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const queuePath = path.join(dir, "queue.jsonl"), cursors = {};
  const files = [path.join(dir, "a.jsonl"), path.join(dir, "b.jsonl")];
  return { dir, files, queuePath, cursors, parse: (extra = {}) => parseQoderNewIncremental({ sessionFiles: [files[0]], queuePath, cursors, ...extra }) };
}
async function latestRows(file) {
  const raw = await fs.readFile(file, "utf8");
  return new Map(raw.trim().split("\n").filter(Boolean).map(JSON.parse).map(row => [[row.source, row.model, row.hour_start].join("|"), row]));
}

for (const [sourceKey, cursorKey] of [["qoder", "qoderNew"], ["qoder-cn", "qoderCnNew"]]) {
  test(`${sourceKey}: auto history moves models once and preserves tokens, projects and other sources`, async t => {
    const x = await fixture(t), project = path.join(x.dir, "project"), projectQueuePath = path.join(x.dir, "projects.jsonl");
    await fs.mkdir(path.join(project, ".git"), { recursive: true });
    await fs.writeFile(path.join(project, ".git", "config"), '[remote "origin"]\nurl = https://github.com/example/fixture.git\n');
    const row = { ...usage("m"), cwd: project };
    await write(x.files[0], [row]);
    const options = { sourceKey, cursorKey, projectQueuePath, publicRepoResolver: async ({ projectRef }) => ({ projectRef, projectKey: "example/fixture", status: "public_verified" }) };
    const prefix = JSON.stringify({ source: "fixture-other", model: "sentinel", hour_start: timestamp(0), total_tokens: 9 }) + "\n";
    await fs.writeFile(x.queuePath, prefix);
    await x.parse(options);
    const projectsBefore = await fs.readFile(projectQueuePath, "utf8");
    await write(x.files[0], [config("qoder-custom-e60342d2-d1f7-4203-8fe4-7d0d29bbfaee/actual-model"), row]);
    assert.equal((await x.parse(options)).eventsAggregated, 1);
    assert.equal(x.cursors[cursorKey].messages["jsonl:s|m"].model, "actual-model");
    const rows = [...(await latestRows(x.queuePath)).values()].filter(r => r.source === sourceKey);
    assert.equal(rows.find(r => r.model === "auto").total_tokens, 0);
    assert.equal(rows.find(r => r.model === "actual-model").total_tokens, 12);
    assert.equal(rows.reduce((n, r) => n + r.total_tokens, 0), 12);
    assert.equal(rows.reduce((n, r) => n + r.cached_input_tokens, 0), 3);
    assert.ok((await fs.readFile(x.queuePath, "utf8")).startsWith(prefix));
    const projectRows = text => text.trim().split("\n").map(JSON.parse);
    assert.deepEqual(projectRows(await fs.readFile(projectQueuePath, "utf8")).at(-1), projectRows(projectsBefore).at(-1));
    const after = await fs.readFile(x.queuePath, "utf8");
    assert.equal((await x.parse(options)).eventsAggregated, 0);
    assert.equal(await fs.readFile(x.queuePath, "utf8"), after);
  });
}

test("runtime changes preserve explicit assistant models, reset Auto and ignore undated config", async t => {
  const x = await fixture(t);
  await write(x.files[0], [config("first"), usage("one", 1), config("second", 2), usage("two", 3), usage("explicit", 4, "explicit-model"), config("Auto", 5), usage("three", 6), { ...config("unorderable", 7), timestamp: undefined }, usage("four", 8)]);
  await x.parse();
  const messages = x.cursors.qoderNew.messages;
  assert.deepEqual(["one", "two", "explicit", "three", "four"].map(id => messages[`jsonl:s|${id}`].model), ["first", "second", "explicit-model", "auto", "auto"]);
  assert.equal((await x.parse()).eventsAggregated, 0);
});

test("same-timestamp config obeys native line order and cross-file ties ignore enumeration order", async t => {
  const x = await fixture(t);
  await write(x.files[0], [usage("early", 0), config("first", 0), usage("later", 0)]);
  await x.parse();
  assert.equal(x.cursors.qoderNew.messages["jsonl:s|early"].model, "auto");
  assert.equal(x.cursors.qoderNew.messages["jsonl:s|later"].model, "first");
  await write(x.files[1], [config("tie-winner", 0)]);
  await x.parse({ sessionFiles: x.files });
  const before = await fs.readFile(x.queuePath, "utf8");
  assert.equal(x.cursors.qoderNew.messages["jsonl:s|later"].model, "tie-winner");
  assert.equal((await x.parse({ sessionFiles: [...x.files].reverse() })).eventsAggregated, 0);
  assert.equal(await fs.readFile(x.queuePath, "utf8"), before);
});

test("unfinished JSONL values do not commit or erase an earlier contribution", async t => {
  const x = await fixture(t);
  await write(x.files[0], [usage("m")]);
  await x.parse();
  const before = await fs.readFile(x.queuePath, "utf8"), changed = usage("m");
  changed.message.usage.output_tokens = 5;
  await fs.writeFile(x.files[0], JSON.stringify(changed).slice(0, -1));
  assert.equal((await x.parse()).eventsAggregated, 0);
  assert.equal(await fs.readFile(x.queuePath, "utf8"), before);
  await fs.appendFile(x.files[0], "}\n");
  assert.equal((await x.parse()).eventsAggregated, 1);
  assert.equal(x.cursors.qoderNew.messages["jsonl:s|m"].totals.total_tokens, 15);
  assert.equal((await x.parse()).eventsAggregated, 0);
});

test("complete legacy EOF values retain their existing admission contract", async t => {
  const x = await fixture(t);
  await write(x.files[0], [usage("m")], false);
  await x.parse();
  assert.equal(x.cursors.qoderNew.messages["jsonl:s|m"].totals.total_tokens, 12);
  assert.equal((await x.parse()).eventsAggregated, 0);
});

test("incomplete discovery and unreadable transcripts retain old metrics and retry safely", async t => {
  const x = await fixture(t);
  await write(x.files[0], [usage("a", 1, "auto", "a")]);
  await write(x.files[1], [usage("b", 1, "auto", "b")]);
  await x.parse({ sessionFiles: x.files });
  const before = await fs.readFile(x.queuePath, "utf8");
  assert.equal((await x.parse({ scanComplete: false })).eventsAggregated, 0);
  assert.ok(x.cursors.qoderNew.messages["jsonl:b|b"]);
  const state = structuredClone(x.cursors);
  await fs.rename(x.files[1], x.files[1] + ".missing");
  await assert.rejects(x.parse({ sessionFiles: x.files }), /ENOENT/);
  assert.deepEqual(x.cursors, state);
  assert.equal(await fs.readFile(x.queuePath, "utf8"), before);
  assert.equal((await listQoderNewSessionFilesWithStatus(path.join(x.dir, "missing-root"))).complete, false);
  await fs.rename(x.files[1] + ".missing", x.files[1]);
  assert.equal((await x.parse({ sessionFiles: x.files })).eventsAggregated, 0);
});

test("a rewrite between model and usage passes cannot publish a mixed snapshot", async t => {
  const x = await fixture(t);
  await write(x.files[0], [usage("a", 1, "auto", "a")]);
  await write(x.files[1], [config("model-x", 0, "b"), usage("b", 1, "auto", "b")]);
  await x.parse({ sessionFiles: x.files });
  // The callback runs after a file; change the next prefix synchronously there.
  const sync = require("node:fs");
  const state = structuredClone(x.cursors), queueBefore = await fs.readFile(x.queuePath, "utf8");
  await assert.rejects(x.parse({ sessionFiles: x.files, onProgress: () => {
    sync.writeFileSync(x.files[1], [config("model-y", 0, "b"), usage("b", 1, "auto", "b")].map(JSON.stringify).join("\n") + "\n");
  } }), /changed during model attribution/);
  assert.deepEqual(x.cursors, state);
  assert.equal(await fs.readFile(x.queuePath, "utf8"), queueBefore);
  assert.equal((await x.parse({ sessionFiles: x.files })).eventsAggregated, 1);
  assert.equal(x.cursors.qoderNew.messages["jsonl:b|b"].model, "model-y");
});

test("queue write failure leaves model and contribution cursors unchanged", async t => {
  const x = await fixture(t);
  await write(x.files[0], [config("actual"), usage("m")]);
  await fs.mkdir(x.queuePath);
  await assert.rejects(x.parse(), /EISDIR/);
  assert.deepEqual(x.cursors, {});
  await fs.rmdir(x.queuePath);
  assert.equal((await x.parse()).eventsAggregated, 1);
  assert.equal((await x.parse()).eventsAggregated, 0);
});
