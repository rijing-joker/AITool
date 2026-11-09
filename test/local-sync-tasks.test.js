"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { createLocalSyncTasks } = require("../src/lib/local-sync-tasks");

test("HTTP wait expiration keeps a deduplicated scan alive until completion", async () => {
  let finish, calls = 0;
  const tasks = createLocalSyncTasks({ run: () => { calls++; return new Promise(resolve => { finish = resolve; }); } });
  const task = tasks.start({}, { background: true }, "scope");
  assert.deepEqual(await tasks.wait(task, 5), { running: true, taskId: task.id });
  assert.equal(tasks.start({}, { background: true }, "scope"), task);
  assert.equal(calls, 1);
  finish({ code: 0 }); await task.done;
  assert.equal(tasks.status(task.id).phase, "complete");
  assert.equal((await tasks.wait(task, 5)).result.code, 0);
});

test("revoking cloud work preserves a local scan and never exposes credentials", async () => {
  const pending = new Map();
  const tasks = createLocalSyncTasks({ run: (env, { signal }) => new Promise((resolve, reject) => {
    pending.set(env.TOKENTRACKER_LOCAL_SYNC_ATTEMPT_ID, resolve);
    const abort = () => reject(new Error("aborted"));
    if (signal.aborted) abort(); else signal.addEventListener("abort", abort, { once: true });
  }) });
  const cloud = tasks.start({ TOKENTRACKER_DEVICE_TOKEN: "fixture-secret" }, {}, "account-a");
  const local = tasks.start({}, {}, "account-a");
  await Promise.resolve(); tasks.revokeCloud();
  await assert.rejects(cloud.done);
  assert.equal(tasks.status(cloud.id).phase, "canceled");
  assert.equal(tasks.status(local.id).running, true);
  assert.equal(JSON.stringify(tasks.status(cloud.id)).includes("fixture-secret"), false);
  pending.get(local.id)({ code: 0 }); await local.done;
});

test("explicit cancellation and close stop running work and observe failures", async () => {
  const tasks = createLocalSyncTasks({ run: (_env, { signal }) => new Promise((resolve, reject) => {
    if (signal.aborted) reject(new Error("aborted"));
    else signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  }) });
  const a = tasks.start({}, {}, "a"), b = tasks.start({}, {}, "b");
  await Promise.resolve(); tasks.cancel(a.id); await assert.rejects(a.done);
  await tasks.close(); assert.equal(tasks.status(b.id).phase, "canceled");
});
