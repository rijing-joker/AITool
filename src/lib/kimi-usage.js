"use strict";

// One interpretation for official accounts, API-key plans and the Limits page.
// Monthly code usage is part of the total month, never another allowance.
function number(value) {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
function reset(value) {
  const numeric = number(value);
  const ms = numeric !== null && numeric > 0 ? numeric < 1e11 ? numeric * 1000 : numeric
    : typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) && Number.isFinite(new Date(ms).getTime()) ? new Date(ms).toISOString() : null;
}
function resetsAt(value) {
  for (const key of ["resetTime", "resetAt", "reset_at", "reset_time"]) {
    const parsed = reset(value?.[key]);
    if (parsed) return parsed;
  }
  return null;
}
function oldTier(data, id, label) {
  if (!data || typeof data !== "object") return null;
  const limit = Number(data.limit), remaining = Number(data.remaining);
  if (data.limit == null || data.remaining == null || !Number.isFinite(limit) || !Number.isFinite(remaining) || limit <= 0 || remaining < 0) return null;
  return { id, label, usedPercent: limit > 0 ? Math.min(100, Math.max(0, (limit - remaining) / limit * 100)) : 0, resetsAt: resetsAt(data) };
}
function parseKimiTiers(body) {
  const tiers = new Map();
  for (const item of Array.isArray(body?.limits) ? body.limits : []) {
    const unit = String(item?.window?.unit ?? item?.unit ?? "").toUpperCase();
    const count = number(item?.window?.number ?? item?.number) ?? 1;
    const monthly = unit.includes("MONTH") || (unit.includes("DAY") && count >= 28);
    const weekly = unit.includes("WEEK") || (unit.includes("DAY") && count >= 7);
    const tier = oldTier(item?.detail, monthly ? "monthly_limit" : weekly ? "weekly_limit" : "five_hour", monthly ? "Month" : weekly ? "weekly" : "5h");
    if (tier) tiers.set(tier.id, tier);
  }
  const weekly = oldTier(body?.usage, "weekly_limit", "weekly");
  if (weekly) tiers.set(weekly.id, weekly);
  const usages = body?.usages;
  for (const [key, id, label] of [["limit_5h", "five_hour", "5h"], ["limit_7d", "weekly_limit", "weekly"], ["limit_month_total", "monthly_limit", "Month"], ["limit_month_code", "monthly_limit", "Month"]]) {
    if (key === "limit_month_code" && (usages?.limit_month_total != null || usages?.limitMonthTotal != null)) continue;
    const camel = key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
    const value = usages?.[key] ?? usages?.[camel];
    const ratio = number(value?.used_ratio ?? value?.usedRatio);
    if (!value || ratio === null || ratio < 0) continue;
    tiers.set(id, { id, label, usedPercent: Math.min(100, ratio * 100), resetsAt: resetsAt(value) });
  }
  return [...tiers.values()];
}
// Magpie aa3d11d5b79c / Kimi managed-usage: currency cents scaled by 1e6.
// amount is the purchased amount; only amountLeft represents usable credit.
function parseKimiBooster(body) {
  const wallet = body?.booster_wallet ?? body?.boosterWallet;
  const balance = wallet?.balance;
  if (balance?.type !== "BOOSTER" || balance.unit !== "UNIT_CURRENCY" || !(number(balance.amount) > 0)) return null;
  const left = number(balance.amountLeft ?? balance.amount_left);
  if (left !== null && left < 0) return null;
  const currency = wallet.monthlyChargeLimit?.currency ?? wallet.monthly_charge_limit?.currency
    ?? wallet.monthlyUsed?.currency ?? wallet.monthly_used?.currency ?? "USD";
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return null;
  return { remaining: left === null ? 0 : Math.round(left / 1e6) / 100, unit: currency, isValid: true };
}
module.exports = { parseKimiTiers, parseKimiBooster };
