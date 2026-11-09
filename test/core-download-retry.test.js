"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const core = require("../scripts/fetch-core.cjs");
test("a transient core download retries with fresh bytes; authentication failures do not retry", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "core-retry-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "asset"), progress = []; let calls = 0;
  await core.downloadWithProgress("https://example.invalid/asset", file, { retryDelayMs: 0, onProgress: value => progress.push(value), fetchImpl: async () => {
    calls++; return calls === 1 ? new Response(null, { status: 503 }) : new Response("verified fixture bytes");
  } });
  assert.equal(calls, 2); assert.equal(fs.readFileSync(file, "utf8"), "verified fixture bytes"); assert.ok(progress.some(item => item.retryAttempt === 1));
  calls = 0;
  await assert.rejects(core.downloadWithProgress("https://example.invalid/asset", file, { retryDelayMs: 0, fetchImpl: async () => { calls++; return new Response(null, { status: 403 }); } }), /403/);
  assert.equal(calls, 1);
});
test("canceling the retry delay stops the core download immediately", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "core-cancel-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const controller = new AbortController(); let calls = 0;
  await assert.rejects(core.downloadWithProgress("https://example.invalid/asset", path.join(dir, "asset"), { signal: controller.signal,
    onProgress: item => { if (item.retryAttempt) controller.abort(); }, fetchImpl: async () => { calls++; return new Response(null, { status: 503 }); } }));
  assert.equal(calls, 1);
});
