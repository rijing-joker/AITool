"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict");
const qianfan = require("../src/lib/qianfan-plan");
const resource = { success: true, result: { items: [{ resourceId: "fixture-month", planType: "pro", resourceStatus: "Running", billingMode: "credit", usedCredits: 100, totalCredits: 100, expiresAt: "2099-12-01 00:00:00", autoRenew: false, apiKey: "private-model-key" }] } };
const packs = { success: true, result: { items: [{ packId: "fixture-gift", name: "Gift fixture", packType: "gift", status: "active", totalCredits: 20, remainingCredits: 0, expiresAt: "2099-11-20 00:00:00", isUsable: false }, { packId: "fixture-purchased", name: "Purchased fixture", packType: "paid", status: "active", totalCredits: 30, usedCredits: 10, expiresAt: "2099-12-01T00:00:00Z", isUsable: true }, { packId: "fixture-unknown", packType: "gift", status: "active", totalCredits: null, remainingCredits: null }] } };
test("Qianfan keeps native month amounts, unknowns, expiry/renewal and separate identified packs", () => {
  const rows = qianfan.parseResources(resource); assert.equal(rows[0].remaining, 0); assert.equal(rows[0].usedPercent, 100); assert.equal(rows[0].expiresAt, "2099-11-30T16:00:00.000Z"); assert.equal(rows[0].autoRenew, false); assert.equal(JSON.stringify(rows).includes("private-model-key"), false);
  const parsed = qianfan.parsePacks(packs); assert.deepEqual(parsed.map(row => row.kind), ["gift", "purchased", "gift"]); assert.equal(parsed[0].remaining, 0); assert.equal(parsed[1].remaining, 20); assert.equal(parsed[2].remaining, null); assert.equal(parsed[2].usedPercent, null);
  const unknown = qianfan.parseResources({ success: true, result: { items: [{ resourceStatus: "Running", billingMode: "token", usedTokens: null, totalTokens: false }] } }); assert.equal(unknown[0].total, null); assert.equal(unknown[0].remaining, null);
  assert.equal(qianfan.parseResources(resource, Date.parse("2100-01-01"))[0].status, "expired");
  assert.throws(() => qianfan.parseResources({ success: false, code: "SessionExpired" }), { code: "AUTH_EXPIRED" }); assert.throws(() => qianfan.parsePacks({ success: true, result: { items: [], hasMore: true } }), { code: "CLOUD_PLAN_UNKNOWN" });
});
test("Qianfan requests only the official console with explicit Cookie and safely renews it between native reads", async () => {
  const calls = [];
  const result = await qianfan.query({ consoleCookie: "session=fixture-old; keep=fixture", fetchImpl: async (url, options) => {
    calls.push(url); assert.equal(options.redirect, "manual"); assert.equal(options.headers["x-requested-with"], "XMLHttpRequest"); assert.equal(options.headers.referer, qianfan.SIGN_IN);
    if (url === qianfan.ORIGIN + qianfan.RESOURCE) { assert.match(options.headers.cookie, /session=fixture-old/); return Response.json(resource, { headers: { "set-cookie": "session=fixture-new; Path=/; Domain=.bce.baidu.com; Secure; HttpOnly" } }); }
    assert.equal(url, qianfan.ORIGIN + qianfan.PACKS); assert.match(options.headers.cookie, /session=fixture-new/); return Response.json(packs);
  } });
  assert.equal(calls.length, 2); assert.equal(result.quota.resources.length, 1); assert.equal(result.quota.packs.length, 3); assert.equal(result.credential, "session=fixture-new; keep=fixture"); assert.equal(JSON.stringify(result.quota).includes("session="), false);
});
test("ended authentication, HTML login, unknown schema and cancellation never return private response bodies", async () => {
  for (const status of [302, 401, 403]) await assert.rejects(qianfan.query({ consoleCookie: "session=fixture", fetchImpl: async () => new Response("private-body", { status }) }), { code: "AUTH_EXPIRED" });
  await assert.rejects(qianfan.query({ consoleCookie: "session=fixture", fetchImpl: async () => new Response("<html>private login</html>") }), { code: "AUTH_EXPIRED" });
  await assert.rejects(qianfan.query({ consoleCookie: "session=fixture", fetchImpl: async () => Response.json({ success: true, result: {} }) }), { code: "CLOUD_PLAN_UNKNOWN" });
  const controller = new AbortController(); controller.abort(); let called = false;
  await assert.rejects(qianfan.query({ consoleCookie: "session=fixture", signal: controller.signal, fetchImpl: async () => { called = true; } })); assert.equal(called, false);
});
test("cookie rotation follows domain/path/expiry and malformed user credentials are rejected before any request", async () => {
  assert.equal(qianfan.mergeCookie("a=old; b=keep", ["a=new; Path=/; Max-Age=60", "b=gone; Max-Age=0", "evil=value; Domain=evil.test", "limited=value; Path=/api/qianfan/charge/tokenPlanPersonal/resource", "new=good; Domain=.baidu.com"]), "a=new; new=good");
  for (const value of ["Bearer fixture-key", "a=value\r\nAuthorization: fixture", "a=has space", "missing", "=bad", "a=x;b=y\n"]) assert.throws(() => qianfan.cookie(value), { code: "CLOUD_PLAN_CREDENTIAL" });
  assert.equal(qianfan.mergeCookie("session=first; session=second; keep=value", []), "session=first; session=second; keep=value");
  assert.throws(() => qianfan.mergeCookie("session=first; session=second", ["session=renewed; Path=/"]), { code: "CLOUD_PLAN_CREDENTIAL" });
});
test("native reads preserve duplicate Cookie order and do not switch the observed session", async () => {
  const credential = "session=fixture-first; session=fixture-second";
  const result = await qianfan.query({ consoleCookie: credential, fetchImpl: async (url, options) => { assert.equal(options.headers.cookie, credential); return Response.json(url.endsWith(qianfan.RESOURCE) ? resource : packs); } });
  assert.equal(result.credential, credential);
});
