"use strict";
const commands = require("./commands"), distributions = require("./command-distribution"), { fail } = require("./command-files");
const PREFIX = "/api/provider-switch/commands";
function json(res, body, status = 200) { if (!res.destroyed) { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); } }
async function read(req) {
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > 512 * 1024) throw fail("COMMAND_BODY_LIMIT"); chunks.push(chunk); }
  try { const value = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(); return value; }
  catch { throw fail("COMMAND_INVALID_BODY"); }
}
function revision(value, quoted = true) { if (typeof value !== "string" || !(quoted ? /^"[a-f0-9]{64}"$/ : /^[a-f0-9]{64}$/).test(value)) throw fail("COMMAND_REVISION_REQUIRED"); return value; }
function scope(value, service) { if (!value || value !== service.scope()) throw fail("COMMAND_SCOPE_CHANGED"); }
async function handle(req, res, url, ctx = {}, options = {}) {
  if (url.pathname !== PREFIX && !url.pathname.startsWith(PREFIX + "/")) return false;
  if (!ctx.isAuthorizedLocalMutation?.(req)) { json(res, { ok: false, error: "COMMAND_LOCAL_AUTH_REQUIRED" }, 403); return true; }
  const service = options.service || commands.getService(), distribution = options.distribution || (options.service ? service.distribution ||= distributions.createDistribution(service) : distributions.getDistribution());
  const route = url.pathname.slice(PREFIX.length), method = String(req.method || "GET").toUpperCase();
  try {
    if ((route === "" || route === "/") && method === "GET") json(res, { ok: true, ...await service.list() });
    else if ((route === "" || route === "/") && method === "POST") { const body = await read(req); revision(body.revision); scope(body.scope, service); json(res, { ok: true, ...await service.save(body.row, body.revision) }); }
    else if (/^\/[a-f0-9-]{36}$/.test(route) && method === "GET") json(res, { ok: true, ...await service.get(route.slice(1)) });
    else if (/^\/[a-f0-9-]{36}$/.test(route) && method === "DELETE") { const body = await read(req); revision(body.revision); scope(body.scope, service); json(res, { ok: true, ...await service.remove(route.slice(1), body.revision) }); }
    else if (route === "/discover" && method === "POST") { const body = await read(req); json(res, { ok: true, ...await service.discover(body.apps) }); }
    else if (route === "/native-preview" && method === "POST") { const body = await read(req); json(res, { ok: true, ...await service.nativePreview(body.id) }); }
    else if (route === "/import" && method === "POST") { const body = await read(req); revision(body.revision); scope(body.scope, service); json(res, { ok: true, ...await service.importNative(body.id, body.name, body.revision) }); }
    else if (route === "/distribution/preview" && method === "POST") { const body = await read(req); revision(body.revision); json(res, { ok: true, ...await distribution.preview(body) }); }
    else if (route === "/distribution/apply" && method === "POST") { const body = await read(req); json(res, { ok: true, ...await distribution.apply(body.id, revision(body.revision, false)) }); }
    else if (route === "/recovery" && method === "GET") json(res, { ok: true, recovery: await distribution.history() });
    else if (route === "/recovery/preview" && method === "POST") { const body = await read(req); json(res, { ok: true, ...await distribution.recoveryPreview(body.id) }); }
    else if (route === "/recovery/apply" && method === "POST") { const body = await read(req); json(res, { ok: true, ...await distribution.recover(body.id, revision(body.revision, false)) }); }
    else json(res, { ok: false, error: "COMMAND_ROUTE_UNAVAILABLE" }, ["GET", "POST", "DELETE"].includes(method) ? 404 : 405);
  } catch (error) {
    const code = /^COMMAND_[A-Z_]+$/.test(error.code || "") ? error.code : "COMMAND_UNAVAILABLE";
    const status = code === "COMMAND_REVISION_REQUIRED" ? 428 : /CHANGED|EXISTS|OWNED|DUPLICATE|DISTRIBUTED|RECOVERY_REQUIRED|SYMLINK/.test(code) ? 409 : /NOT_FOUND/.test(code) ? 404 : /LIMIT/.test(code) ? 429 : /INVALID|UNSUPPORTED|EXPIRED/.test(code) ? 400 : 503;
    json(res, { ok: false, error: code }, status);
  }
  return true;
}
module.exports = { handle };
