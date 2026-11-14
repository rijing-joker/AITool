import React, { useMemo, useRef, useState } from "react";
import { copy } from "../lib/copy";
import { getLocalApiAuthHeaders } from "../lib/local-api-auth";
import { authFileCooldownResetIndex, authFileName, isOAuthCredentialFile, providerKeyForFile, providerLabelForFile } from "../lib/easy-auth";
import { loadPluginQuota, supportsPluginQuota } from "../lib/plugin-credential-quota";
import { usePrivacyText } from "../lib/proxy-privacy";
import { Button } from "../ui/components";
const stamp = file => JSON.stringify([file.tagIdentity, authFileCooldownResetIndex(file), file.id_token?.chatgpt_account_id]);
export function ProxyQuotaOverview({ files }) {
  const display = usePrivacyText(), [query, setQuery] = useState(""), [sort, setSort] = useState("name"), [page, setPage] = useState(0), [quotas, setQuotas] = useState({}), [busy, setBusy] = useState(""), [error, setError] = useState("");
  const operation = useRef(false), currentFiles = useRef(files); currentFiles.current = files;
  const rows = useMemo(() => files.filter(isOAuthCredentialFile).filter(file => providerKeyForFile(file) === "codex" || supportsPluginQuota(file)).map(file => ({ file, key: stamp(file), name: display(file.email || file.account || authFileName(file)), provider: providerLabelForFile(file) })).filter(row => `${row.name} ${row.provider}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => {
    if (sort === "recovery") {
      const reset = row => Math.min(...(quotas[row.key]?.rows || []).map(item => Date.parse(item.reset)).filter(Number.isFinite), Infinity);
      const delta = reset(a) - reset(b); if (Number.isFinite(delta) && delta) return delta;
      if (reset(a) !== reset(b)) return Number.isFinite(reset(a)) ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  }), [files, display, query, quotas, sort]);
  const pages = Math.max(1, Math.ceil(rows.length / 20)), actualPage = Math.min(page, pages - 1);
  const load = async row => {
    if (operation.current) return; operation.current = true; setBusy(row.key); setError("");
    try {
      let quota;
      if (providerKeyForFile(row.file) === "codex") {
        const response = await fetch("/api/proxy/codex-account-quota", { method: "POST", headers: { ...await getLocalApiAuthHeaders(), "content-type": "application/json" }, body: JSON.stringify({ authIndex: authFileCooldownResetIndex(row.file), identity: row.file.tagIdentity }) });
        const result = await response.json(); if (!response.ok || !result.ok) throw new Error(result.error || copy("proxy.creds.quota.error")); quota = result.quota;
      } else quota = { rows: await loadPluginQuota(row.file) };
      if (currentFiles.current.some(file => stamp(file) === row.key && file.disabled !== true)) setQuotas(current => ({ ...current, [row.key]: quota }));
    } catch (reason) { setError(reason.message); } finally { operation.current = false; setBusy(""); }
  };
  return <details className="rounded-xl border border-oai-gray-200 p-3 dark:border-oai-gray-800">
    <summary className="min-h-10 cursor-pointer text-sm font-semibold">{copy("proxy.quota.overview")}</summary>
    <div className="my-3 flex flex-wrap gap-2"><input type="search" aria-label={copy("proxy.quota.search")} placeholder={copy("proxy.quota.search")} value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} className="h-10 min-w-0 flex-1 rounded-lg border border-oai-gray-300 bg-transparent px-3 text-sm dark:border-oai-gray-700" /><select aria-label={copy("proxy.quota.sort")} value={sort} onChange={event => { setSort(event.target.value); setPage(0); }} className="h-10 max-w-full rounded-lg border border-oai-gray-300 bg-transparent px-3 text-sm dark:border-oai-gray-700"><option value="name">{copy("proxy.quota.name")}</option><option value="recovery">{copy("proxy.quota.recovery")}</option></select></div>
    {error ? <p role="alert" className="mb-2 text-xs text-red-600 dark:text-red-400">{error}</p> : null}
    {!rows.length ? <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("proxy.accounts.empty")}</p> : rows.slice(actualPage * 20, actualPage * 20 + 20).map(row => <div key={row.key} className="flex flex-wrap items-start justify-between gap-3 border-t border-oai-gray-200 py-3 dark:border-oai-gray-800">
      <div className="min-w-0 flex-1"><p className="break-words text-sm font-medium">{row.name}</p><p className="text-xs text-oai-gray-600 dark:text-oai-gray-400">{row.provider}</p>
        {quotas[row.key]?.rows.map((item, index) => <p key={index} className="mt-1 text-xs tabular-nums text-oai-gray-600 dark:text-oai-gray-400">{item.label} · {item.remainingPercent == null ? item.detail || copy("shared.placeholder.short") : copy("pswitch.agy.account.remaining", { value: Math.round(item.remainingPercent) })}{item.reset && Number.isFinite(Date.parse(item.reset)) ? ` · ${new Date(item.reset).toLocaleString()}` : ""}</p>)}
        {quotas[row.key]?.subscriptionActiveUntil ? <p className="mt-1 text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy("proxy.quota.subscription", { time: new Date(quotas[row.key].subscriptionActiveUntil).toLocaleString() })}</p> : null}
      </div><Button size="sm" variant="secondary" disabled={Boolean(busy) || row.file.disabled === true} onClick={() => void load(row)}>{copy(busy === row.key ? "pswitch.quota.loading" : "proxy.creds.quota.query")}</Button>
    </div>)}
    <div className="mt-3 flex flex-wrap items-center justify-end gap-2"><span className="text-xs tabular-nums text-oai-gray-600 dark:text-oai-gray-400">{copy("proxy.quota.page", { page: actualPage + 1, pages })}</span><Button size="sm" variant="secondary" disabled={!actualPage} onClick={() => setPage(actualPage - 1)}>{copy("proxy.quota.previous")}</Button><Button size="sm" variant="secondary" disabled={actualPage + 1 >= pages} onClick={() => setPage(actualPage + 1)}>{copy("proxy.quota.next")}</Button></div>
  </details>;
}
