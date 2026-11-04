"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const wait = async predicate => { for (let n = 0; n < 100; n++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); } throw new Error("Fixture timeout"); };
async function root(t) { const directory = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-1031-ext-")); t.after(() => fs.rm(directory, { recursive: true, force: true })); return directory; }
test("fingerprint status has no network side effects, explicit sampling keeps credentials out of local evidence and supports cancellation", async t => {
  const directory = await root(t), key = "fixture-client-key", calls = [], options = [], config = { access: { "api-keys": [key] } };
  let stall = false;
  const controller = require("../src/lib/proxy/fingerprint").createController({ root: path.join(directory, "fingerprint"), settings: { readConfig: () => config, getServerPort: () => 12345 }, fetchImpl: async (url, input) => { calls.push({ url, input }); return { ok: true, json: async () => ({ data: [{ id: "test-model" }] }) }; }, loadDetector: async input => { options.push(input); return { builtAt: "2026-10-31", detect: async (config, context) => { assert.equal(config.apiKey, key); if (stall) { await new Promise(resolve => context.signal.addEventListener("abort", resolve, { once: true })); return { samples: [], analysis: null, error: "cancelled" }; } const samples = Array.from({ length: 3 }, () => ({ state: "complete", text: "1 2 3", response_model: "same-model" })); samples.forEach((row, index) => context.onSample(index, row)); return { samples, analysis: { results: [{ model: "candidate", probability: 0.8 }] }, error: null }; } }; } });
  assert.equal((await controller.status()).jobs.length, 0); assert.equal(calls.length, 0); assert.equal(options.length, 0);
  const started = await controller.start({ model: "test-model" }); await wait(async () => !(await controller.status()).running); const state = await controller.status(); assert.equal(state.jobs[0].id, started.job.id); assert.equal(state.jobs[0].state, "complete"); assert.ok(state.jobs[0].reference.sha256); assert.equal(JSON.stringify(state.jobs).includes(key), false); assert.equal(options[0].apiKey, undefined); assert.equal(options[0].ttl, Infinity); assert.equal(calls.every(row => new URL(row.url).hostname === "127.0.0.1"), true);
  stall = true; const another = await controller.start({ model: "test-model" }); await wait(async () => (await controller.status()).jobs[0].state === "running"); await controller.cancel(another.job.id); await wait(async () => !(await controller.status()).running); assert.equal((await controller.status()).jobs[0].state, "cancelled"); assert.equal((await controller.status()).jobs[0].analysis, null);
});
test("fingerprint sanitizes live samples, nested scores and vendor errors before status, persistence and export", async t => {
  const directory = await root(t), key = "fixture-sensitive-client-key";
  let finish;
  const controller = require("../src/lib/proxy/fingerprint").createController({
    root: path.join(directory, "fingerprint"),
    settings: { readConfig: () => ({ access: { "api-keys": [key] } }), getServerPort: () => 12345 },
    fetchImpl: async () => ({ ok: true, json: async () => ({ data: [{ id: "test-model" }] }) }),
    loadDetector: async () => ({ builtAt: "2026-10-31", detect: async (_config, context) => {
      const sample = { state: "failed", text: `1 2 3 ${key}`, raw_text: key, response_model: "test-model", error: `vendor echoed ${key}`, headers: { Authorization: key } };
      context.onSample(0, sample);
      await new Promise(resolve => { finish = resolve; });
      return { samples: [sample], analysis: { results: [{ model: "candidate", probability: 0.8, detail: { message: key } }] }, error: `refused ${key}` };
    } })
  });
  await controller.start({ model: "test-model" }); await wait(() => Boolean(finish));
  const live = (await controller.status()).jobs;
  assert.equal(JSON.stringify(live).includes(key), false);
  assert.equal(live[0].samples[0].headers, undefined);
  finish(); await wait(async () => !(await controller.status()).running);
  const exported = JSON.stringify((await controller.status()).jobs);
  assert.equal(exported.includes(key), false); assert.match(exported, /redacted/);
  assert.equal((await fs.readFile(path.join(directory, "fingerprint", "jobs.json"), "utf8")).includes(key), false);
});
test("fingerprint evidence evicts old jobs to keep its persisted byte bound readable after restart", async t => {
  const directory = await root(t), evidence = require("../src/lib/proxy/fingerprint/evidence");
  const sanitized = evidence.sanitizeEvidence(["secret"]).sample({ state: "complete", text: "界".repeat(100000), raw_text: "secret", unrecognized: "body" });
  assert.ok(Buffer.byteLength(sanitized.text) <= 65536); assert.equal(sanitized.unrecognized, undefined);
  const jobs = Array.from({ length: 20 }, (_, index) => ({ id: `job-${index}`, state: "complete", samples: Array.from({ length: 3 }, () => ({ ...sanitized, raw_text: sanitized.text })) }));
  // JSON escaping can expand a bounded sample; apply the cap to bytes on disk.
  for (const job of jobs) job.samples[0].text = "\u0000".repeat(65536);
  const content = evidence.serializeJobs(jobs); assert.ok(Buffer.byteLength(content) <= evidence.STORE_BYTES); assert.ok(jobs.length < 20); assert.equal(jobs[0].id, "job-0");
  await fs.mkdir(path.join(directory, "fingerprint")); await fs.writeFile(path.join(directory, "fingerprint", "jobs.json"), content);
  const restarted = require("../src/lib/proxy/fingerprint").createController({ root: path.join(directory, "fingerprint"), settings: { readConfig: () => ({ access: { "api-keys": [] } }) } });
  assert.equal((await restarted.status()).jobs.length, jobs.length);
});
test("WorkBuddy measured windows include cache reads, share paid/free siblings and keep enterprise/account identities separate", async t => {
  const directory = await root(t), limits = require("../src/lib/proxy/extensions/workbuddy-free-limits"), account = { uid: "fixture", enterpriseId: "one" }, at = Date.parse("2026-10-20T11:47:41Z");
  await limits.update("workbuddy-ai", account, limits.MODELS[0], { at, usage: { prompt_tokens: 900, prompt_tokens_details: { cached_tokens: 800 }, completion_tokens: 100 } }, { root: directory }); await limits.update("workbuddy-ai", account, limits.MODELS[1], { at: at + 3600000, usage: { prompt_tokens: 20, completion_tokens: 30 } }, { root: directory });
  let windows = await limits.windows("workbuddy-ai", account, { root: directory, nowMs: at + 7200000 }); assert.equal(windows[0].usedTokens, 1050); assert.equal(windows[0].resetAt, "2026-10-21T11:47:41.000Z"); assert.equal(windows[0].source, "local-estimate"); assert.deepEqual(await limits.windows("workbuddy-ai", { ...account, enterpriseId: "two" }, { root: directory, nowMs: at }), []);
  const reset = limits.resetFromRefusal("usage exceeds frequency limit; reset at 2026-10-21 19:47:41 UTC+8"); assert.equal(reset, at + 86400000); assert.equal(limits.resetFromRefusal("reset at 2026-10-21 19:47:41"), null); assert.equal(limits.resetFromRefusal("reset at 2026-02-31 19:47:41 UTC+8"), null);
  await limits.update("workbuddy-ai", account, limits.MODELS[1], { at: at + 7200000, refused: true, refusedReset: reset }, { root: directory }); windows = await limits.windows("workbuddy-ai", account, { root: directory, nowMs: at + 7200000 }); assert.equal(windows[0].refused, true); assert.equal(windows[0].source, "vendor-refusal"); assert.deepEqual(await limits.windows("workbuddy-ai", account, { root: directory, nowMs: reset }), []);
});
test("activity states use explicit native facts and never return prompt or tool arguments", async () => {
  const activity = require("../src/lib/session-activity"); assert.deepEqual(activity.phaseFromRows([{ type: "event_msg", payload: { type: "turn_aborted", message: "secret prompt" } }]), { phase: "stopped", tool: null }); assert.deepEqual(activity.phaseFromRows([{ type: "response_item", payload: { type: "function_call", name: "exec_command", arguments: "secret argument" } }]), { phase: "tool", tool: "exec_command" }); assert.equal(activity.phaseFromRows([{ type: "assistant", message: { stop_reason: "end_turn", content: [{ type: "text", text: "secret response" }] } }]).phase, "completed");
});

test("activity scan reads root-clamped native files and never emits transcript bodies", async t => {
  const directory = await root(t), sessions = require("../src/lib/sessions"), activity = require("../src/lib/session-activity");
  const native = path.join(directory, ".claude", "projects", "fixture"); await fs.mkdir(native, { recursive: true });
  const file = path.join(native, "fixture-session.jsonl"), now = Date.now();
  await fs.writeFile(file, [
    { type: "user", sessionId: "fixture-session", cwd: "/fixture-project", timestamp: new Date(now).toISOString(), message: { role: "user", content: "private-question" } },
    { type: "assistant", sessionId: "fixture-session", timestamp: new Date(now).toISOString(), message: { role: "assistant", content: [{ type: "tool_use", name: "Read", input: { path: "private-argument" } }] } }
  ].map(JSON.stringify).join("\n") + "\n");
  const value = await activity.scan({ home: directory, env: { HOME: directory }, nowMs: now });
  assert.equal(value.sessions[0].phase, "tool"); assert.equal(value.sessions[0].tool, "Read"); assert.equal(value.sessions[0].stale, false);
  assert.equal(JSON.stringify(value).includes("private-question"), false); assert.equal(JSON.stringify(value).includes("private-argument"), false);
  const stale = await activity.scan({ home: directory, env: { HOME: directory }, nowMs: now + 600000 }); assert.equal(stale.sessions[0].stale, true); assert.equal(stale.sessions[0].phase, "tool");
  const outside = path.join(directory, "outside.jsonl"); await fs.writeFile(outside, "{}\n");
  await assert.rejects(sessions.readSessionActivity({ app: "claude", sourcePath: outside, home: directory }), /outside|Invalid|root|allowed/i);
  const large = path.join(native, "large.jsonl"); await fs.writeFile(large, JSON.stringify({ ignored: "x".repeat(70000) }) + "\n" + JSON.stringify({ type: "event_msg", payload: { type: "turn_aborted" } }) + "\n");
  assert.equal(activity.phaseFromRows((await sessions.readSessionActivity({ app: "claude", sourcePath: large, home: directory })).rows).phase, "stopped");
});
test("WorkBuddy stream observation preserves SSE bytes and dated refusals do not retain bodies", async t => {
  const { Readable } = require("node:stream"), limits = require("../src/lib/proxy/extensions/workbuddy-free-limits"), directory = await root(t), account = { uid: "stream-account" };
  const original = 'data: {"choices":[]}\n\ndata: {"usage":{"prompt_tokens":100,"completion_tokens":20}}\n\ndata: [DONE]\n\n';
  const chunks = []; const tap = limits.usageTap(usage => limits.update("workbuddy-ai", account, limits.MODELS[0], { usage }, { root: directory }));
  Readable.from([original.slice(0, 51), original.slice(51)]).pipe(tap); for await (const chunk of tap) chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).toString(), original); assert.equal((await limits.windows("workbuddy-ai", account, { root: directory }))[0].usedTokens, 120);
  const text = "secret-body; reset at " + new Date(Date.now() + 3600000).toISOString().slice(0, 19).replace("T", " ") + " UTC+0";
  await limits.refusal("workbuddy-ai", account, limits.MODELS[0], Readable.from([Buffer.from(text)]), { root: directory });
  const files = await fs.readdir(directory); for (const file of files.filter(name => name.startsWith("free-window"))) assert.equal((await fs.readFile(path.join(directory, file), "utf8")).includes("secret-body"), false);
  assert.equal((await limits.windows("workbuddy-ai", account, { root: directory }))[0].source, "vendor-refusal");
});

test("an undated WorkBuddy refusal exposes no invented reset or estimated allowance", async t => {
  const directory = await root(t), limits = require("../src/lib/proxy/extensions/workbuddy-free-limits"), account = { uid: "undated" };
  await limits.update("workbuddy-ai", account, limits.MODELS[0], { refused: true }, { root: directory });
  const window = (await limits.windows("workbuddy-ai", account, { root: directory }))[0];
  assert.equal(window.source, "vendor-refusal-unknown"); assert.equal(window.resetAt, null); assert.equal(window.estimatedCap, null); assert.equal(window.observations, 0);
});
