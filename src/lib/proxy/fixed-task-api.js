"use strict";
const { sha256Hex } = require("./usage-record");
const SECTIONS = ["openai-compatibility", "codex", "claude", "gemini", "xai", "meta", "vertex", "interactions"];
const PREFIX = "/api/proxy/fixed-tasks";
const json = (res, value, status = 200) => { if (!res.destroyed) { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value)); } };
const failure = code => Object.assign(new Error(code), { code });
async function body(req) {
  const chunks = []; let bytes = 0;
  for await (const chunk of req) { bytes += chunk.length; if (bytes > 16 * 1024) throw failure("FIXED_TASK_BODY_LIMIT"); chunks.push(chunk); }
  try { const value = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(); return value; }
  catch { throw failure("FIXED_TASK_INVALID_BODY"); }
}
function targetInventory(document) {
  const groups = []; let count = 0;
  if (document?.["config-version"] !== 8) throw failure("FIXED_TASK_NATIVE_CONFIG_REQUIRED");
  for (const section of SECTIONS) {
    const native = document["api-keys"]?.[section]; if (!Array.isArray(native)) continue;
    for (let groupIndex = 0; groupIndex < native.length; groupIndex++) {
      if (groups.length >= 128) throw failure("FIXED_TASK_INVENTORY_LIMIT");
      const group = native[groupIndex], models = (Array.isArray(group.models) ? group.models : []).filter(row => typeof row.name === "string" && row.name && row.name.length <= 4096 && row.disabled !== true && row.image !== true).slice(0, 256).map(row => ({ name: row.name, alias: row.alias || row.name }));
      const keys = [];
      for (let keyIndex = 0; keyIndex < (group.keys?.length || 0); keyIndex++) {
        if (++count > 512) throw failure("FIXED_TASK_INVENTORY_LIMIT");
        const key = group.keys[keyIndex], index = key.auth_index || key["auth-index"];
        keys.push({ keyIndex, reference: index ? sha256Hex(index).slice(0, 8) : null, enabled: group.disabled !== true && key.disabled !== true && typeof key["api-key"] === "string" && Boolean(key["api-key"].trim()) && (!Object.hasOwn(key, "weight") || Number(key.weight) > 0) && Boolean(index) });
      }
      groups.push({ section, groupIndex, name: String(group.name || section).slice(0, 512), disabled: group.disabled === true, models, keys });
    }
  }
  return groups;
}
async function handle(req, res, url, ctx = {}, options = {}) {
  if (url.pathname !== PREFIX && !url.pathname.startsWith(PREFIX + "/")) return false;
  if (!ctx.isAuthorizedLocalMutation?.(req)) { json(res, { ok: false, error: "Local authentication required" }, 403); return true; }
  const service = options.service || require("./fixed-tasks").getService(), route = url.pathname.slice(PREFIX.length), method = String(req.method || "GET").toUpperCase();
  try {
    if (route === "/targets" && method === "GET") {
      const native = await (options.getNative || (() => require("./management").request("GET", "/v8/management/config", { timeoutMs: 5000 })))();
      if (!native.ok || !/^"[^"\r\n]+"$/.test(native.etag || "")) throw failure("FIXED_TASK_NATIVE_CONFIG_REQUIRED");
      json(res, { ok: true, revision: native.etag, groups: targetInventory(native.data) });
    } else if (route === "/prepare" && method === "POST") {
      const value = await body(req); if (!/^"[^"\r\n]+"$/.test(value.target?.revision || "")) throw failure("PROXY_CONFIG_REVISION_REQUIRED");
      json(res, { ok: true, preview: await service.prepare(value.target) });
    } else if ((route === "" || route === "/") && method === "POST") json(res, { ok: true, job: await service.start(await body(req)) }, 202);
    else if ((route === "" || route === "/") && method === "GET") json(res, { ok: true, jobs: await service.list() });
    else if (/^\/[a-f0-9-]{36}$/.test(route) && method === "GET") json(res, { ok: true, job: await service.get(route.slice(1)) });
    else if (/^\/[a-f0-9-]{36}\/cancel$/.test(route) && method === "POST") json(res, { ok: true, job: await service.cancel(route.split("/")[1]) });
    else { res.setHeader?.("Allow", "GET, POST"); json(res, { ok: false, error: "FIXED_TASK_ROUTE_UNAVAILABLE" }, method === "GET" || method === "POST" ? 404 : 405); }
  } catch (error) {
    const code = typeof error.code === "string" && /^[A-Z_]+$/.test(error.code) ? error.code : /^FIXED_TASK_[A-Z_]+$/.test(error.message) ? error.message : "FIXED_TASK_UNAVAILABLE";
    const status = code === "PROXY_CONFIG_REVISION_REQUIRED" ? 428 : code.endsWith("NOT_FOUND") ? 404 : /QUEUE_FULL|PREVIEW_LIMIT|HISTORY_LIMIT/.test(code) ? 429 : /TARGET_CHANGED|OTHER_SERVER|PREVIEW_USED/.test(code) ? 409 : /INVALID|BODY_LIMIT|PREVIEW_EXPIRED/.test(code) ? 400 : 503;
    json(res, { ok: false, error: code }, status);
  }
  return true;
}
module.exports = { handle, targetInventory };
