"use strict";
// Fixed console issuers only; callers supply no user-controlled endpoint.
const HOSTS = new Set(["t.qianwenai.com", "cli.qianwenai.com", "cs-data.qianwenai.com", "console.bce.baidu.com"]);
const fail = code => Object.assign(new Error(code), { code });
const number = value => (typeof value === "number" || typeof value === "string" && value.trim()) && Number.isFinite(Number(value)) ? Number(value) : null;
function timestamp(value) {
  const numeric = number(value);
  if (numeric !== null) return numeric > 0 && Number.isFinite(new Date(numeric < 1e12 ? numeric * 1000 : numeric).getTime()) ? new Date(numeric < 1e12 ? numeric * 1000 : numeric).toISOString() : null;
  if (typeof value !== "string") return null;
  let text = value.trim();
  if (/^\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d:\d\d(?:\.\d+)?)?$/.test(text)) text = text.replace(" ", "T") + (text.length === 10 ? "T00:00:00" : "") + "+08:00";
  return Number.isFinite(Date.parse(text)) ? new Date(text).toISOString() : null;
}
function deadline(signal, milliseconds = 15000) { return signal ? AbortSignal.any([signal, AbortSignal.timeout(milliseconds)]) : AbortSignal.timeout(milliseconds); }
async function request(url, options = {}, { fetchImpl = fetch, signal, allowStatuses = [], loginStatusText = false } = {}) {
  const target = new URL(url);
  if (target.protocol !== "https:" || !HOSTS.has(target.hostname) || target.username || target.password || target.port && target.port !== "443") throw fail("CLOUD_PLAN_ORIGIN");
  const requestSignal = deadline(signal);
  requestSignal.throwIfAborted();
  const response = await fetchImpl(target.href, { ...options, redirect: "manual", signal: requestSignal });
  if (!response.ok && !allowStatuses.includes(response.status)) {
    await response.body?.cancel().catch(() => {});
    throw fail(response.status >= 300 && response.status < 400 || [401, 403].includes(response.status) ? "AUTH_EXPIRED" : response.status === 429 ? "CLOUD_PLAN_RATE_LIMIT" : "CLOUD_PLAN_HTTP");
  }
  let size = 0; const chunks = [];
  for await (const chunk of response.body || []) {
    requestSignal.throwIfAborted(); size += chunk.length;
    if (size > 1024 * 1024) throw fail("CLOUD_PLAN_RESPONSE_LIMIT");
    chunks.push(chunk);
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)).replace(/^\uFEFF/, "");
  let body;
  try { body = JSON.parse(text); } catch {
    // The official Qwen client accepts these words in HTTP error replies.
    // Never return the raw body (it may contain credentials).
    const status = loginStatusText && response.status === 400 && text.match(/\b(expired_token|expired|access_denied|slow_down|authorization_pending)\b/i)?.[1]?.toLowerCase();
    if (status) body = { status };
    else throw fail(/<html/i.test(text.slice(0, 2048)) ? "AUTH_EXPIRED" : "CLOUD_PLAN_UNKNOWN");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw fail("CLOUD_PLAN_UNKNOWN");
  return { body, status: response.status, cookies: response.headers.getSetCookie?.() || [] };
}
module.exports = { request, number, timestamp, deadline, fail };
