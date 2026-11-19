"use strict";

// Ollama /api/balance contract: cc-switch 09678477ec19947f1ea67966a49271a1dddd308c
// and Magpie 81c666e1c23ec2ca550bd404a0d7891a862569c6 (retained MIT notices).
const ENDPOINT = "https://ollama.com/api/balance";
const fail = code => Object.assign(new Error(code), { code });
const number = value => (typeof value === "number" || typeof value === "string" && value.trim()) && Number.isFinite(Number(value)) ? Number(value) : null;
const timestamp = value => typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
function matches(baseUrl) {
  try {
    const url = new URL(baseUrl);
    return url.protocol === "https:" && url.hostname === "ollama.com" && (!url.port || url.port === "443") && !url.username && !url.password;
  } catch { return false; }
}
function parse(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw fail("OLLAMA_QUOTA_UNKNOWN");
  const included = body.included, allowance = number(included?.allowance_usd), remaining = number(included?.balance_usd), purchased = number(body.purchased?.balance_usd);
  const tiers = [];
  if (allowance > 0 && remaining !== null) {
    const from = timestamp(included?.period?.from), until = timestamp(included?.period?.until);
    tiers.push({ id: "included", usedPercent: Math.max(0, Math.min(100, (allowance - remaining) / allowance * 100)), remaining, total: allowance, unit: "USD", resetsAt: until, periodStart: from, windowSeconds: from && until && Date.parse(until) > Date.parse(from) ? (Date.parse(until) - Date.parse(from)) / 1000 : null });
  } else {
    for (const [field, id] of [["session", "session"], ["weekly", "weekly"]]) {
      const left = number(included?.[field]?.remaining_percent);
      if (left !== null && left >= 0 && left <= 100) tiers.push({ id, usedPercent: 100 - left, resetsAt: timestamp(included[field].resets_at), ...(id === "weekly" ? { windowSeconds: 604800 } : {}) });
    }
  }
  const noPlan = tiers.length === 0 && (allowance === 0 || included == null && purchased !== null);
  if (!tiers.length && !noPlan) throw fail("OLLAMA_QUOTA_UNKNOWN");
  return { plan: null, status: noPlan ? "pay_as_you_go" : "active", tiers, ...(purchased !== null ? { purchased: { remaining: purchased, unit: "USD" } } : {}) };
}
async function query({ baseUrl = "https://ollama.com", apiKey, fetchImpl = fetch, signal } = {}) {
  if (!matches(baseUrl)) throw fail("OLLAMA_QUOTA_ORIGIN");
  if (typeof apiKey !== "string" || !apiKey || apiKey.length > 4096 || /[\s\u0000-\u001f\u007f]/.test(apiKey)) throw fail("OLLAMA_QUOTA_KEY");
  const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000);
  const response = await fetchImpl(ENDPOINT, { headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" }, redirect: "error", signal: requestSignal });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw fail(response.status === 401 ? "AUTH_EXPIRED" : response.status === 403 ? "AUTH_SUSPENDED" : response.status === 429 ? "OLLAMA_QUOTA_RATE_LIMIT" : "OLLAMA_QUOTA_HTTP");
  }
  let size = 0; const chunks = [];
  try {
    for await (const chunk of response.body || []) {
      requestSignal.throwIfAborted(); size += chunk.length;
      if (size > 512 * 1024) throw fail("OLLAMA_QUOTA_LIMIT");
      chunks.push(chunk);
    }
    return parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } catch (error) { if (error.code) throw error; throw fail("OLLAMA_QUOTA_UNKNOWN"); }
}
module.exports = { ENDPOINT, matches, parse, query };
