"use strict";
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os"), crypto = require("node:crypto");
const MAX_AGE = 7 * 86400000, UNKNOWN_RESET_TTL = 10 * 60000;
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const cachePath = ({ provider, home }) => path.join(home || os.homedir(), ".tokentracker", "tracker", `${provider}-scoped-limits.json`);
function stripExpired(value, nowMs, capturedAt) {
  if (Array.isArray(value)) return value.map(row => stripExpired(row, nowMs, capturedAt)).filter(row => row != null);
  if (!value || typeof value !== "object") return value;
  const reset = value.reset_at ?? value.resets_at;
  if (reset != null) {
    const ms = typeof reset === "number" ? reset < 1e12 ? reset * 1000 : reset : Date.parse(reset);
    if (!Number.isFinite(ms) || ms <= nowMs) return null;
  } else if (value.used_percent != null || value.utilization != null) {
    if (nowMs - capturedAt > UNKNOWN_RESET_TTL) return null;
  }
  return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, stripExpired(part, nowMs, capturedAt)]));
}
function hasWindow(value) {
  if (!value || typeof value !== "object") return false;
  return value.used_percent != null || value.utilization != null || Object.values(value).some(hasWindow);
}
function disqualifies(result) {
  const status = result?.status_code ?? result?.statusCode ?? result?.status;
  return status === 401 || status === 403 || !result?.configured || result.auth_error || result.auth_action_required || result.subscription_status === "inactive" ||
    /(?:\b401\b|\b403\b|auth.required|auth.*(?:expired|invalid)|token.*(?:expired|invalid|rejected)|sign.in.expired|reauth|not.logged.in|unauthorized|forbidden)/i.test(String(result.error || ""));
}
function quotaFailure(error) {
  const status = error?.statusCode ?? error?.status;
  return { configured: true, error: error?.message || "Quota unavailable",
    ...(Number.isInteger(status) ? { status_code: status } : {}),
    ...(error?.code === "LOCAL_UNAVAILABLE" ? { error_code: error.code } : {}),
    ...(error?.code === "AUTH_EXPIRED" || error?.code === "CREDENTIALS_INVALID" ? { auth_error: true, auth_action_required: "reauth" } : {}) };
}
function allowsFallback(result) {
  const message = String(result.error || "");
  const status = result.status_code ?? result.statusCode ?? result.status
    ?? Number(message.match(/(?:HTTP\s*[:=]?\s*|\()([45]\d{2})\b/i)?.[1]);
  if (Number.isInteger(status)) return status === 408 || status === 429 || (status >= 500 && status < 600);
  if (result.error_code === "LOCAL_UNAVAILABLE") return true;
  return /(?:timed?\s*out|timeout|fetch failed|network|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|socket|(?:quota|API|usage) request failed[.!]?$)/i.test(message);
}
async function withScopedLimitsCache(options, run) {
  const { scope, isCurrent } = options;
  let nowMs = options.nowMs ?? Date.now();
  if (!scope) return run(); // No verifiable account scope, no fallback.
  const file = cachePath(options), scopeHash = digest(scope);
  let result;
  try { result = await run(); } catch (error) { result = quotaFailure(error); }
  if (options.nowMs === undefined) nowMs = Date.now();
  if (isCurrent && !await isCurrent()) return { ...result, ...(result?.error ? {} : { configured: true, error: "Quota credentials changed; refresh again." }) };
  if (disqualifies(result)) { await fs.rm(file, { force: true }).catch(() => {}); return result; }
  if (!result.error) {
    if (!hasWindow(result)) { await fs.rm(file, { force: true }).catch(() => {}); return result; }
    // Persist only quota metadata. Credentials and transport payloads never enter this file.
    const fields = /^(?:configured|plan_label|plan_name|account_plan|package_code|source|subscription_status|.*window.*|five_hour|seven_day.*|weekly_scoped|extra_usage|extra_credits)$/;
    const data = Object.fromEntries(Object.entries(result).filter(([key]) => fields.test(key)));
    let temporary;
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      temporary = `${file}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`;
      await fs.writeFile(temporary, JSON.stringify({ version: 1, scopeHash, capturedAt: nowMs, data }), { mode: 0o600 });
      await fs.rename(temporary, file);
    } catch {} finally { if (temporary) await fs.rm(temporary, { force: true }).catch(() => {}); }
    return { ...result, cached_at: new Date(nowMs).toISOString(), stale: false };
  }
  if (!allowsFallback(result)) return result;
  try {
    const stat = await fs.stat(file);
    if (stat.size > 256 * 1024) return result;
    const cached = JSON.parse(await fs.readFile(file, "utf8"));
    if (cached.version !== 1 || cached.scopeHash !== scopeHash || cached.capturedAt > nowMs + 60000 || nowMs - cached.capturedAt > MAX_AGE) return result;
    const data = stripExpired(cached.data, nowMs, cached.capturedAt);
    if (!hasWindow(data)) return result;
    return { ...result, ...data, configured: true, error: null, cached: true, stale: true, cached_at: new Date(cached.capturedAt).toISOString(), fallback_error: result.error };
  } catch { return result; }
}
async function withCurrentScopedLimitsCache(options, run) {
  const scope = await options.readScope();
  const result = await withScopedLimitsCache({ ...options, scope,
    isCurrent: async () => scope != null && digest(await options.readScope()) === digest(scope),
  }, async () => {
    try { return await run(); } catch (error) { return quotaFailure(error); }
  });
  const { cache_identity, ...publicResult } = result;
  return publicResult;
}
module.exports = { digest, stripExpired, withScopedLimitsCache, withCurrentScopedLimitsCache };
