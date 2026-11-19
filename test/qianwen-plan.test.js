"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), crypto = require("node:crypto");
const plan = require("../src/lib/qianwen-plan");
const usage = () => ({ data: { success: true, DataV2: { data: { data: { per1MonthPercentage: "0.35", per1MonthResetTime: "2026-12-01 00:00:00", per1WeekPercentage: 0, per1WeekResetTime: 1795824000000 } } } } });
test("Qwen console fractions, native reset timezone and independent windows stay exact", () => {
  const result = plan.parseUsage(usage()); assert.equal(result.tiers[0].id, "weekly"); assert.equal(result.tiers[0].usedPercent, 0); assert.equal(result.tiers[1].usedPercent, 35); assert.equal(result.tiers[1].resetsAt, "2026-11-30T16:00:00.000Z"); assert.equal(result.tiers[1].windowSeconds, undefined);
  for (const body of [{}, { data: { success: true, DataV2: {} } }, { data: { DataV2: { per1MonthPercentage: null } } }, { data: { DataV2: { per1MonthPercentage: 35 } } }]) assert.throws(() => plan.parseUsage(body), { code: "CLOUD_PLAN_UNKNOWN" });
  assert.throws(() => plan.parseUsage({ data: { success: false, errorCode: "BailianGateway.Login.NotLogined" } }), { code: "AUTH_EXPIRED" });
});
test("Qwen quota uses its own console access-token mint, fixed issuer and QIANWENAI scope", async () => {
  const calls = [];
  const result = await plan.query({ accessToken: "fixture-qwen-access", fetchImpl: async (url, options) => {
    calls.push(url); assert.equal(options.redirect, "manual");
    if (url === plan.MINT) { assert.equal(options.headers.authorization, "Bearer fixture-qwen-access"); assert.equal(JSON.parse(options.body).version, "2026-02-10"); return Response.json({ code: "200", successResponse: true, data: { cliAccessToken: "fixture-console-token" } }); }
    assert.equal(url, plan.USAGE); assert.equal(options.headers.authorization, "Bearer fixture-console-token"); const params = JSON.parse(new URLSearchParams(options.body).get("params")); assert.equal(params.Data.cornerstoneParam.consoleSite, "QIANWENAI"); return Response.json(usage());
  } });
  assert.equal(calls.length, 2); assert.equal(result.tiers.length, 2);
  await assert.rejects(plan.query({ accessToken: "fixture-qwen-access", expiresAt: "2020-01-01T00:00:00Z", fetchImpl: async () => { throw Error("must not call"); } }), { code: "AUTH_EXPIRED" });
});
test("device authorization binds native PKCE/client id and accepts only the official approval host", async () => {
  let transmittedChallenge;
  const flow = await plan.start({ fetchImpl: async (url, options) => { const parsed = new URL(url); assert.equal(parsed.origin, "https://t.qianwenai.com"); assert.equal(options.method, "POST"); assert.equal(parsed.searchParams.get("code_challenge_method"), "S256"); transmittedChallenge = parsed.searchParams.get("code_challenge"); return Response.json({ Success: true, Data: { Token: "fixture-device", VerificationUrl: "https://account.qianwenai.com/sso/OIDCAuth?auth_token=fixture-device", ExpiresIn: 300, Interval: 2 } }); } });
  assert.ok(/^[a-f0-9-]{36}$/.test(flow.clientId)); assert.ok(flow.verifier.length >= 43); assert.equal(flow.intervalMs, 2000);
  const result = await plan.poll(flow, { fetchImpl: async url => { const parsed = new URL(url); assert.equal(parsed.searchParams.get("code_verifier"), flow.verifier); assert.equal(parsed.searchParams.get("client_id"), flow.clientId); return Response.json({ Data: { Status: "complete", Credentials: { AccessToken: "fixture-access", ExpireTime: "2099-01-02T03:04:05Z", User: { Id: 123, Email: "fixture@example.test" } } } }); } });
  assert.equal(result.credential, "fixture-access"); assert.equal(result.userId, "123"); assert.equal(transmittedChallenge, crypto.createHash("sha256").update(flow.verifier).digest("base64url"));
  await assert.rejects(plan.start({ fetchImpl: async () => Response.json({ Success: true, Data: { Token: "fixture", VerificationUrl: "https://account.qianwenai.com.evil.test/", ExpiresIn: 300, Interval: 2 } }) }), { code: "CLOUD_PLAN_ORIGIN" });
});
test("pending/slowdown, missing expiry and alternative native fields never invent a refresh token", async () => {
  const flow = { clientId: "fixture-client", verifier: "fixture-verifier", token: "fixture-device", expiresAt: Date.now() + 300000 };
  assert.deepEqual(await plan.poll(flow, { fetchImpl: async () => Response.json({ error: "slow_down" }, { status: 400 }) }), { status: "slow_down" });
  assert.deepEqual(await plan.poll(flow, { fetchImpl: async () => new Response("OAuth: slow_down", { status: 400 }) }), { status: "slow_down" });
  await assert.rejects(plan.poll(flow, { fetchImpl: async () => new Response("device expired", { status: 400 }) }), { code: "CLOUD_PLAN_LOGIN_EXPIRED" });
  await assert.rejects(plan.poll(flow, { fetchImpl: async () => new Response("access_denied", { status: 400 }) }), { code: "CLOUD_PLAN_LOGIN_DENIED" });
  assert.deepEqual(await plan.poll(flow, { fetchImpl: async () => Response.json({ Data: { Status: "authorization_pending" } }) }), { status: "authorization_pending" });
  const result = await plan.poll(flow, { fetchImpl: async () => Response.json({ status: "complete", Data: { Credentials: { AccessToken: { wrong: true }, User: 2 } }, credentials: { access_token: "fixture-alternate", user: { id: "fixture-user" }, refresh_token: "ignored-fixture" } }) });
  assert.equal(result.credential, "fixture-alternate"); assert.equal(result.expiresAt, null); assert.equal(result.userId, "fixture-user"); assert.equal(JSON.stringify(result).includes("ignored-fixture"), false);
  await assert.rejects(plan.poll(flow, { fetchImpl: async () => Response.json({ status: "access_denied" }) }), { code: "CLOUD_PLAN_LOGIN_DENIED" });
});
