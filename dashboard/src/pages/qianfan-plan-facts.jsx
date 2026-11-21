import React from "react";
import { copy, getCopyLocale } from "../lib/copy";
const date = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(getCopyLocale()) : copy("cloud_plans.unknown");
const amount = value => value == null ? copy("cloud_plans.unknown") : new Intl.NumberFormat(getCopyLocale(), { notation: value !== 0 && (Math.abs(value) < 0.000001 || Math.abs(value) >= 1e15) ? "scientific" : "standard", maximumFractionDigits: 6 }).format(value);

function Pool({ row, plan = false }) {
  const depleted = row.remaining === 0, unavailable = row.status !== "active";
  return <li className="min-w-0 space-y-1 py-2 text-sm leading-6">
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1"><span className="break-words font-medium">{row.name || row.plan || row.nativeId || copy(plan ? "cloud_plans.qianfan_unnamed_plan" : "cloud_plans.qianfan_unnamed_pack")}</span><span className={unavailable ? "text-amber-800 dark:text-amber-300" : "text-oai-gray-600 dark:text-oai-gray-300"}>{copy(`cloud_plans.pool_status.${row.status}`)}</span></div>
    <p className={`tabular-nums ${depleted ? "text-red-700 dark:text-red-300" : "text-oai-gray-700 dark:text-oai-gray-200"}`}>{copy("cloud_plans.remaining_amount", { remaining: amount(row.remaining), total: amount(row.total), unit: row.unit ? copy(`cloud_plans.unit.${row.unit}`) : copy("cloud_plans.unknown") })}</p>
    <p className="break-words text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-300">{copy("cloud_plans.pool_expiry", { date: date(row.expiresAt) })}</p>
    <p className="text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-300">{copy(plan ? "cloud_plans.pool_renew" : "cloud_plans.pool_usable", { value: copy(`cloud_plans.flag.${(plan ? row.autoRenew : row.usable) === true ? "yes" : (plan ? row.autoRenew : row.usable) === false ? "no" : "unknown"}`) })}</p>
  </li>;
}

function Heading({ title, accountLabel }) {
  return <h4 className="sticky top-0 z-10 border-b border-oai-gray-200 bg-oai-white py-2 text-sm font-semibold dark:border-oai-gray-800 dark:bg-oai-gray-900">
    {accountLabel ? <span className="block break-words text-xs font-normal leading-5 text-oai-gray-600 dark:text-oai-gray-300">{accountLabel}</span> : null}
    <span className="block">{title}</span>
  </h4>;
}

export function QianfanPlanFacts({ quota, accountLabel }) {
  return <div className="space-y-4">
    <p className="max-w-[72ch] text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-300">{copy("cloud_plans.qianfan_pools_hint")}</p>
    <section aria-label={copy("cloud_plans.qianfan_month")}><Heading title={copy("cloud_plans.qianfan_month")} accountLabel={accountLabel} />
      {quota.status === "no_plan" ? <p className="mt-1 text-sm leading-6 text-amber-800 dark:text-amber-300">{copy("cloud_plans.qianfan_no_plan")}</p> : null}
      <ul className="divide-y divide-oai-gray-200 dark:divide-oai-gray-800">{(quota.resources || []).map(row => <Pool key={row.id} row={row} plan />)}</ul>
    </section>
    {["gift", "purchased", "promotional", "unknown"].map(kind => {
      const rows = (quota.packs || []).filter(row => { return row.kind === kind; });
      if (!rows.length) return null;
      return <section key={kind} aria-label={copy(`cloud_plans.pack_kind.${kind}`)}><Heading title={copy(`cloud_plans.pack_kind.${kind}`)} accountLabel={accountLabel} /><ul className="divide-y divide-oai-gray-200 dark:divide-oai-gray-800">{rows.map(row => <Pool key={row.id} row={row} />)}</ul></section>;
    })}
    {!quota.packs?.length ? <p className="text-sm leading-6 text-oai-gray-600 dark:text-oai-gray-300">{copy("cloud_plans.qianfan_no_packs")}</p> : null}
  </div>;
}
