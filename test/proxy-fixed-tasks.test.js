"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path"), { EventEmitter } = require("node:events");
const { createService } = require("../src/lib/proxy/fixed-tasks"), { withFileLock } = require("../src/lib/fs");
const target = { section: "openai-compatibility", groupIndex: 0, keyIndex: 1, model: "public-model" };
const document = { "config-version": 8, "api-keys": { "openai-compatibility": [{ name: "Native fixture", "base-url": "https://fixture.invalid/v1", keys: [{ "api-key": "PRIVATE_UNUSED_KEY", auth_index: "unused" }, { "api-key": "PRIVATE_SELECTED_KEY", auth_index: "native-selected" }], models: [{ name: "native-model", alias: "public-model" }] }] } };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function fixture(t, overrides = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-fixed-task-service-")); let etag = '"one"', forks = 0; const ingested = [];
  const fork = () => {
    forks++; const child = new EventEmitter(); child.connected = true;
    child.send = message => {
      if (message.event === "start") process.nextTick(() => {
        const row = { execution_id: "native-one", request_id: "core-generated", timestamp: "2026-11-18T00:00:00Z", source: "PRIVATE_SELECTED_KEY", auth_index: "native-selected", model: "public-model", response_model: "native-model", provider: "fixture", tokens: { outputTokens: 100, totalTokens: 100 }, request_body: "PRIVATE_BODY" };
        child.emit("message", { event: "usage", callId: "own-call", record: row }); child.emit("message", { event: "usage", callId: "own-call", record: row });
        child.emit("message", { event: "call-done", fact: { callId: "own-call", taskId: "1:arithmetic", nativeExecutions: [{ executionId: "native-one" }], usageKnown: true }, completed: 1 });
        child.emit("message", { event: "task-done", result: { taskId: "1:arithmetic", status: "passed", answerMatched: true } });
        child.emit("message", { event: "done", completed: 1, canceled: false }); child.connected = false; child.emit("exit", 0);
      });
      else if (message.event === "cancel") { child.connected = false; child.emit("exit", 0); }
    };
    child.disconnect = () => { child.connected = false; child.emit("exit", 0); }; return child;
  };
  const service = createService({ root, fork, binary: "/absolute/fixture/core", getVersion: async () => "8.0.76", getNative: async () => ({ ok: true, etag, data: structuredClone(document) }), onUsage: row => ingested.push(row), getPricing: async () => ({ models: null }), ...overrides });
  t.after(async () => { await service.close(); await fs.rm(root, { recursive: true, force: true }); });
  return { root, service, ingested, change: () => { etag = '"two"'; }, forks: () => forks };
}
async function finished(service, id) { for (let i = 0; i < 100; i++) { const job = await service.get(id); if (!["queued", "running"].includes(job.phase)) return job; await delay(10); } throw new Error("task did not finish"); }
test("previews make no inference, disclose six possible calls, protect native scope and persist body-free results with usage counted once", async t => {
  const f = await fixture(t), preview = await f.service.prepare(target); assert.equal(f.forks(), 0); assert.equal(preview.max_calls_per_repeat, 6); assert.equal(preview.costKnown, false);
  assert.doesNotMatch(JSON.stringify(preview), /PRIVATE_|native-selected/);
  const created = await f.service.start({ previewId: preview.id }), job = await finished(f.service, created.id);
  assert.equal(job.phase, "completed"); assert.equal(job.calls[0].costUsd, null); assert.equal(job.calls[0].costStatus, "unknown"); assert.equal(f.ingested.length, 1);
  assert.doesNotMatch(JSON.stringify(job), /PRIVATE_/); assert.equal((await fs.stat(path.join(f.root, job.id + ".json"))).mode & 0o777, 0o600);
  await assert.rejects(f.service.start({ previewId: preview.id }), /PREVIEW_EXPIRED/);
  const stored = JSON.parse(await fs.readFile(path.join(f.root, job.id + ".json"), "utf8")); stored.request_body = "PRIVATE_OLD_BODY"; stored.calls[0].response_body = "PRIVATE_OLD_REPLY";
  await fs.writeFile(path.join(f.root, job.id + ".json"), JSON.stringify(stored)); assert.doesNotMatch(JSON.stringify(await f.service.get(job.id)), /PRIVATE_/);
});
test("queued jobs recheck native revisions before launching any model call", async t => {
  const f = await fixture(t), preview = await f.service.prepare(target); f.change();
  const job = await f.service.start({ previewId: preview.id }), result = await finished(f.service, job.id);
  assert.equal(result.phase, "failed"); assert.equal(result.error, "FIXED_TASK_TARGET_CHANGED"); assert.equal(f.forks(), 0);
});
test("a held global execution lease queues four jobs and permits explicit cancellation without inference", async t => {
  const f = await fixture(t); let release, held;
  const ready = new Promise(resolve => { held = resolve; }); const lease = withFileLock(path.join(f.root, "active"), async () => { held(); await new Promise(resolve => { release = resolve; }); }); await ready;
  t.after(async () => { release(); await lease; });
  const jobs = [];
  for (let i = 0; i < 4; i++) { const preview = await f.service.prepare(target); jobs.push(await f.service.start({ previewId: preview.id })); }
  const extra = await f.service.prepare(target); await assert.rejects(f.service.start({ previewId: extra.id }), /QUEUE_FULL/); assert.equal(f.forks(), 0);
  for (const job of jobs) assert.equal((await f.service.cancel(job.id)).phase, "canceled");
  await f.service.close();
  release(); await lease;
});
test("unsupported versions and invalid targets cannot prepare an execution", async t => {
  const f = await fixture(t, { getVersion: async () => "8.0.69" }); await assert.rejects(f.service.prepare(target), /UPDATE_REQUIRED/); assert.equal(f.forks(), 0);
  await assert.rejects(f.service.prepare({ ...target, keyIndex: 99 }), /UNAVAILABLE/);
});
test("concurrent previews are bounded before native reads finish and closing revokes pending previews", async t => {
  let release; const pending = new Promise(resolve => { release = resolve; });
  const f = await fixture(t, { getVersion: async () => { await pending; return "8.0.76"; } });
  const previews = Array.from({ length: 8 }, () => f.service.prepare(target));
  const settled = Promise.allSettled(previews);
  await assert.rejects(f.service.prepare(target), /PREVIEW_LIMIT/);
  await f.service.close(); release();
  assert.ok((await settled).every(result => result.status === "rejected" && /SERVICE_CLOSED/.test(result.reason.message)));
});
test("closing during a queued native recheck cannot spawn a late worker", async t => {
  let count = 0, release, entered; const waiting = new Promise(resolve => { entered = resolve; });
  const f = await fixture(t, { getNative: async () => { if (++count === 2) { entered(); await new Promise(resolve => { release = resolve; }); } return { ok: true, etag: '"one"', data: structuredClone(document) }; } });
  const preview = await f.service.prepare(target), job = await f.service.start({ previewId: preview.id }); await waiting;
  const closing = f.service.close(); release(); await closing;
  assert.equal((await f.service.get(job.id)).phase, "canceled"); assert.equal(f.forks(), 0);
});
test("cancel during the running-state write prevents worker startup and stays canceled", async t => {
  const f = await fixture(t);
  const writing = Promise.withResolvers(), resume = Promise.withResolvers();
  const rename = fs.rename;
  t.mock.method(fs, "rename", async (from, to) => {
    if (path.dirname(to) === f.root && to.endsWith(".json") &&
        JSON.parse(await fs.readFile(from, "utf8")).phase === "running") {
      writing.resolve();
      await resume.promise;
    }
    return rename(from, to);
  });

  const preview = await f.service.prepare(target);
  const job = await f.service.start({ previewId: preview.id });
  await writing.promise;
  const canceling = f.service.cancel(job.id);
  resume.resolve();
  assert.equal((await canceling).phase, "canceled");
  await withFileLock(path.join(f.root, "active"), () => {});
  assert.equal(f.forks(), 0);
  assert.equal((await f.service.get(job.id)).phase, "canceled");
});
test("default pricing reads the scoped snapshot and prices response models without an injected calculator", async t => {
  const priceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-fixed-pricing-")), pricingPath = path.join(priceRoot, "prices.json");
  t.after(() => fs.rm(priceRoot, { recursive: true, force: true }));
  await fs.writeFile(pricingPath, JSON.stringify({ version: 2, fetchedAt: Date.now(), models: { "native-model": { input: 1, output: 2 } } }));
  const f = await fixture(t, { getPricing: undefined, pricingPath }), preview = await f.service.prepare(target);
  const job = await finished(f.service, (await f.service.start({ previewId: preview.id })).id);
  assert.equal(job.phase, "completed"); assert.equal(job.calls[0].costUsd, 0.0002);
});
test("an internal accounting failure cannot be overwritten by a later successful worker completion", async t => {
  const f = await fixture(t, { getPricing: async () => { throw new Error("fixture accounting failure"); } }), preview = await f.service.prepare(target);
  const job = await finished(f.service, (await f.service.start({ previewId: preview.id })).id);
  assert.equal(job.phase, "failed"); assert.equal(job.error, "FIXED_TASK_STATE_WRITE_FAILED");
});
