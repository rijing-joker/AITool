"use strict";
const PREFIX = "/api/provider-switch/agy/accounts";
const fail = code => Object.assign(new Error(code), { code, status: 409 });
function version(value, keys) {
  if (keys.some(key => typeof value?.[key] !== "string" || !/^[a-f0-9]{64}$/.test(value[key]))) throw fail("AGY_ACCOUNT_CONFIRMATION_REQUIRED");
  return Object.fromEntries(keys.map(key => [key, value[key]]));
}
async function handle(req, res, url, ctx, supplied) {
  const p = url.pathname; if (p !== PREFIX && !p.startsWith(PREFIX + "/")) return false;
  res.setHeader("Cache-Control", "no-store");
  const json = (value, status = 200) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(value)); };
  if (!ctx?.isAuthorizedLocalMutation?.(req)) { json({ ok: false, error: "Unauthorized" }, 401); return true; }
  try {
    const accounts = supplied || require("./agy-accounts").manager(), method = req.method;
    if (p === PREFIX && method === "GET") json({ ok: true, ...await accounts.status() });
    else if (p === PREFIX + "/login" && method === "GET") json({ ok: true, ...accounts.pollLogin(url.searchParams.get("flowId")) });
    else if (p === PREFIX + "/quota" && method === "GET") {
      const controller = new AbortController(), cancel = () => controller.abort(); res.on?.("close", cancel);
      try { const options = version(Object.fromEntries(url.searchParams), ["revision", "scope"]); const quota = await accounts.quota(url.searchParams.get("id"), { ...options, signal: controller.signal }); json({ ok: true, quota, inventory: await accounts.inventory() }); }
      finally { res.removeListener?.("close", cancel); }
    } else if (["POST", "DELETE"].includes(method)) {
      const body = await ctx.readJsonBody(req);
      if (p === PREFIX + "/login" && method === "POST") json({ ok: true, ...await accounts.startLogin(version(body, ["revision", "scope"])) });
      else if (p === PREFIX + "/login" && method === "DELETE") { if (typeof body.flowId !== "string" || !body.flowId) throw fail("AGY_ACCOUNT_FLOW_REQUIRED"); if (supplied) accounts.cancel(body.flowId); else require("./agy-accounts").cancelFlow(body.flowId); json({ ok: true }); }
      else if (p === PREFIX + "/capture" && method === "POST") json({ ok: true, ...await accounts.captureCurrent(version(body, ["revision", "scope", "nativeRevision"])) });
      else if (p === PREFIX + "/switch" && method === "POST") json({ ok: true, ...await accounts.switchAccount(body.id, version(body, ["revision", "scope", "nativeRevision"])) });
      else if (p === PREFIX + "/recover" && method === "POST") {
        if (body.keepCurrent !== undefined && typeof body.keepCurrent !== "boolean") throw fail("AGY_ACCOUNT_RECOVERY_INVALID");
        json({ ok: true, ...await accounts.recover({ ...version(body, ["recoveryRevision", "scope", "nativeRevision"]), keepCurrent: body.keepCurrent === true }) });
      } else if (p === PREFIX && method === "DELETE") { await accounts.remove(body.id, version(body, ["revision", "scope"])); json({ ok: true, inventory: await accounts.inventory() }); }
      else json({ ok: false, error: "Method Not Allowed" }, 405);
    } else json({ ok: false, error: "Method Not Allowed" }, 405);
  } catch (error) { if (!res.destroyed) json({ ok: false, code: error.code || "AGY_ACCOUNT_OPERATION_FAILED", error: error.message, ...(error.recovery ? { recovery: error.recovery } : {}) }, error.status || 400); }
  return true;
}
module.exports = { handle };
