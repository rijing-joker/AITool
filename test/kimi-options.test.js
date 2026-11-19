"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path");
const kimi = require("../src/lib/provider-switch/kimi"), options = require("../src/lib/provider-switch/kimi-options");
function doc() {
  return { default_model: "main", providers: { relay: { type: "openai", api_key: "never-return-this" }, official: { type: "kimi", oauth: { key: "oauth/fixture" } } },
    models: { main: { provider: "relay", model: "main", capabilities: ["thinking"], support_efforts: ["medium", "high"], off_effort: "none" }, worker: { provider: "official", model: "worker", capabilities: ["thinking"], support_efforts: ["high"], overrides: { support_efforts: ["medium", "high"] } } },
    thinking: { enabled: true, effort: "medium", keep: "native" }, secondary_model: { model: "worker", default_effort: "high", future: 42 }, future: { retain: true } };
}
const config = () => ({ thinking: { enabled: true, effort: "high" }, secondary: { defaultModel: "worker", models: { main: "main purpose", worker: "review purpose" }, defaultEffort: "medium" } });
async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-kimi-options-"));
  t.mock.method(os, "homedir", () => root);
  const file = path.join(root, ".kimi-code/config.toml");
  await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, kimi.serializeDocument(doc()), { mode: 0o600 });
  t.after(() => fs.rm(root, { recursive: true, force: true })); return file;
}
test("runtime edits retain native fields, official credentials and disabled effort; inheritance removes owned fields", () => {
  const before = doc(), next = options.project(before, config());
  assert.deepEqual(next.providers, before.providers); assert.deepEqual(next.models, before.models); assert.deepEqual(next.future, before.future);
  assert.equal(next.thinking.keep, "native"); assert.equal(next.secondary_model.future, 42); assert.equal(next.secondary_model.model, undefined);
  const disabled = options.project(next, { ...config(), thinking: { enabled: false, effort: "custom-retained" } });
  assert.equal(disabled.thinking.effort, "custom-retained");
  assert.throws(() => options.project(disabled, { ...config(), thinking: { enabled: true, effort: "custom-retained" } }), /MAIN_EFFORT/);
  const inherited = options.project(next, { thinking: { enabled: null, effort: null }, secondary: { defaultModel: null, models: null, defaultEffort: null } });
  assert.deepEqual(inherited.thinking, { keep: "native" }); assert.deepEqual(inherited.secondary_model, { future: 42 });
  assert.deepEqual(before, doc());
});
test("pool/default and main thinking capability reject invalid drafts before mutation", () => {
  assert.throws(() => options.project(doc(), { ...config(), secondary: { ...config().secondary, defaultModel: "missing" } }), /must belong/);
  assert.throws(() => options.project(doc(), { ...config(), secondary: { ...config().secondary, models: {} } }), /must belong/);
  const always = doc(); always.models.main.overrides = { capabilities: ["always_thinking"] };
  assert.throws(() => options.project(always, { ...config(), thinking: { enabled: false, effort: "medium" } }), /CANNOT_DISABLE/);
  const noOff = doc(); delete noOff.models.main.off_effort;
  assert.throws(() => options.project(noOff, { ...config(), thinking: { enabled: false, effort: "medium" } }), /CANNOT_DISABLE/);
  assert.throws(() => options.project(doc(), { ...config(), thinking: { enabled: true, effort: "maximum" } }), /MAIN_EFFORT/);
  const bad = config(); bad.secondary.models.worker = 123; assert.throws(() => options.project(doc(), bad), /SHAPE/);
});
test("save is revision checked, credential free and preserves a private recovery copy", async t => {
  const file = await setup(t), before = await fs.readFile(file, "utf8"), state = await options.read(file);
  assert.ok(!JSON.stringify(state).includes("never-return-this")); assert.ok(!JSON.stringify(state).includes("oauth/fixture"));
  const result = await options.save(config(), state.revision, file);
  assert.notEqual(result.revision, state.revision); assert.equal(result.config.secondary.models.worker, "review purpose");
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  const recoveryRoot = path.join(rootOf(file), ".aitool/provider-switch/native-recovery");
  const recovery = (await fs.readdir(recoveryRoot))[0];
  assert.equal(await fs.readFile(path.join(recoveryRoot, recovery, "0.bak"), "utf8"), before);
  await assert.rejects(options.save(config(), state.revision, file), error => error.status === 409);
});
function rootOf(file) { return path.dirname(path.dirname(file)); }
test("same-byte native rewrite and equal text in another environment invalidate snapshots", async t => {
  const file = await setup(t), state = await options.read(file), bytes = await fs.readFile(file);
  // Some filesystems use coarse current-time ticks even with nanosecond stats.
  // Establish an observable rewrite; the content and rejection stay identical.
  await new Promise(resolve => setTimeout(resolve, 20));
  await fs.writeFile(file, bytes); await assert.rejects(options.save(config(), state.revision, file), /CONFLICT/);
  const other = path.join(rootOf(file), "other/config.toml"); await fs.mkdir(path.dirname(other)); await fs.writeFile(other, bytes);
  await assert.rejects(options.save(config(), state.revision, other), /CONFLICT/);
  await fs.rm(other); await fs.symlink(file, other); await assert.rejects(options.read(other), /private file/);
});
test("environment controlled thinking refuses edits and does not return its raw value", async t => {
  const file = await setup(t), prior = process.env.KIMI_MODEL_THINKING_EFFORT;
  process.env.KIMI_MODEL_THINKING_EFFORT = "secret-looking-invalid-value";
  t.after(() => { if (prior === undefined) delete process.env.KIMI_MODEL_THINKING_EFFORT; else process.env.KIMI_MODEL_THINKING_EFFORT = prior; });
  const state = await options.read(file); assert.equal(state.environmentControlled, true); assert.ok(!JSON.stringify(state).includes("secret-looking"));
  await assert.rejects(options.save(config(), state.revision, file), /ENVIRONMENT/);
});
test("runtime API authenticates reads and keeps native bytes on a stale revision", async t => {
  const file = await setup(t), prior = process.env.KIMI_CODE_HOME;
  process.env.KIMI_CODE_HOME = path.dirname(file);
  t.after(() => { if (prior === undefined) delete process.env.KIMI_CODE_HOME; else process.env.KIMI_CODE_HOME = prior; });
  const { Readable } = require("node:stream"), { handleProviderSwitchApiRequest } = require("../src/lib/provider-switch/api");
  const request = async (method, authorized, body) => {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(req, { method, headers: {}, url: "/api/provider-switch/kimi/runtime-options" });
    const res = { writeHead(status) { this.status = status; }, end(raw) { this.body = JSON.parse(raw); } };
    await handleProviderSwitchApiRequest(req, res, new URL(req.url, "http://localhost"), { isAuthorizedLocalMutation: () => authorized }); return res;
  };
  assert.equal((await request("GET", false)).status, 401);
  const state = await request("GET", true); assert.equal(state.status, 200); assert.ok(!JSON.stringify(state.body).includes("never-return-this"));
  const bytes = await fs.readFile(file, "utf8");
  const failed = await request("PUT", true, { revision: "stale", config: config() });
  assert.equal(failed.status, 409); assert.equal(await fs.readFile(file, "utf8"), bytes);
  const saved = await request("PUT", true, { revision: state.body.revision, config: config() });
  assert.equal(saved.status, 200); assert.equal(saved.body.config.secondary.models.worker, "review purpose");
});
