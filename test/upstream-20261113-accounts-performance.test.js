"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createManager, encode, decode } = require("../src/lib/provider-switch/agy-accounts");
const { readQuota, planOf } = require("../src/lib/provider-switch/agy-quota");
const { parseKimiTiers, parseKimiBooster } = require("../src/lib/kimi-usage");
const { buildSessionAnalytics, resolveSessionSidecarPath } = require("../src/lib/session-analytics");
const T = Date.UTC(2026, 10, 13);
async function home(t) { const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-1113-")); t.after(() => fs.rm(root, { recursive: true, force: true })); return root; }
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });
test("agy 1.5 unknown native login needs explicit capture; quota refresh and removal preserve live login", async t => {
  const root = await home(t);
  let raw = encode({ id_token_email: "a@example.test", token: { access_token: "native", refresh_token: "grant", expiry: "2026-01-01" } });
  let calls = 0, writes = 0;
  const login = { read: async () => raw, write: async value => { writes++; raw = value; } };
  const fetchImpl = async (url, options) => {
    calls++;
    if (String(url).includes("userinfo")) return response({ sub: "a", email: "a@example.test" });
    if (String(url).includes("/token")) return response({ access_token: "renewed", refresh_token: "rotated" });
    assert.match(String(url), /^https:\/\/daily-cloudcode-pa.googleapis.com\//);
    assert.equal(options.headers.Authorization, "Bearer renewed");
    return response(String(url).includes("loadCodeAssist") ? { currentTier: { id: "free-tier" }, cloudaicompanionProject: "project" } : { groups: [] });
  };
  const manager = createManager({ root, login, supported: true, fetchImpl, versionOf: async () => "1.5.5" });
  assert.deepEqual((await manager.status()).accounts, []); assert.equal(calls, 0);
  await manager.captureCurrent(); const original = raw;
  await manager.quota("a"); assert.equal(writes, 0); assert.equal(raw, original);
  assert.equal((await manager.status()).currentAccountId, "a");
  const stored = JSON.parse(await fs.readFile(path.join(root, "agy-accounts.json"), "utf8"));
  assert.equal(stored.accounts.a.credential.token.access_token, "renewed", "status must not undo saved refresh");
  await manager.remove("a"); assert.deepEqual((await manager.status()).accounts, []); assert.equal(raw, original);
  await manager.captureCurrent(); await manager.switchAccount("a"); assert.equal(decode(raw).id_token_email, "a@example.test");
});
test("agy capture rejects mismatched userinfo and changed native credentials", async t => {
  for (const changed of [false, true]) {
    const root = await home(t); let raw = encode({ id_token_email: "a@example.test", token: { access_token: "native", refresh_token: "grant" } });
    const manager = createManager({ root, supported: true, login: { read: async () => raw }, fetchImpl: async () => {
      if (changed) raw = "new login";
      return response({ sub: "a", email: changed ? "a@example.test" : "b@example.test" });
    } });
    await assert.rejects(manager.captureCurrent(), /changed|identified/);
  }
});
test("agy switched credentials survive subsequent saved refreshes, status reads and restarts", async t => {
  const root = await home(t);
  let now = T, generation = 0, writes = 0;
  let raw = encode({ id_token_email: "a@example.test", token: { access_token: "native", refresh_token: "grant-0", expiry: "2020-01-01" } });
  const options = { root, supported: true, now: () => now, versionOf: async () => "1.5.5",
    login: { read: async () => raw, write: async value => { writes++; raw = value; } },
    fetchImpl: async (url, init) => {
      if (String(url).includes("userinfo")) return response({ sub: "a", email: "a@example.test" });
      if (String(url).includes("/token")) {
        assert.equal(init.body.get("refresh_token"), `grant-${generation}`, "never reuse a rotated grant");
        generation++;
        return response({ access_token: `fresh-${generation}`, refresh_token: `grant-${generation}`, expires_in: 3600 });
      }
      assert.equal(init.headers.Authorization, `Bearer fresh-${generation}`);
      return response(String(url).includes("loadCodeAssist") ? { currentTier: { id: "free-tier" } } : { groups: [] });
    },
  };
  let manager = createManager(options);
  await manager.captureCurrent();
  await manager.quota("a");
  await manager.switchAccount("a");
  const switched = raw;
  // Restart before the next quota request: the association must be on disk.
  manager = createManager(options);
  for (let attempt = 0; attempt < 2; attempt++) {
    now += 3600000;
    await manager.quota("a");
    await manager.status(); await manager.status();
    const stored = JSON.parse(await fs.readFile(path.join(root, "agy-accounts.json"), "utf8"));
    assert.equal(stored.accounts.a.credential.token.refresh_token, `grant-${generation}`);
    assert.equal(raw, switched);
  }
  assert.equal(writes, 1, "quota and status never replace the live login");
  raw = encode({ ...decode(raw), token: { access_token: "native-change", refresh_token: "native-change", expiry: "2030-01-01" } });
  await manager.status();
  assert.equal(JSON.parse(await fs.readFile(path.join(root, "agy-accounts.json"), "utf8")).accounts.a.credential.token.access_token, "native-change", "real native changes are still captured");
});
test("agy project quota order, eligibility and one failed setup fallback", async () => {
  const calls = [];
  const result = await readQuota(async (method, body) => { calls.push({ method, body }); return { response: { ok: true, status: 200 }, body: method === "loadCodeAssist" ? { paidTier: { id: "g1-ultra-tier", name: "Google AI Ultra" }, cloudaicompanionProject: { id: "consumers" } } : { groups: [{ buckets: [{ remainingFraction: 0.5 }] }] } }; });
  assert.equal(result.plan, "Google AI Ultra 20x"); assert.deepEqual(calls[1].body, { project: "consumers" });
  assert.equal(planOf({ paidTier: { id: "g1-ultra-lite-tier", name: "Ultra" } }), "Ultra 5x");
  let count = 0;
  await assert.rejects(readQuota(async () => { count++; return { response: { ok: true, status: 200 }, body: { ineligibleTiers: [{ tierId: "free-tier", reasonMessage: "Unsupported location" }] } }; }), /Unsupported location/); assert.equal(count, 1);
  const fallback = await readQuota(async method => { if (method === "loadCodeAssist") throw new Error("temporary"); return { response: { ok: true }, body: { groups: [] } }; }); assert.deepEqual(fallback.groups, []);
});
test("Kimi booster is independent from subscription, validates units, and never substitutes amount for remaining", () => {
  const body = { usages: { limit_month_total: { used_ratio: 0.99 } }, booster_wallet: { balance: { type: "BOOSTER", unit: "UNIT_CURRENCY", amount: "10000000000", amountLeft: "2500000000" }, monthlyChargeLimit: { currency: "CNY" } } };
  assert.deepEqual(parseKimiBooster(body), { remaining: 25, unit: "CNY", isValid: true }); assert.equal(parseKimiTiers(body).length, 1);
  delete body.booster_wallet.balance.amountLeft; assert.equal(parseKimiBooster(body).remaining, 0);
  body.booster_wallet.balance.type = "GIFT"; assert.equal(parseKimiBooster(body), null);
  body.booster_wallet.balance.type = "BOOSTER"; body.booster_wallet.balance.unit = "TOKENS"; assert.equal(parseKimiBooster(body), null);
});
test("DSH timing rebuilds stale sidecars, filters retries, and preserves usage on two reads", async t => {
  const root = await home(t), dir = path.join(root, ".dsh/sessions/project/session"); await fs.mkdir(dir, { recursive: true });
  const event = (type, time, data) => ({ type, time: T + time, data });
  const message = (id, turn) => event("assistant/message", turn * 10000 + 4000, { turn, step: 1, message: { id, source: { model: "deepseek/test" } }, usage: { inputTokens: 100, outputTokens: 300 }, stream: [{ type: "text-chunks", time0: T + turn * 10000 + 200, texts: ["", "PRIVATE"], dt: [100] }, { type: "chunk", time: T + turn * 10000 + 4000, chunk: { type: "finish", reason: { kind: "stop" } } }] });
  const rows = [{ type: "session", id: "session", createdAt: T, cwd: root }, event("user/message", 0, { id: "u", source: { kind: "user" }, content: [{ type: "text", text: "PRIVATE" }] }), event("step/start", 10000, { turn: 1, step: 1 }), message("ok", 1), event("step/start", 20000, { turn: 2, step: 1 }), event("assistant/chunk", 21000, { turn: 2, step: 1, chunk: { type: "finish", reason: { kind: "error" } } }), message("retry", 2)];
  const file = path.join(dir, "session.v4.jsonl"); await fs.writeFile(file, rows.map(JSON.stringify).join("\n") + "\n");
  const first = await buildSessionAnalytics({ home: root, force: true }); assert.equal(first[0].performance.estimated_request_count, 1); assert.equal(first[0].performance.first_response_ms, 300); assert.equal(first[0].total_tokens, 800);
  const sidecar = resolveSessionSidecarPath(root), meta = JSON.parse(await fs.readFile(sidecar + ".meta.json", "utf8")); meta.version = 31; await fs.writeFile(sidecar + ".meta.json", JSON.stringify(meta));
  const second = await buildSessionAnalytics({ home: root, recheck: true }); assert.deepEqual(second[0].performance, first[0].performance); assert.equal(second[0].total_tokens, 800);
  const warm = await buildSessionAnalytics({ home: root }); assert.deepEqual(warm[0].performance, first[0].performance); assert.equal((await fs.readFile(sidecar, "utf8")).includes("PRIVATE"), false);
});
