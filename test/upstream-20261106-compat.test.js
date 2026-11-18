"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const { withCurrentScopedLimitsCache } = require("../src/lib/scoped-limits-cache");
const opencode = require("../src/lib/provider-switch/opencode-provider");
const dsh = require("../src/lib/provider-switch/dsh");

for (const provider of ["gemini", "kiro", "copilot", "devin"]) test(`${provider} fallback preserves freshness, expires windows and rejects account replacement`, async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-quota-scope-"));
  try {
    let identity = "account-a", nowMs = Date.now();
    const options = () => ({ home, provider, nowMs, readScope: () => identity });
    const live = { configured: true, error: null, plan_name: "Pro", primary_window: { used_percent: 42, reset_at: new Date(nowMs + 10000).toISOString() } };
    await withCurrentScopedLimitsCache(options(), async () => live);
    const cached = await withCurrentScopedLimitsCache(options(), async () => ({ configured: true, error: "HTTP 503", otel_enabled: true }));
    assert.equal(cached.primary_window.used_percent, 42);
    assert.equal(cached.stale, true);
    assert.equal(cached.otel_enabled, true);
    const raw = await fs.readFile(path.join(home, ".tokentracker/tracker", `${provider}-scoped-limits.json`), "utf8");
    assert.ok(!raw.includes(identity));
    identity = "account-b";
    assert.equal((await withCurrentScopedLimitsCache(options(), async () => ({ configured: true, error: "HTTP 503" }))).primary_window, undefined);
    identity = "account-a";
    nowMs += 11000;
    assert.equal((await withCurrentScopedLimitsCache(options(), async () => ({ configured: true, error: "timeout" }))).primary_window, undefined);
    nowMs -= 11000;
    const rejected = await withCurrentScopedLimitsCache(options(), async () => ({ configured: true, error: "token rejected", auth_error: true }));
    assert.equal(rejected.auth_error, true);
    assert.equal(rejected.primary_window, undefined);
    assert.equal((await withCurrentScopedLimitsCache(options(), async () => ({ configured: true, error: "timeout" }))).primary_window, undefined);
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});

test("an in-flight response cannot seed another credential's cache", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-quota-flight-"));
  try {
    let identity = "a";
    const result = await withCurrentScopedLimitsCache({ home, provider: "gemini", readScope: () => identity }, async () => {
      identity = "b";
      return { configured: true, error: null, primary_window: { used_percent: 20 } };
    });
    assert.match(result.error, /credentials changed/);
    await assert.rejects(fs.access(path.join(home, ".tokentracker/tracker/gemini-scoped-limits.json")));
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});

for (const status of [302, 400, 401, 403, 404, 422, 408, 429, 500, 503]) test(`quota fallback classifies HTTP ${status} before using a last-good snapshot`, async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-quota-status-"));
  try {
    const options = { home, provider: "devin", readScope: () => "account-a" };
    await withCurrentScopedLimitsCache(options, async () => ({ configured: true, error: null,
      primary_window: { used_percent: 42, reset_at: new Date(Date.now() + 86400000).toISOString() } }));
    const result = await withCurrentScopedLimitsCache(options, async () => {
      throw Object.assign(new Error("Quota request rejected"), { statusCode: status });
    });
    assert.equal(result.status_code, status, "HTTP classification must survive error normalization");
    if (status === 408 || status === 429 || status >= 500) {
      assert.equal(result.error, null);
      assert.equal(result.stale, true);
      assert.equal(result.primary_window.used_percent, 42);
    } else {
      assert.equal(result.error, "Quota request rejected");
      assert.equal(result.primary_window, undefined);
      assert.equal(result.cached, undefined);
      if (status === 401 || status === 403) await assert.rejects(fs.access(path.join(home, ".tokentracker/tracker/devin-scoped-limits.json")));
    }
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});

test("handled HTTP rejections and malformed responses cannot be masked by quota fallback", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-quota-persistent-"));
  try {
    const options = { home, provider: "gemini", readScope: () => "account-a" };
    await withCurrentScopedLimitsCache(options, async () => ({ configured: true, error: null,
      primary_window: { used_percent: 42, reset_at: new Date(Date.now() + 86400000).toISOString() } }));
    for (const error of ["Gemini API error: HTTP 400", "Devin quota response was not JSON.", "Invalid quota payload"]) {
      const result = await withCurrentScopedLimitsCache(options, async () => ({ configured: true, error }));
      assert.equal(result.error, error);
      assert.equal(result.primary_window, undefined);
    }
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});

test("OpenCode cache key converts to its native compatibility field and keeps an explicit false", () => {
  const entry = { npm: "@ai-sdk/openai-compatible", options: { baseURL: "http://localhost/v1", setCacheKey: true } };
  const native = opencode.toNative(entry);
  assert.equal(native.compatibility.supportsPromptCacheKey, true);
  assert.equal(native.settings.setCacheKey, undefined);
  assert.equal(opencode.toNative({ ...entry, compatibility: { supportsPromptCacheKey: false } }).compatibility.supportsPromptCacheKey, false);
  assert.equal(entry.options.setCacheKey, true);
});

test("DSH restores headless stored credentials once and preserves explicit native choices", () => {
  const credentials = "version: 1\nrefs: {}\n";
  const provider = { providers: { fixture: { apiKey: "fixture-key" } } };
  const result = dsh.stage("[]\n", credentials, provider, null, { headless: true });
  assert.match(result.profileText, /id: credentials\n\s+disabled: false/);
  const again = dsh.stage(result.profileText, result.credentialsText, provider, null, { headless: true });
  assert.equal((again.profileText.match(/id: credentials/g) || []).length, 1);
  const explicit = dsh.stage("- id: credentials\n  disabled: true\n", credentials, provider, null, { headless: true });
  assert.match(explicit.profileText, /disabled: true/);
  assert.ok(!dsh.stage("[]\n", credentials, provider, null).profileText.includes("id: credentials"));
});

test("MCP command paths resolve per host without changing source references or writing credentials", () => {
  const refs = require("../src/lib/provider-switch/mcp-envrefs");
  const spec = { command: "$HOME/bin/server", args: ["~/config"], env: { TOKEN: "${TOKEN}" } };
  for (const app of ["claude", "codex", "gemini", "pi", "hermes", "dsh"]) {
    const native = refs.projectReferences(app, spec);
    assert.ok(path.isAbsolute(native.command));
    assert.ok(path.isAbsolute(native.args[0]));
    assert.ok(!JSON.stringify(native).includes("fixture-secret"));
  }
  const runtime = refs.resolveReferences(spec, { HOME: "/synthetic-home", TOKEN: "fixture-secret" });
  assert.equal(runtime.command, "/synthetic-home/bin/server");
  assert.equal(runtime.env.TOKEN, "fixture-secret");
  assert.equal(spec.command, "$HOME/bin/server");
  assert.throws(() => refs.projectReferences("codex", { command: "server", args: ["${TOKEN}"] }), /cannot interpolate/);
});

test("percent USERPROFILE expands only in MCP commands and arguments", () => {
  const refs = require("../src/lib/provider-switch/mcp-envrefs");
  const spec = { command: "%USERPROFILE%\\bin\\server", args: ["%UserProfile%/config", "%OTHER%", "$USERPROFILE/a", "~/b", "${USERPROFILE}/c"], env: { LITERAL: "%USERPROFILE%", TOKEN: "${TOKEN}" } };
  const runtime = refs.resolveReferences(spec, { HOME: "/fixture home/$literal", USERPROFILE: "/other-home", TOKEN: "fixture-secret" });
  assert.equal(runtime.command, "/fixture home/$literal\\bin\\server");
  assert.deepEqual(runtime.args, ["/fixture home/$literal/config", "%OTHER%", "/fixture home/$literal/a", "/fixture home/$literal/b", "/fixture home/$literal/c"]);
  assert.equal(runtime.env.LITERAL, "%USERPROFILE%");
  assert.equal(spec.command, "%USERPROFILE%\\bin\\server");
  const native = refs.projectReferences("codex", { command: "%USERPROFILE%/bin/server", args: ["~\\config"] });
  assert.ok(!native.command.includes("%USERPROFILE%"));
  assert.ok(!native.args[0].startsWith("~"));
});
