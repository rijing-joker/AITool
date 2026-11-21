"use strict";
// Console contracts: Magpie 81c666e1c23ec2ca550bd404a0d7891a862569c6 (MIT).
const { request, number, timestamp, deadline, fail } = require("./cloud-plan-http");
const ORIGIN = "https://console.bce.baidu.com";
const RESOURCE = "/api/qianfan/charge/tokenPlanPersonal/resource";
const PACKS = "/api/qianfan/charge/tokenPlanPersonal/pack/list";
const SIGN_IN = ORIGIN + "/qianfan/resource/token-plan";
const TOKEN_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const text = value => typeof value === "string" ? value.slice(0, 256).replace(/[\x00-\x1f\x7f]/g, "") : "";
function cookie(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 16384 || /[\x00-\x1f\x7f]/.test(value)) throw fail("CLOUD_PLAN_CREDENTIAL");
  const pieces = value.split(";").map(part => part.trim()).filter(Boolean);
  if (!pieces.length || pieces.some(part => { const index = part.indexOf("="); return index < 1 || !TOKEN_NAME.test(part.slice(0, index)) || /[\s;,]/.test(part.slice(index + 1)); })) throw fail("CLOUD_PLAN_CREDENTIAL");
  return pieces.join("; ");
}
function mergeCookie(header, values, now = Date.now()) {
  const jar = cookie(header).split("; ").map(part => { const at = part.indexOf("="); return [part.slice(0, at), part.slice(at + 1)]; });
  for (const raw of values.slice(0, 64)) {
    if (typeof raw !== "string" || raw.length > 16384 || /[\r\n\x00]/.test(raw)) continue;
    const [pair, ...attributes] = raw.split(";").map(value => value.trim()), at = pair.indexOf("=");
    const name = pair.slice(0, at), value = pair.slice(at + 1);
    if (at < 1 || !TOKEN_NAME.test(name) || /[\s;,\x00-\x1f\x7f]/.test(value)) continue;
    const attrs = new Map(attributes.map(part => { const at = part.indexOf("="); return at < 0 ? [part.toLowerCase(), ""] : [part.slice(0, at).toLowerCase(), part.slice(at + 1)]; }));
    const domain = attrs.get("domain")?.toLowerCase().replace(/^\./, ""), path = attrs.get("path");
    if (domain && !["console.bce.baidu.com", "bce.baidu.com", "baidu.com"].includes(domain)) continue;
    if (path && (![RESOURCE, PACKS].every(target => target === path || target.startsWith(path.endsWith("/") ? path : path + "/")))) continue;
    const maxAge = attrs.has("max-age") && /^-?\d+$/.test(attrs.get("max-age")) ? Number(attrs.get("max-age")) : null;
    const expiry = attrs.has("expires") ? Date.parse(attrs.get("expires")) : NaN;
    const matching = jar.map((pair, index) => pair[0] === name ? index : -1).filter(index => index !== -1);
    // Cookie headers have no path/domain identity for duplicate names. Preserve
    // the original order, but never guess which duplicate a renewal replaces.
    if (matching.length > 1) throw fail("CLOUD_PLAN_CREDENTIAL");
    const gone = maxAge !== null ? maxAge <= 0 : Number.isFinite(expiry) && expiry <= now;
    if (matching.length) { if (gone) jar.splice(matching[0], 1); else jar[matching[0]][1] = value; }
    else if (!gone) jar.push([name, value]);
  }
  const result = jar.map(([key, value]) => key + "=" + value).join("; ");
  return result ? cookie(result) : "";
}
function items(body) {
  if (body?.success !== true) throw fail(/login|session|unauth/i.test(String(body?.code || "")) ? "AUTH_EXPIRED" : "CLOUD_PLAN_UNKNOWN");
  if (!body.result || !Array.isArray(body.result.items) || body.result.items.length > 64 || body.result.hasMore === true || body.result.items.some(value => !value || typeof value !== "object" || Array.isArray(value))) throw fail("CLOUD_PLAN_UNKNOWN");
  return body.result.items;
}
const amount = value => { const parsed = number(value); return parsed !== null && parsed >= 0 ? parsed : null; };
const flag = value => value === true || value === "true" || value === 1 || value === "1" ? true : value === false || value === "false" || value === 0 || value === "0" ? false : null;
function balance(used, total, remaining) {
  const u = amount(used), t = amount(total), r = amount(remaining);
  const left = r ?? (u !== null && t !== null ? Math.max(0, t - u) : null);
  return { used: u, total: t, remaining: left, usedPercent: t > 0 && left !== null ? Math.max(0, Math.min(100, (t - left) / t * 100)) : null };
}
function parseResources(body, now = Date.now()) {
  const ids = new Set();
  return items(body).map((row, index) => {
    const id = text(row.resourceId) || "resource-" + index; if (ids.has(id)) throw fail("CLOUD_PLAN_UNKNOWN"); ids.add(id);
    const expiresAt = timestamp(row.expiresAt), nativeStatus = text(row.resourceStatus), billing = String(row.billingMode || "").toLowerCase();
    const status = expiresAt && Date.parse(expiresAt) <= now ? "expired" : nativeStatus.toLowerCase() === "released" ? "released" : nativeStatus.toLowerCase() === "running" ? "active" : "unknown";
    return { id, nativeId: text(row.resourceId), plan: text(row.planType), status, nativeStatus, expiresAt, autoRenew: flag(row.autoRenew), unit: billing === "credit" ? "credits" : billing === "token" ? "tokens" : null, ...(billing === "credit" ? balance(row.usedCredits, row.totalCredits) : billing === "token" ? balance(row.usedTokens, row.totalTokens) : balance()) };
  });
}
function parsePacks(body, now = Date.now()) {
  const ids = new Set();
  return items(body).map((row, index) => {
    const id = text(row.packId) || "pack-" + index; if (ids.has(id)) throw fail("CLOUD_PLAN_UNKNOWN"); ids.add(id);
    const expiresAt = timestamp(row.expiresAt), nativeType = text(row.packType).toLowerCase(), nativeStatus = text(row.status);
    const kind = nativeType === "gift" ? "gift" : ["guoqing_lite", "guoqing_pro"].includes(nativeType) ? "promotional" : nativeType ? "purchased" : "unknown";
    const status = expiresAt && Date.parse(expiresAt) <= now ? "expired" : nativeStatus.toLowerCase() === "active" ? "active" : nativeStatus ? "inactive" : "unknown";
    const nativeUsable = flag(row.isUsable);
    return { id, nativeId: text(row.packId), name: text(row.name), kind, nativeType, nativeStatus, status, expiresAt, nativeUsable, usable: status === "active" ? nativeUsable : status === "unknown" ? null : false, unit: "credits", ...balance(row.usedCredits, row.totalCredits, row.remainingCredits) };
  });
}
async function query({ consoleCookie, fetchImpl = fetch, signal } = {}) {
  const scoped = deadline(signal); let credential = cookie(consoleCookie);
  const ask = async target => {
    const result = await request(ORIGIN + target, { method: "GET", headers: { cookie: credential, accept: "application/json;charset=UTF-8", referer: SIGN_IN, "x-requested-with": "XMLHttpRequest", "user-agent": "Mozilla/5.0 AiTool/1.0" } }, { fetchImpl, signal: scoped });
    items(result.body); credential = mergeCookie(credential, result.cookies);
    if (!credential) throw fail("AUTH_EXPIRED");
    return result.body;
  };
  const resources = parseResources(await ask(RESOURCE)), packs = parsePacks(await ask(PACKS));
  return { quota: { status: resources.some(row => row.status === "active") ? "active" : resources.some(row => row.status === "unknown") ? "unknown" : "no_plan", tiers: [], resources, packs }, credential };
}
module.exports = { cookie, mergeCookie, parseResources, parsePacks, query, ORIGIN, RESOURCE, PACKS, SIGN_IN };
