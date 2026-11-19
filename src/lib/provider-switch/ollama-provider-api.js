"use strict";
const store = require("./store"), quota = require("./quota"), paths = require("./paths"), environments = require("./config-environments");
const route = "/api/provider-switch/ollama-quota";
const fail = code => Object.assign(new Error(code), { code });
function json(res, body, status = 200) { if (!res.destroyed) { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); } }
async function body(req) {
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > 16384) throw fail("CLOUD_PLAN_BODY_LIMIT"); chunks.push(chunk); }
  try { const value = JSON.parse(Buffer.concat(chunks).toString("utf8")); if (!value || typeof value !== "object" || Array.isArray(value)) throw Error(); return value; }
  catch { throw fail("CLOUD_PLAN_BODY"); }
}
async function handle(req, res, url, ctx = {}, options = {}) {
  if (url.pathname !== route) return false;
  if (!ctx.isAuthorizedLocalMutation?.(req)) { json(res, { ok: false, error: "CLOUD_PLAN_LOCAL_AUTH" }, 403); return true; }
  if (req.method !== "POST") { json(res, { ok: false, error: "CLOUD_PLAN_METHOD" }, 405); return true; }
  const controller = new AbortController(), close = () => controller.abort(); res.once?.("close", close);
  try {
    const value = await body(req), providers = options.store || store;
    if (!/^[a-f0-9]{64}$/.test(value.revision || "")) throw fail("CLOUD_PLAN_REVISION_REQUIRED");
    if (!providers.isSupportedApp(value.app) || typeof value.id !== "string") throw fail("CLOUD_PLAN_BODY");
    const selectedRoot = paths.providerSwitchRoot(), provider = await providers.getProvider(value.app, value.id);
    if (!provider || quota.providerRevision(value.app, provider) !== value.revision) throw fail("CLOUD_PLAN_STORE_CHANGED");
    const credential = quota.resolveProviderCredential(value.app, provider);
    if (quota.detectQuotaProvider(credential?.baseUrl, value.app)?.id !== "ollama_cloud") throw fail("OLLAMA_QUOTA_ORIGIN");
    const result = await quota.queryProviderQuota({ app: value.app, provider, explicit: true, bypassCache: true, fetchImpl: options.fetchImpl, signal: controller.signal });
    controller.signal.throwIfAborted();
    const latestRoot = options.currentRoot ? await options.currentRoot() : environments.run(await environments.read(), paths.providerSwitchRoot);
    if (latestRoot !== selectedRoot) throw fail("CLOUD_PLAN_SCOPE_CHANGED");
    const current = await providers.getProvider(value.app, value.id);
    if (!current || quota.providerRevision(value.app, current) !== value.revision) throw fail("CLOUD_PLAN_STORE_CHANGED");
    json(res, { ok: true, app: value.app, id: value.id, quota: result });
  } catch (error) {
    const code = /^(?:CLOUD_PLAN_|OLLAMA_QUOTA_)[A-Z_]+$/.test(error.code || "") ? error.code : "CLOUD_PLAN_UNAVAILABLE";
    json(res, { ok: false, error: code }, code === "CLOUD_PLAN_REVISION_REQUIRED" ? 428 : /CHANGED/.test(code) ? 409 : /BODY|ORIGIN/.test(code) ? 400 : /LIMIT/.test(code) ? 429 : 503);
  } finally { res.removeListener?.("close", close); }
  return true;
}
module.exports = { handle };
