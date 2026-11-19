"use strict";
const accounts = require("./cloud-plan-accounts");
const prefix = "/api/cloud-plans";
const fail = code => Object.assign(new Error(code), { code });
function json(res, body, status = 200) {
  if (!res.destroyed) { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); }
}
async function body(req) {
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > 16384) throw fail("CLOUD_PLAN_BODY_LIMIT"); chunks.push(chunk); }
  try { const value = JSON.parse(Buffer.concat(chunks).toString("utf8")); if (!value || typeof value !== "object" || Array.isArray(value)) throw Error(); return value; }
  catch { throw fail("CLOUD_PLAN_BODY"); }
}
function revisions(value) {
  if (!/^[a-f0-9]{64}$/.test(value.revision || "") || !/^[a-f0-9]{64}$/.test(value.scope || "")) throw fail("CLOUD_PLAN_REVISION_REQUIRED");
}
async function handle(req, res, url, ctx = {}, service = accounts.getService()) {
  if (url.pathname !== prefix && !url.pathname.startsWith(prefix + "/")) return false;
  if (!ctx.isAuthorizedLocalMutation?.(req)) { json(res, { ok: false, error: "CLOUD_PLAN_LOCAL_AUTH" }, 403); return true; }
  const controller = new AbortController();
  const closed = () => controller.abort(); res.once?.("close", closed);
  try {
    const route = url.pathname.slice(prefix.length), method = String(req.method || "GET").toUpperCase();
    if (route === "" && method === "GET") json(res, { ok: true, ...await service.list() });
    else if (route === "" && method === "POST") {
      const value = await body(req); revisions(value);
      json(res, { ok: true, ...await service.connect(value.account || {}, value.revision, value.scope, controller.signal) });
    } else if (route === "/query" && method === "POST") {
      const value = await body(req); revisions(value);
      json(res, { ok: true, result: await service.query(value.id, { bypassCache: value.nocache === true, signal: controller.signal, revision: value.revision, expectedScope: value.scope }) });
    } else if (route === "" && method === "DELETE") {
      const value = await body(req); revisions(value);
      json(res, { ok: true, ...await service.remove(value.id, value.revision, value.scope) });
    } else if (route === "/login/start" && method === "POST") {
      const value = await body(req); revisions(value);
      json(res, { ok: true, flow: await service.login.begin(value.account || {}, value.revision, value.scope, controller.signal) });
    } else if (route === "/login/status" && method === "GET") {
      json(res, { ok: true, flow: await service.login.status(url.searchParams.get("id"), url.searchParams.get("scope")) });
    } else if (route === "/login/cancel" && method === "POST") {
      const value = await body(req);
      json(res, { ok: true, flow: await service.login.cancel(value.id, value.scope) });
    } else json(res, { ok: false, error: "CLOUD_PLAN_ROUTE" }, 404);
  } catch (error) {
    const code = /^(?:CLOUD_PLAN_|OLLAMA_QUOTA_|AUTH_)[A-Z_]+$/.test(error.code || "") ? error.code : "CLOUD_PLAN_UNAVAILABLE";
    const status = code === "CLOUD_PLAN_REVISION_REQUIRED" ? 428 : /CHANGED|BUSY|PRIVATE_PATH/.test(code) ? 409 : /NOT_FOUND/.test(code) ? 404 : /LIMIT/.test(code) ? 429 : /AUTH_EXPIRED|AUTH_SUSPENDED/.test(code) ? 403 : /BODY|CREDENTIAL|KIND|ORIGIN|KEY|LABEL/.test(code) ? 400 : 503;
    json(res, { ok: false, error: code }, status);
  } finally { res.removeListener?.("close", closed); }
  return true;
}
module.exports = { handle };
