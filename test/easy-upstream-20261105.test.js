"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fields = require("../src/lib/proxy/config-fields");
const { parseZhipu } = require("../src/lib/provider-switch/plan-quota");
const { withAttachments, toNative } = require("../src/lib/provider-switch/opencode-provider");
test("native config paths take precedence and sparse migration retains unrelated settings", () => {
  const doc = { "proxy-url": "http://old:8080", requests: { "proxy-url": "direct", passthrough: true }, debug: true, custom: { value: 4 } };
  assert.equal(fields.readFields(doc)["requests.proxy-url"], "direct");
  const next = fields.applyPatch(doc, { "proxy-url": "socks5://127.0.0.1:1080", debug: false, "routing.session-affinity-ttl": "1h30m" });
  assert.equal(next.requests["proxy-url"], "socks5://127.0.0.1:1080");
  assert.equal(next.observability.logs.debug, false);
  assert.equal(next["proxy-url"], undefined); assert.equal(next.debug, undefined);
  assert.deepEqual(next.custom, doc.custom); assert.equal(doc.debug, true);
  assert.throws(() => fields.applyPatch(doc, { debug: true, "observability.logs.debug": false }), /Invalid/);
});
test("config values fail atomically for duration, type, bounds and unknown paths", () => {
  for (const value of ["3", "0h", "-1h", "1d", "1h x", "999999999999h", "0.1ns"]) assert.equal(fields.validDuration(value), false, value);
  for (const value of ["1h30m", "30m", ".5s", "1ns"]) assert.equal(fields.validDuration(value), true, value);
  for (const value of ["0", "0s", "none", "unlimited", "disabled", "off", "never"]) {
    assert.equal(fields.applyPatch({}, { "upstream.codex.stream-bootstrap-timeout": value }).upstream.codex["stream-bootstrap-timeout"], value);
    assert.throws(() => fields.applyPatch({}, { "routing.session-affinity-ttl": value }), /Invalid/);
  }
  for (const patch of [{ "routing.session-affinity-ttl": "3" }, { "requests.streaming.bootstrap-retries": "2" }, { "server.port": 65536 }, { unknown: true }, { debug: 1 }]) assert.throws(() => fields.applyPatch({}, patch), /Invalid/);
  assert.throws(() => fields.applyPatch([], {}), /Invalid/);
});
test("Z.ai numeric strings, count precedence, team week and unknown windows", () => {
  const result = parseZhipu({ code: "200", data: { limits: [
    { type: "TOKENS_LIMIT", unit: "6", usage: "100", currentValue: "20", remaining: "80", percentage: 90 },
    { type: "TOKENS_LIMIT", unit: "3", number: "5", percentage: "60" },
    { type: "CREDIT_LIMIT", unit: "3", number: 24, percentage: 10 },
    { type: "TIME_LIMIT", usage: 10, currentValue: 2, percentage: 90 },
  ] } });
  assert.equal(result.tiers.find(row => row.id === "weekly").usedPercent, 20);
  assert.equal(result.tiers.find(row => row.id === "five_hour").usedPercent, 60);
  assert.equal(result.tiers.find(row => row.id === "mcp").usedPercent, 20);
  assert.ok(result.tiers.some(row => row.id.startsWith("unknown_")));
  assert.throws(() => parseZhipu({ code: 500, data: { limits: [] } }), /failed/);
  assert.throws(() => parseZhipu({ limits: [{ type: "TOKENS_LIMIT", percentage: true }] }), /Unrecognized/);
});
test("OpenCode attachments derive only declared inputs and preserve native overrides", () => {
  const entry = { npm: "@ai-sdk/openai-compatible", models: { image: { modalities: { input: ["text", "image"] } }, text: {}, off: { attachment: false, modalities: { input: ["image"] } }, explicit: { capabilities: { tools: false, input: { image: false } }, modalities: { input: ["image"] } } } };
  const projected = withAttachments(entry);
  assert.equal(projected.models.image.attachment, true); assert.equal(projected.models.text.attachment, undefined); assert.equal(projected.models.off.attachment, false);
  assert.equal(entry.models.image.attachment, undefined);
  const native = toNative(projected); assert.equal(native.models.image.attachment, undefined);
  assert.equal(native.models.explicit.capabilities.tools, false); assert.equal(native.models.explicit.capabilities.input.image, false);
});
test("quota cache isolates keys and invalidates pending writes", async () => {
  const { queryProviderQuota, clearQuotaCache } = require("../src/lib/provider-switch/quota");
  clearQuotaCache(); let count = 0;
  const provider = key => ({ id: "same", settingsConfig: { env: { ANTHROPIC_BASE_URL: "https://dev.bigmodel.cn/api/paas/v4", ANTHROPIC_AUTH_TOKEN: key } } });
  const fetchImpl = async () => { count++; return { ok: true, status: 200, json: async () => ({ data: { limits: [{ type: "TOKENS_LIMIT", unit: "6", percentage: count }] } }) }; };
  assert.equal((await queryProviderQuota({ app: "claude", provider: provider("one"), fetchImpl })).tiers[0].used_percent, 1);
  assert.equal((await queryProviderQuota({ app: "claude", provider: provider("two"), fetchImpl })).tiers[0].used_percent, 2);
  assert.equal((await queryProviderQuota({ app: "claude", provider: provider("one"), fetchImpl })).cached, true);
});
