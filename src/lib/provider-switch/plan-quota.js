"use strict";
// cc-switch coding_plan / balance, 0a41250dc03a (MIT).
const crypto = require("node:crypto");
const host = "open.volcengineapi.com";
const contentType = "application/json; charset=utf-8";
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const hmac = (key, value) => crypto.createHmac("sha256", key).update(value).digest();
const numeric = value => ["number", "string"].includes(typeof value) && String(value).trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
const reset = value => { const n = numeric(value); const ms = n == null ? Date.parse(value) : n <= 0 ? NaN : n < 1e12 ? n * 1000 : n; return Number.isFinite(ms) ? new Date(ms).toISOString() : null; };
function sign({ ak, sk, region, action, now = new Date() }) {
  const query = new URLSearchParams({ Action: action, Region: region, Version: "2024-01-01" }).toString();
  const date = now.toISOString().replace(/[-:]|\.\d{3}/g, ""); const short = date.slice(0, 8); const bodyHash = hash("");
  const signed = "host;x-date;x-content-sha256;content-type";
  const headers = `host:${host}\nx-date:${date}\nx-content-sha256:${bodyHash}\ncontent-type:${contentType}\n`;
  const canonical = `POST\n/\n${query}\n${headers}\n${signed}\n${bodyHash}`;
  const scope = `${short}/${region}/ark/request`;
  const key = hmac(hmac(hmac(hmac(sk, short), region), "ark"), "request");
  const signature = hmac(key, `HMAC-SHA256\n${date}\n${scope}\n${hash(canonical)}`).toString("hex");
  return { url: `https://${host}/?${query}`, headers: { Authorization: `HMAC-SHA256 Credential=${ak}/${scope}, SignedHeaders=${signed}, Signature=${signature}`, "X-Date": date, "X-Content-Sha256": bodyHash, "content-type": contentType } };
}
async function request(url, options, fetchImpl) {
  const response = await fetchImpl(url, { ...options, redirect: "error", signal: AbortSignal.timeout(15000) });
  if ([401, 403].includes(response.status)) { const error = new Error("Quota credentials were rejected"); error.code = "AUTH_EXPIRED"; throw error; }
  if (!response.ok) throw new Error(`Quota request failed (HTTP ${response.status})`);
  return response.json();
}
function parseVolc(body, action) {
  const result = body.Result || {};
  const tiers = [];
  if (action === "GetAFPUsage") {
    for (const [key, id, label] of [["AFPFiveHour", "five_hour", "5h"], ["AFPWeekly", "weekly", "Weekly"], ["AFPMonthly", "monthly", "Monthly"]]) {
      const row = result[key]; const quota = numeric(row?.Quota); const used = numeric(row?.Used);
      if (quota > 0 && used != null) tiers.push({ id, label, usedPercent: used / quota * 100, resetsAt: reset(row.ResetTime) });
    }
  } else for (const row of result.QuotaUsage || result.Usages || result.Details || []) {
    const level = String(row.Level || row.Type || row.Period || row.Label || row.Window || "").toLowerCase();
    const id = ["session", "5h", "fivehour", "five_hour", "rolling_5h"].includes(level) ? "five_hour" : ["weekly", "week", "7d"].includes(level) ? "weekly" : ["monthly", "month"].includes(level) ? "monthly" : null;
    const percent = numeric(row.Percent ?? row.UsedPercent ?? row.UsagePercent);
    if (id && percent != null) tiers.push({ id, label: level, usedPercent: percent, resetsAt: reset(row.ResetTime ?? row.ResetTimestamp) });
  }
  return tiers;
}
// Agent Plan and Coding Plan share one AccessKey pair, so the card's base URL
// path decides which plan is queried. Probing Agent Plan first showed its usage
// on every Coding Plan card of an account holding both (cc-switch fbfddb8c). A
// URL naming neither plan keeps the two-step probe.
function volcActions(baseUrl) {
  const path = new URL(baseUrl).pathname;
  const under = prefix => path === prefix || path.startsWith(`${prefix}/`);
  if (under("/api/plan")) return ["GetAFPUsage"];
  if (under("/api/coding")) return ["GetCodingPlanUsage"];
  return ["GetAFPUsage", "GetCodingPlanUsage"];
}
async function volc({ baseUrl, provider, fetchImpl = fetch }) {
  const fields = provider.meta?.quotaCredentials || {};
  if (!fields.accessKeyId || !fields.secretAccessKey) throw new Error("Configure Volcengine AccessKey ID and Secret for quota queries");
  const region = new URL(baseUrl).hostname.split(".").find(part => /^(cn|ap)-[\w-]+$/.test(part)) || "cn-beijing";
  for (const action of volcActions(baseUrl)) {
    const signed = sign({ ak: fields.accessKeyId, sk: fields.secretAccessKey, region, action });
    const body = await request(signed.url, { method: "POST", headers: signed.headers, body: "" }, fetchImpl);
    const error = body.ResponseMetadata?.Error || body.Error;
    if (error && /auth|signature|denied|forbidden|credential|token/i.test(error.Code || "")) { const failure = new Error("Volcengine quota credentials or permissions were rejected"); failure.code = "AUTH_EXPIRED"; throw failure; }
    if (error) continue;
    const tiers = parseVolc(body, action); if (tiers.length) return { plan: action === "GetAFPUsage" ? "Agent Plan" : "Coding Plan", tiers };
  }
  throw new Error("No Volcengine plan usage was returned");
}
function parseZhipu(body) {
  if (!body || body.success === false || (body.code != null && numeric(body.code) !== 200)) throw new Error("Zhipu quota query failed");
  const rows = Array.isArray(body.data?.limits) ? body.data.limits : Array.isArray(body.limits) ? body.limits : [];
  const tiers = rows.slice(0, 128).flatMap((row, index) => {
    if (!row || typeof row !== "object" || !["tokens_limit", "credit_limit", "time_limit"].includes(String(row.type).toLowerCase())) return [];
    const allowance = numeric(row.usage), consumed = numeric(row.currentValue), remaining = numeric(row.remaining), percentage = numeric(row.percentage);
    const usedPercent = allowance > 0 && (remaining != null || consumed != null)
      ? (remaining != null ? allowance - remaining : consumed) / allowance * 100 : percentage;
    if (usedPercent == null) return [];
    const unit = numeric(row.unit), count = numeric(row.number);
    const seconds = unit === 6 ? 604800 : unit === 3 ? (count > 0 ? count : 5) * 3600 : null;
    const id = String(row.type).toLowerCase() === "time_limit" ? "mcp" : seconds === 18000 ? "five_hour" : seconds === 604800 ? "weekly" : `unknown_${index}`;
    return [{ id, label: id, usedPercent: Math.max(0, Math.min(100, usedPercent)), resetsAt: reset(row.nextResetTime), ...(seconds ? { windowSeconds: seconds } : {}) }];
  }).sort((a, b) => (a.windowSeconds ?? Infinity) - (b.windowSeconds ?? Infinity));
  if (!tiers.length) throw new Error("Unrecognized Zhipu quota");
  return { plan: body.data?.level || "Coding Plan", tiers };
}
async function zhipu({ baseUrl, apiKey, fetchImpl = fetch }) {
  const parsed = new URL(baseUrl), hostname = parsed.hostname.toLowerCase();
  if (parsed.protocol !== "https:" || !["open.bigmodel.cn", "dev.bigmodel.cn", "api.z.ai"].includes(hostname) || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) throw new Error("Unsupported Zhipu quota origin");
  const cn = hostname.endsWith("bigmodel.cn");
  const origin = `https://${hostname}`;
  const options = { headers: { Authorization: apiKey, Accept: "application/json" } };
  const body = await request(`${origin}/api/monitor/usage/quota/limit`, options, fetchImpl);
  const msg = String(body.msg || "").toLowerCase();
  if (body.success === false && msg.replace(/[\s_-]/g, "").includes("codingplan") && /不存在|没有|未开通|not exist|not found|not have|doesn't have|no coding plan|not subscribed/.test(msg)) {
    const balance = await request(`${origin}/api/biz/account/query-customer-account-report`, options, fetchImpl);
    const amount = numeric(balance.data?.availableBalance ?? balance.data?.balance);
    if (balance.success === false || amount == null) throw new Error("Unrecognized Zhipu balance");
    return { kind: "balance", balances: [{ label: cn ? "Zhipu GLM" : "Z.ai", remaining: amount, unit: cn ? "CNY" : "USD", isValid: true }] };
  }
  return parseZhipu(body);
}
// Kimi For Coding (cc-switch query_kimi_at): the coding-plan /usages
// endpoint, queried with the row's own API key (or an official OAuth token).
function parseKimi(body) { return require("../kimi-usage").parseKimiTiers(body); }
async function kimi({ baseUrl, apiKey, fetchImpl = fetch }) {
  const base = String(baseUrl || "").trim().replace(/\/$/, "");
  if (!base) throw new Error("Kimi quota needs a base URL");
  const body = await request(`${base}/usages`, { headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" } }, fetchImpl);
  const tiers = parseKimi(body);
  if (!tiers.length) throw new Error("No Kimi plan usage was returned");
  const booster = require("../kimi-usage").parseKimiBooster(body);
  return { plan: "Kimi Coding Plan", tiers, ...(booster ? { booster } : {}) };
}

module.exports = { sign, parseVolc, parseZhipu, volc, zhipu, parseKimi, kimi, ollama: require("../ollama-cloud-quota").query, parseOllama: require("../ollama-cloud-quota").parse };
