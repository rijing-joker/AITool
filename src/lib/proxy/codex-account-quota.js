"use strict";
const { identity } = require("./credential-tags");
const indexOf = row => String(row.auth_index ?? row.authIndex ?? "").trim();
function instant(value) {
  const numeric = typeof value === "number" ? value : typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : null;
  if (numeric !== null && numeric <= 0) return null;
  const ms = numeric === null ? Date.parse(value) : numeric < 1e12 ? numeric * 1000 : numeric;
  return Number.isFinite(ms) && Number.isFinite(new Date(ms).getTime()) ? new Date(ms).toISOString() : null;
}
async function query(authIndex, selected, { request = require("./management").request } = {}) {
  if (typeof authIndex !== "string" || !authIndex || typeof selected !== "string" || !/^[a-f0-9]{64}$/.test(selected)) throw new Error("Select a current Codex account");
  async function resolve() {
    const result = await request("GET", "/v8/management/credentials");
    const rows = Array.isArray(result.data) ? result.data : result.data?.files || result.data?.credentials || [];
    if (!result.ok || !Array.isArray(rows)) throw new Error("Read current credentials before querying quota");
    const matches = rows.filter(row => indexOf(row) === authIndex && identity(row) === selected && (row.provider || row.type) === "codex" && row.disabled !== true);
    if (matches.length !== 1) throw new Error("Codex account changed; reload credentials");
    return matches[0];
  }
  const account = await resolve(), metadata = account.id_token || {};
  const accountId = metadata.chatgpt_account_id || account.chatgpt_account_id;
  const header = { Authorization: "Bearer $TOKEN$", Accept: "application/json", "User-Agent": "codex-tui/0.167.0" };
  if (typeof accountId === "string" && accountId) header["Chatgpt-Account-Id"] = accountId;
  async function call(url) {
    const result = await request("POST", "/v8/management/requests/api-call", { body: { authIndex, method: "GET", url, header }, timeoutMs: 10000 });
    const status = Number(result.data?.status_code ?? result.data?.statusCode);
    if (!result.ok || status < 200 || status >= 300) throw new Error(`Codex quota failed (HTTP ${status || result.status})`);
    const body = result.data.body ?? result.data.bodyText;
    return typeof body === "string" ? JSON.parse(body) : body;
  }
  const usage = await call("https://chatgpt.com/backend-api/wham/usage");
  let subscriptionActiveUntil = instant(metadata.chatgpt_subscription_active_until);
  if (typeof accountId === "string" && accountId) {
    await resolve();
    try { const subscription = await call(`https://chatgpt.com/backend-api/subscriptions?account_id=${encodeURIComponent(accountId)}`); subscriptionActiveUntil = instant(subscription.active_until ?? subscription.activeUntil) || subscriptionActiveUntil; } catch { /* Optional live expiry retains credential metadata. */ }
  }
  const fresh = await resolve();
  if ((fresh.id_token?.chatgpt_account_id || fresh.chatgpt_account_id) !== accountId) throw new Error("Codex workspace changed; reload credentials");
  const rows = [];
  for (const [key, seconds] of [["primary_window", 18000], ["secondary_window", 604800]]) {
    const window = usage?.rate_limit?.[key];
    if (!window) continue;
    rows.push({ label: key === "primary_window" ? "5h" : "Weekly", remainingPercent: typeof window.used_percent === "number" && Number.isFinite(window.used_percent) ? Math.max(0, Math.min(100, 100 - window.used_percent)) : null, reset: instant(window.reset_at), windowSeconds: window.limit_window_seconds || seconds });
  }
  return { rows, plan: typeof usage?.plan_type === "string" ? usage.plan_type : null, subscriptionActiveUntil };
}
module.exports = { query, instant };
