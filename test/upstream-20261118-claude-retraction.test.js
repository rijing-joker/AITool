"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path");
const env = require("../src/lib/provider-switch/claude-env-retraction"), environments = require("../src/lib/provider-switch/config-environments");
const store = require("../src/lib/provider-switch/store"), paths = require("../src/lib/provider-switch/paths"), api = require("../src/lib/provider-switch/api");
const { Readable } = require("node:stream");
const { execFile } = require("node:child_process"), { promisify } = require("node:util");
const execute = promisify(execFile);
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-claude-retract-")), originalHome = os.homedir, contexts = [];
  os.homedir = () => root;
  t.after(async () => { contexts.forEach(env.__test.stopTimer); os.homedir = originalHome; await fs.rm(root, { recursive: true, force: true }); });
  const file = paths.targetFiles("claude")[0].path;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ language: "fixture-language", env: { UNMANAGED: "keep" } }));
  const a = await store.createProvider("claude", { name: "A", category: "custom", settingsConfig: { env: { ANTHROPIC_AUTH_TOKEN: "fixture-A", ANTHROPIC_BASE_URL: "http://127.0.0.1:19191", ANTHROPIC_DEFAULT_SONNET_MODEL: "fixture-model-A" } } });
  const b = await store.createProvider("claude", { name: "B", category: "custom", settingsConfig: { env: { ANTHROPIC_AUTH_TOKEN: "fixture-B" } } });
  const official = await store.createProvider("claude", { name: "Official fixture", category: "official", settingsConfig: {} });
  const switchTo = async provider => environments.withSelected(async () => {
    const ctx = env.__test.context(); contexts.push(ctx);
    return api.switchProvider({ app: "claude", id: provider.id });
  });
  const intent = async () => {
    const ctx = env.__test.context(); contexts.push(ctx);
    const doc = await env.__test.readJournal(ctx); return { ctx, doc, entry: Object.values(doc.entries)[0] };
  };
  const call = async (url, body) => {
    let status, data;
    const req = Readable.from([Buffer.from(JSON.stringify(body))]); req.method = "POST";
    await api.handleProviderSwitchApiRequest(req, { writeHead(value) { status = value; }, end(value) { data = JSON.parse(value); } }, new URL(url, "http://localhost"), { isAuthorizedLocalMutation: () => true });
    return { status, data };
  };
  return { root, file, a, b, official, switchTo, intent, call, read: async () => JSON.parse(await fs.readFile(file, "utf8")) };
}

test("only owned nonempty hot fields become temporary blanks; explicit model changes need restart", () => {
  const stage = env.stageOwnedRetractions({ prevEnv: { ANTHROPIC_BASE_URL: "old", ANTHROPIC_AUTH_TOKEN: "old", ANTHROPIC_DEFAULT_SONNET_MODEL: "old", ANTHROPIC_MODEL: "explicit-old" },
    targetEnv: { ANTHROPIC_AUTH_TOKEN: "", ANTHROPIC_CUSTOM_HEADERS: "" },
    liveEnv: { ANTHROPIC_BASE_URL: "outside", ANTHROPIC_AUTH_TOKEN: "old", ANTHROPIC_DEFAULT_SONNET_MODEL: "old", ANTHROPIC_MODEL: "explicit-old" },
    nextEnv: { ANTHROPIC_BASE_URL: "outside", ANTHROPIC_AUTH_TOKEN: "", ANTHROPIC_CUSTOM_HEADERS: "", UNMANAGED: "keep" } });
  assert.deepEqual(stage.keys, ["ANTHROPIC_DEFAULT_SONNET_MODEL"]);
  assert.equal(stage.immediate.ANTHROPIC_DEFAULT_SONNET_MODEL, "");
  assert.equal(stage.immediate.ANTHROPIC_AUTH_TOKEN, ""); assert.equal(stage.immediate.ANTHROPIC_CUSTOM_HEADERS, "");
  assert.equal(stage.settled.ANTHROPIC_DEFAULT_SONNET_MODEL, undefined);
  assert.deepEqual(stage.restartKeys, ["ANTHROPIC_MODEL"]);
  assert.equal(env.HOT_FIELDS.includes("ANTHROPIC_MODEL"), false);
});

test("actual switch writes private hash-only intent then removes only its still-owned blanks", async t => {
  const f = await fixture(t); await f.switchTo(f.a); const result = await f.switchTo(f.b);
  const { ctx, entry } = await f.intent();
  assert.equal(entry.phase, "committed"); assert.equal(entry.keys.length, 2); assert.equal(result.claudeEnv.keys.length, 2);
  assert.equal((await f.read()).env.ANTHROPIC_BASE_URL, ""); assert.equal((await f.read()).env.ANTHROPIC_AUTH_TOKEN, "fixture-B");
  const raw = await fs.readFile(path.join(ctx.root, "claude-env-retractions.json"), "utf8");
  assert.ok(!raw.includes("fixture-A") && !raw.includes("fixture-B"));
  assert.equal((await fs.stat(path.join(ctx.root, "claude-env-retractions.json"))).mode & 0o777, 0o600);
  const done = await env.__test.cleanup(ctx, entry.generation, entry.writtenAt + 10001);
  assert.equal(done.state, "settled"); assert.deepEqual((await f.read()).env, { UNMANAGED: "keep", ANTHROPIC_AUTH_TOKEN: "fixture-B" });
  assert.equal((await f.read()).language, "fixture-language");
  assert.equal((await require("../src/lib/provider-switch/diagnostics").inspect("claude")).status, "applied");
});

test("rapid A to B to official carries prior blanks into a new generation and old timers lose ownership", async t => {
  const f = await fixture(t); await f.switchTo(f.a); await f.switchTo(f.b); const old = await f.intent();
  await f.switchTo(f.official); const next = await f.intent();
  assert.notEqual(next.entry.generation, old.entry.generation); assert.equal(next.entry.keys.length, 3);
  const before = await fs.readFile(f.file, "utf8");
  assert.equal((await env.__test.cleanup(old.ctx, old.entry.generation, old.entry.writtenAt + 10001)).state, "superseded");
  assert.equal(await fs.readFile(f.file, "utf8"), before);
  assert.equal((await env.__test.cleanup(next.ctx, next.entry.generation, next.entry.writtenAt + 10001)).state, "settled");
  assert.deepEqual((await f.read()).env, { UNMANAGED: "keep" });
});

test("a subsequent switch assigning real values revokes every prior cleanup", async t => {
  const f = await fixture(t); await f.switchTo(f.a); await f.switchTo(f.b); const old = await f.intent();
  await f.switchTo(f.a); const before = await fs.readFile(f.file, "utf8");
  assert.equal((await env.__test.cleanup(old.ctx, old.entry.generation, old.entry.writtenAt + 10001)).state, "superseded");
  assert.equal(await fs.readFile(f.file, "utf8"), before); assert.equal((await f.read()).env.ANTHROPIC_AUTH_TOKEN, "fixture-A");
});

test("a next switch cannot reclaim temporary blanks after an outside byte-identical native save", async t => {
  const f = await fixture(t); await f.switchTo(f.a); await f.switchTo(f.b); const old = await f.intent();
  const raw = await fs.readFile(f.file, "utf8"); await fs.writeFile(f.file, raw);
  await f.switchTo(f.official); const next = await f.intent();
  assert.deepEqual(next.entry.keys, ["ANTHROPIC_AUTH_TOKEN"]);
  assert.equal((await env.__test.cleanup(old.ctx, old.entry.generation, old.entry.writtenAt + 10001)).state, "superseded");
  await env.__test.cleanup(next.ctx, next.entry.generation, next.entry.writtenAt + 10001);
  const live = await f.read(); assert.equal(live.env.ANTHROPIC_BASE_URL, ""); assert.equal(live.env.ANTHROPIC_DEFAULT_SONNET_MODEL, "");
  assert.equal(live.env.ANTHROPIC_AUTH_TOKEN, undefined); assert.equal(live.env.UNMANAGED, "keep");
});

for (const changed of ["preset", "receipt"]) test(`a next switch cannot inherit blanks with externally changed ${changed} ownership`, async t => {
  const f = await fixture(t); await f.switchTo(f.a); await f.switchTo(f.b); const old = await f.intent();
  if (changed === "preset") await store.updateProvider("claude", f.b.id, { notes: "outside edit" });
  else {
    const file = path.join(old.ctx.root, "projection-receipts.json"), doc = JSON.parse(await fs.readFile(file, "utf8")); doc.claude.appliedAt = "outside receipt"; await fs.writeFile(file, JSON.stringify(doc));
  }
  await f.switchTo(f.official); const next = await f.intent(); assert.deepEqual(next.entry.keys, ["ANTHROPIC_AUTH_TOKEN"]);
  await env.__test.cleanup(next.ctx, next.entry.generation, next.entry.writtenAt + 10001);
  assert.equal((await f.read()).env.ANTHROPIC_BASE_URL, ""); assert.equal((await f.read()).env.ANTHROPIC_DEFAULT_SONNET_MODEL, "");
});

test("outside changes, even a byte-identical rewrite, revoke the complete file revision", async t => {
  const f = await fixture(t); await f.switchTo(f.a); await f.switchTo(f.b); const first = await f.intent();
  const outside = await f.read(); outside.env.ANTHROPIC_AUTH_TOKEN = "outside-token"; await fs.writeFile(f.file, JSON.stringify(outside));
  assert.equal((await env.__test.cleanup(first.ctx, first.entry.generation, first.entry.writtenAt + 10001)).reason, "file-changed");
  assert.equal((await f.read()).env.ANTHROPIC_AUTH_TOKEN, "outside-token");
  await f.switchTo(f.a); await f.switchTo(f.b); const second = await f.intent();
  const raw = await fs.readFile(f.file, "utf8"); await fs.writeFile(f.file, raw);
  assert.equal((await env.__test.cleanup(second.ctx, second.entry.generation, second.entry.writtenAt + 10001)).reason, "file-changed");
  assert.equal(await fs.readFile(f.file, "utf8"), raw);
});

test("preset or projection-receipt changes prevent an old cleanup", async t => {
  const f = await fixture(t); await f.switchTo(f.a); await f.switchTo(f.b); const first = await f.intent();
  await store.updateProvider("claude", f.b.id, { notes: "outside preset edit" });
  assert.equal((await env.__test.cleanup(first.ctx, first.entry.generation, first.entry.writtenAt + 10001)).reason, "provider-changed");
  await f.switchTo(f.a); await f.switchTo(f.b); const second = await f.intent();
  const receipt = path.join(second.ctx.root, "projection-receipts.json"), doc = JSON.parse(await fs.readFile(receipt, "utf8")); doc.claude.appliedAt = "outside"; await fs.writeFile(receipt, JSON.stringify(doc));
  assert.equal((await env.__test.cleanup(second.ctx, second.entry.generation, second.entry.writtenAt + 10001)).reason, "receipt-changed");
});

test("cleanup follows the native symlink without replacing it", async t => {
  const f = await fixture(t), actual = path.join(f.root, "actual-settings.json");
  await fs.rename(f.file, actual); await fs.symlink(actual, f.file);
  await f.switchTo(f.a); await f.switchTo(f.b); const { ctx, entry } = await f.intent();
  assert.equal((await env.__test.cleanup(ctx, entry.generation, entry.writtenAt + 10001)).state, "settled");
  assert.equal((await fs.lstat(f.file)).isSymbolicLink(), true);
  assert.equal(JSON.parse(await fs.readFile(actual, "utf8")).env.ANTHROPIC_AUTH_TOKEN, "fixture-B");
});

test("recovery resumes a committed generation and cannot clean a redirected directory", async t => {
  const f = await fixture(t); await f.switchTo(f.a); await f.switchTo(f.b); const { ctx, entry } = await f.intent();
  env.__test.stopTimer(ctx); await env.resume(); env.__test.stopTimer(ctx);
  const other = path.join(f.root, "other-claude"); await fs.mkdir(other);
  const selected = await environments.status(); await environments.select({ app: "claude", directory: other, revision: selected.revision });
  const raw = await fs.readFile(f.file, "utf8");
  assert.equal((await env.__test.cleanup(ctx, entry.generation, entry.writtenAt + 10001)).state, "scope-changed");
  assert.equal(await fs.readFile(f.file, "utf8"), raw); assert.deepEqual(await fs.readdir(other), []);
  assert.equal((await env.__test.readJournal(ctx)).entries[Object.keys((await env.__test.readJournal(ctx)).entries)[0]].phase, "canceled");
});

test("a user-written blank is not inherited as a retraction", async t => {
  const f = await fixture(t); await f.switchTo(f.a);
  const live = await f.read(); live.env.ANTHROPIC_BASE_URL = ""; await fs.writeFile(f.file, JSON.stringify(live));
  await f.switchTo(f.b); const { ctx, entry } = await f.intent();
  assert.deepEqual(entry.keys, ["ANTHROPIC_DEFAULT_SONNET_MODEL"]);
  await env.__test.cleanup(ctx, entry.generation, entry.writtenAt + 10001);
  assert.equal((await f.read()).env.ANTHROPIC_BASE_URL, "");
});

test("restart recovery cancels an intent that never wrote its native file", async t => {
  const f = await fixture(t); await f.switchTo(f.a);
  const before = await fs.readFile(f.file, "utf8"), live = JSON.parse(before);
  const plan = { writes: [{ file: paths.targetFiles("claude")[0], before, content: JSON.stringify(require("../src/lib/provider-switch/targets").projectClaude({ prev: f.a, target: f.b, live }), null, 2) + "\n" }],
    claudeTransition: { prevEnv: f.a.settingsConfig.env, targetEnv: f.b.settingsConfig.env, targetId: f.b.id, targetConfigHash: env.hash(f.b.settingsConfig) } };
  await env.preparePlan(plan); const { entry } = await f.intent(); assert.equal(entry.phase, "prepared");
  await env.resume(); assert.equal((await f.intent()).entry.reason, "not-applied"); assert.equal(await fs.readFile(f.file, "utf8"), before);
});

test("recovery commits a written intent only when native bytes, provider and receipt agree", async t => {
  const f = await fixture(t); await f.switchTo(f.a);
  const before = await fs.readFile(f.file, "utf8"), live = JSON.parse(before);
  const plan = { writes: [{ file: paths.targetFiles("claude")[0], before, content: JSON.stringify(require("../src/lib/provider-switch/targets").projectClaude({ prev: f.a, target: f.b, live }), null, 2) + "\n" }],
    claudeTransition: { prevEnv: f.a.settingsConfig.env, targetEnv: f.b.settingsConfig.env, targetId: f.b.id, targetConfigHash: env.hash(f.b.settingsConfig) } };
  await env.preparePlan(plan); await fs.writeFile(f.file, plan.writes[0].content);
  await env.resume(); assert.equal((await f.intent()).entry.phase, "prepared", "uncertain pointer is not silently changed");
  await store.setCurrentProvider("claude", f.b.id);
  await require("../src/lib/provider-switch/diagnostics").record("claude", f.b, plan.writes);
  await env.resume(); const { ctx, entry } = await f.intent(); assert.equal(entry.phase, "committed");
  await env.__test.cleanup(ctx, entry.generation, entry.writtenAt + 10001);
  assert.equal((await f.read()).env.ANTHROPIC_BASE_URL, undefined);
});

test("recovery repairs a crash after cleanup bytes landed, without rewriting the native file", async t => {
  const f = await fixture(t); await f.switchTo(f.a); await f.switchTo(f.b); const { entry } = await f.intent();
  const settled = await f.read(); entry.keys.forEach(key => delete settled.env[key]); const raw = JSON.stringify(settled, null, 2) + "\n";
  await fs.writeFile(f.file, raw); const stat = await fs.stat(f.file, { bigint: true });
  await env.resume(); assert.equal((await f.intent()).entry.phase, "settled");
  assert.equal((await fs.stat(f.file, { bigint: true })).mtimeNs, stat.mtimeNs); assert.equal(await fs.readFile(f.file, "utf8"), raw);
  assert.equal((await require("../src/lib/provider-switch/diagnostics").inspect("claude")).status, "applied");
});

test("cleanup validation failures remain reviewable and can recover without losing credentials", async t => {
  const f = await fixture(t); await f.switchTo(f.a); await f.switchTo(f.b); const { ctx, entry } = await f.intent();
  const receipts = path.join(ctx.root, "projection-receipts.json"), before = await fs.readFile(receipts, "utf8"), native = await fs.readFile(f.file, "utf8");
  await fs.writeFile(receipts, "{");
  await assert.rejects(env.__test.cleanup(ctx, entry.generation, entry.writtenAt + 10001));
  assert.equal((await f.intent()).entry.phase, "failed"); assert.equal((await env.status()).state, "needsReview");
  assert.equal(await fs.readFile(f.file, "utf8"), native);
  await fs.writeFile(receipts, before); await env.resume(); const resumed = await f.intent();
  assert.equal(resumed.entry.phase, "committed");
  await env.__test.cleanup(ctx, resumed.entry.generation, resumed.entry.writtenAt + 10001);
  assert.equal((await f.read()).env.ANTHROPIC_AUTH_TOKEN, "fixture-B");
});

test("a failed receipt after cleanup write is recovered as settled without a second native write", async t => {
  const f = await fixture(t); await f.switchTo(f.a); await f.switchTo(f.b); const { ctx, entry } = await f.intent();
  const diagnostics = require("../src/lib/provider-switch/diagnostics"), record = diagnostics.record;
  diagnostics.record = async () => { throw new Error("fixture receipt failure"); };
  try { await assert.rejects(env.__test.cleanup(ctx, entry.generation, entry.writtenAt + 10001), /fixture receipt failure/); }
  finally { diagnostics.record = record; }
  assert.equal((await f.intent()).entry.phase, "failed");
  const raw = await fs.readFile(f.file, "utf8"), stat = await fs.stat(f.file, { bigint: true });
  await env.resume(); assert.equal((await f.intent()).entry.phase, "settled");
  assert.equal((await fs.stat(f.file, { bigint: true })).mtimeNs, stat.mtimeNs); assert.equal(await fs.readFile(f.file, "utf8"), raw);
});

// cc-switch f22d739b: a failed cleanup of the blanked keys is retried with
// backoff instead of waiting for the next switch or startup. A throwing lock
// check stands in for a settings.json that is busy and cannot be replaced.
function busyWriteStep(times) {
  const runtime = require("../src/lib/provider-switch/claude-account-runtime"), real = runtime.assertLocks, state = { calls: 0 };
  runtime.assertLocks = async () => { state.calls += 1; if (state.calls <= times) throw Object.assign(new Error("fixture: settings.json is busy"), { code: "EBUSY" }); return real(); };
  return { state, restore: () => { runtime.assertLocks = real; } };
}
const phaseIs = (f, phase) => f.intent().then(result => result.entry?.phase === phase);
async function until(condition, ms = 6000) {
  for (const deadline = Date.now() + ms; !await condition();) {
    if (Date.now() > deadline) return false;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  return true;
}

test("a failed cleanup is retried by its own timer with the production delays", { timeout: 30000 }, async t => {
  const f = await fixture(t); await f.switchTo(f.a); await f.switchTo(f.b); const { ctx, entry } = await f.intent();
  const native = await fs.readFile(f.file, "utf8"), busy = busyWriteStep(1);
  try { await assert.rejects(env.__test.cleanup(ctx, entry.generation, entry.writtenAt + 10001), /busy/); } finally { busy.restore(); }
  assert.equal((await f.intent()).entry.phase, "failed"); assert.equal(await fs.readFile(f.file, "utf8"), native);
  // No switch and no resume(): the first retry is due 2s after the failure.
  assert.equal(await until(() => phaseIs(f, "committed")), true, "the timer re-commits the failed intent");
  await env.__test.cleanup(ctx, entry.generation, entry.writtenAt + 10001);
  assert.equal((await f.intent()).entry.phase, "settled");
  assert.deepEqual((await f.read()).env, { UNMANAGED: "keep", ANTHROPIC_AUTH_TOKEN: "fixture-B" });
  assert.equal(await env.status(), null);
});

test("cleanup retries stop after the last delay and leave recovery to the next write or startup", { timeout: 30000 }, async t => {
  const f = await fixture(t); await f.switchTo(f.a); await f.switchTo(f.b); const { ctx, entry } = await f.intent();
  env.__test.stopTimer(ctx);
  const previous = env.__test.timings?.({ ttlMs: 40, retryDelays: [40, 40, 40, 40] }); t.after(() => { if (previous) env.__test.timings(previous); });
  const busy = busyWriteStep(Infinity);
  try {
    await assert.rejects(env.__test.cleanup(ctx, entry.generation, entry.writtenAt + 10001), /busy/);
    // One attempt per retry delay, plus the first one.
    await until(async () => busy.state.calls >= 5);
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.equal(busy.state.calls, 5);
    assert.equal((await f.intent()).entry.phase, "failed"); assert.equal((await env.status()).state, "needsReview");
  } finally { busy.restore(); }
  assert.equal((await f.read()).env.ANTHROPIC_BASE_URL, "");
  assert.equal(await until(() => phaseIs(f, "settled"), 1), false, "nothing else runs on its own");
  await env.resume();
  assert.equal(await until(() => phaseIs(f, "settled")), true, "startup recovery still finishes it");
  assert.equal((await f.read()).env.ANTHROPIC_BASE_URL, undefined);
});

test("a retry whose recovery commit fails is retried again, as is a failure before the write", { timeout: 30000 }, async t => {
  const f = await fixture(t); await f.switchTo(f.a); await f.switchTo(f.b); const { ctx, entry } = await f.intent();
  env.__test.stopTimer(ctx);
  const previous = env.__test.timings?.({ ttlMs: 40, retryDelays: [60, 60, 60, 60] }); t.after(() => { if (previous) env.__test.timings(previous); });
  // The provider list fails inside the first cleanup and again inside the first retry.
  const real = store.listProviders; let failures = 2;
  t.mock.method(store, "listProviders", async (...args) => { if (failures-- > 0) throw new Error("fixture: provider store is busy"); return real(...args); });
  await assert.rejects(env.__test.cleanup(ctx, entry.generation, entry.writtenAt + 10001), /provider store is busy/);
  assert.equal((await f.intent()).entry.phase, "failed");
  assert.equal(await until(() => phaseIs(f, "settled")), true, "cleanup finished without a switch or resume()");
  assert.ok(failures < 0, "both injected failures were consumed and a later attempt reached the store");
  assert.equal(await env.status(), null);
  assert.equal((await f.read()).env.ANTHROPIC_BASE_URL, undefined);
});

test("a pending retry yields to a later live write", { timeout: 30000 }, async t => {
  const f = await fixture(t); await f.switchTo(f.a); await f.switchTo(f.b); const old = await f.intent();
  env.__test.stopTimer(old.ctx);
  // The retry delay leaves room for the live write to commit first; it still
  // fires well inside the wait below if the old retry were not superseded.
  const previous = env.__test.timings?.({ ttlMs: 40, retryDelays: [300, 300, 300, 300] }); t.after(() => { if (previous) env.__test.timings(previous); });
  const busy = busyWriteStep(1);
  try { await assert.rejects(env.__test.cleanup(old.ctx, old.entry.generation, old.entry.writtenAt + 10001), /busy/); } finally { busy.restore(); }
  await f.switchTo(f.a);
  const raw = await fs.readFile(f.file, "utf8"), next = await f.intent();
  await new Promise(resolve => setTimeout(resolve, 700));
  assert.equal(await fs.readFile(f.file, "utf8"), raw);
  assert.equal((await f.intent()).entry?.generation, next.entry?.generation);
  assert.equal((await f.read()).env.ANTHROPIC_AUTH_TOKEN, "fixture-A"); assert.equal(await env.status(), null);
});

for (const changed of ["file", "receipt", "provider"]) {
  test(`a failed cleanup retry keeps the original ${changed} revision after an outside save`, async t => {
    const f = await fixture(t); await f.switchTo(f.a); await f.switchTo(f.b);
    const { ctx, entry } = await f.intent();
    env.__test.stopTimer(ctx);
    const busy = busyWriteStep(1);
    try { await assert.rejects(env.__test.cleanup(ctx, entry.generation, entry.writtenAt + 10001), /busy/); }
    finally { busy.restore(); }
    env.__test.stopTimer(ctx);
    const raw = await fs.readFile(f.file, "utf8");
    const receipts = path.join(ctx.root, "projection-receipts.json");
    if (changed === "file") {
      // Replacing a file with identical bytes still revokes our ownership.
      await fs.writeFile(f.file + ".outside", raw);
      await fs.rename(f.file + ".outside", f.file);
    } else if (changed === "receipt") {
      const doc = JSON.parse(await fs.readFile(receipts, "utf8"));
      doc.claude.appliedAt = "outside";
      await fs.writeFile(receipts, JSON.stringify(doc));
    } else {
      await store.updateProvider("claude", f.b.id, { notes: "outside" });
    }
    const before = await fs.readFile(receipts, "utf8");
    await env.resume({ generation: entry.generation });
    await env.__test.cleanup(ctx, entry.generation, entry.writtenAt + 10001);
    const latest = (await f.intent()).entry;
    assert.equal(latest.phase, "canceled");
    assert.equal(latest.reason, changed + "-changed");
    for (const field of ["revision", "receiptHash", "providerHash"]) assert.equal(latest[field], entry[field]);
    assert.equal(await fs.readFile(f.file, "utf8"), raw);
    assert.equal(await fs.readFile(receipts, "utf8"), before);
    assert.equal((await env.status()).state, "needsReview");
    await env.resume();
    assert.equal((await f.intent()).entry.phase, "canceled");
  });
}

test("restoring a native backup revokes a pending cleanup", async t => {
  const f = await fixture(t); await f.switchTo(f.a); const original = await fs.readFile(f.file, "utf8");
  const backup = await require("../src/lib/provider-switch/backup").createBackup("claude", f.file, { force: true });
  await f.switchTo(f.b); const { ctx, entry } = await f.intent();
  const result = await f.call("/api/provider-switch/backups/restore", { app: "claude", file: "settings", backup: path.basename(backup) });
  assert.equal(result.status, 200, JSON.stringify(result.data)); assert.equal(await fs.readFile(f.file, "utf8"), original);
  assert.equal((await env.__test.cleanup(ctx, entry.generation, entry.writtenAt + 10001)).state, "superseded");
  assert.equal(await fs.readFile(f.file, "utf8"), original);
});

test("malformed or redirected journals block switching without touching native bytes", async t => {
  const f = await fixture(t); await f.switchTo(f.a); const ctx = env.__test.context(), file = path.join(ctx.root, "claude-env-retractions.json"), original = await fs.readFile(f.file, "utf8");
  await fs.writeFile(file, "{", { mode: 0o600 });
  await assert.rejects(f.switchTo(f.b)); assert.equal(await fs.readFile(f.file, "utf8"), original);
  await fs.unlink(file); const outside = path.join(f.root, "outside-journal.json"); await fs.writeFile(outside, '{"version":1,"entries":{}}'); await fs.symlink(outside, file);
  await assert.rejects(f.switchTo(f.b), /private file|journal/); assert.equal(await fs.readFile(f.file, "utf8"), original);
  assert.equal(await fs.readFile(outside, "utf8"), '{"version":1,"entries":{}}');
});

test("readonly cleanup status never creates a fresh private or native directory", async t => {
  const f = await fixture(t); await fs.rm(path.join(f.root, ".aitool"), { recursive: true, force: true });
  await fs.rm(path.dirname(f.file), { recursive: true, force: true });
  assert.equal(await env.status(), null); assert.deepEqual(await fs.readdir(f.root), []);
});

test("two processes serialize switches and an old process cannot clean a newer token", async t => {
  const f = await fixture(t); await f.switchTo(f.a);
  const script = `const os = require('node:os'); os.homedir = () => process.argv[1];
    const scopes = require('./src/lib/provider-switch/config-environments');
    const api = require('./src/lib/provider-switch/api'), env = require('./src/lib/provider-switch/claude-env-retraction');
    scopes.withSelected(async () => { await api.switchProvider({ app:'claude', id:process.argv[2] });
      const ctx = env.__test.context(); env.__test.stopTimer(ctx); console.log(JSON.stringify(await env.__test.readJournal(ctx))); })
    .catch(error => { console.error(error.message); process.exitCode = 1; });`;
  const run = id => execute(process.execPath, ["-e", script, f.root, id], { cwd: path.resolve(__dirname, ".."), timeout: 30000 });
  await Promise.all([run(f.b.id), run(f.official.id)]); const old = await f.intent();
  const selected = await store.listProviders("claude"), live = await f.read();
  assert.ok([f.b.id, f.official.id].includes(selected.current));
  assert.equal(live.env.ANTHROPIC_AUTH_TOKEN, selected.current === f.b.id ? "fixture-B" : "");
  await run(f.a.id); const raw = await fs.readFile(f.file, "utf8");
  assert.equal((await env.__test.cleanup(old.ctx, old.entry.generation, old.entry.writtenAt + 10001)).state, "superseded");
  assert.equal(await fs.readFile(f.file, "utf8"), raw); assert.equal((await f.read()).env.ANTHROPIC_AUTH_TOKEN, "fixture-A");
});
