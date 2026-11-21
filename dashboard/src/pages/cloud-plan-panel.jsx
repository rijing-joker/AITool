import React, { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button, Input, Select, ConfirmModal } from "../ui/components";
import { QianwenPlanLogin } from "./qianwen-plan-login";
import { QianfanPlanFacts } from "./qianfan-plan-facts";
import { UnsavedChangesGuard } from "../ui/components/UnsavedChangesGuard";
import { cloudPlanApi } from "../lib/cloud-plan-api";
import { copy, getCopyLocale } from "../lib/copy";

export function cloudPlanError(error, kind) {
  const code = error?.code || error?.error || "";
  if (kind === "qianfan" && /AUTH_EXPIRED/.test(code)) return copy("cloud_plans.qianfan_expired");
  if (kind === "qianfan" && /CREDENTIAL|KEY|LABEL/.test(code)) return copy("cloud_plans.qianfan_credential_error");
  const key = /AUTH_EXPIRED/.test(code) ? "expired" : /AUTH_SUSPENDED/.test(code) ? "suspended" : /CHANGED/.test(code) ? "changed" : /LOCAL_AUTH/.test(code) ? "auth" : /UNKNOWN/.test(code) ? "unknown" : /LIMIT|BUSY/.test(code) ? "limit" : /CREDENTIAL|KEY|LABEL/.test(code) ? "credential" : /PRIVATE_PATH/.test(code) ? "path" : "network";
  return copy(`cloud_plans.error.${key}`);
}
function stamp(value) {
  return value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toLocaleString(getCopyLocale()) : copy("cloud_plans.unknown");
}
function amount(value) { return new Intl.NumberFormat(getCopyLocale(), { maximumFractionDigits: 2 }).format(value); }
export function CloudQuotaFacts({ quota, accountLabel }) {
  if (!quota) return null;
  return quota.resources || quota.packs ? <QianfanPlanFacts quota={quota} accountLabel={accountLabel} /> : <div className="space-y-2 text-sm leading-6">
    {quota.status === "pay_as_you_go" ? <p className="text-oai-gray-600 dark:text-oai-gray-300">{copy("cloud_plans.no_plan")}</p> : null}
    {(quota.tiers || []).map(tier => <div key={tier.nativeWindow || tier.id} className="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
      <span className="font-medium">{tier.id === "custom" ? copy("cloud_plans.window.custom", { count: tier.count, unit: copy(`cloud_plans.period.${tier.periodUnit}`) }) : copy(`cloud_plans.window.${tier.id}`)}</span>
      <span className={`tabular-nums ${tier.usedPercent >= 100 ? "text-red-700 dark:text-red-300" : tier.usedPercent >= 80 ? "text-amber-800 dark:text-amber-300" : "text-oai-gray-700 dark:text-oai-gray-200"}`}>
        {tier.remaining != null && tier.total != null ? copy("cloud_plans.remaining_amount", { remaining: amount(tier.remaining), total: amount(tier.total), unit: tier.unit }) : copy("cloud_plans.remaining_percent", { value: amount(100 - tier.usedPercent) })}
      </span>
      <span className="break-words text-oai-gray-600 dark:text-oai-gray-300">{copy("cloud_plans.reset", { date: stamp(tier.resetsAt) })}</span>
    </div>)}
    {quota.purchased ? <p className="tabular-nums text-oai-gray-700 dark:text-oai-gray-200">{copy("cloud_plans.purchased", { value: amount(quota.purchased.remaining), unit: quota.purchased.unit })}</p> : null}
  </div>;
}

export function CloudPlanPanel() {
  const [open, setOpen] = useState(false), [inventory, setInventory] = useState(null);
  const [editing, setEditing] = useState(null), [confirm, setConfirm] = useState(null);
  const [phase, setPhase] = useState(null), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [results, setResults] = useState({});
  const [loginBusy, setLoginBusy] = useState(false);
  const loginPending = useRef(false);
  const mounted = useRef(false), pending = useRef(false), generation = useRef(0), controller = useRef(null);
  const busy = Boolean(phase || loginBusy), dirty = Boolean(editing && (editing.label !== editing.initialLabel || editing.credential || editing.kind !== editing.initialKind));
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; controller.current?.abort(); }; }, []);
  const run = async (kind, id, action, mutation = false) => {
    if (pending.current || loginPending.current) return;
    pending.current = true; const own = ++generation.current, abort = new AbortController(); controller.current = abort;
    setPhase({ kind, id }); setError(""); setNotice("");
    const timeout = setTimeout(() => abort.abort(), 25000), valid = () => mounted.current && own === generation.current;
    try { await action(abort.signal, valid); }
    catch (failure) { if (valid()) setError(mutation && (!failure.code || failure.code === "CLOUD_PLAN_UNAVAILABLE") ? copy("cloud_plans.error.uncertain") : cloudPlanError(failure, editing?.kind)); }
    finally { clearTimeout(timeout); if (valid()) { pending.current = false; setPhase(null); } }
  };
  const accept = value => {
    if (inventory) setResults(previous => inventory.scope !== value.scope ? {} : Object.fromEntries(Object.entries(previous).filter(([id]) => value.accounts.some(row => row.id === id && row.revision === inventory.accounts.find(before => before.id === id)?.revision))));
    setInventory(value);
  };
  const load = () => run("loading", null, async (signal, valid) => { const value = await cloudPlanApi.list(signal); if (valid()) accept(value); });
  useEffect(() => { if (open && !inventory) void load(); }, [open]);
  const guarded = action => { if (dirty) setConfirm({ kind: "discard", action }); else action(); };
  const edit = row => guarded(() => { setEditing({ id: row?.id, kind: row?.kind || "ollama", initialKind: row?.kind || "ollama", label: row?.label || "", initialLabel: row?.label || "", credential: "", inventory }); setError(""); setNotice(""); });
  const connect = () => run("connecting", editing.id, async (signal, valid) => {
    const value = await cloudPlanApi.connect({ id: editing.id, kind: editing.kind, label: editing.label, credential: editing.credential }, editing.inventory, signal);
    if (valid()) { accept(value); setEditing(null); setResults(previous => { const next = { ...previous }; delete next[editing.id]; return next; }); setNotice(copy("cloud_plans.saved")); }
  }, true);
  const query = row => run("querying", row.id, async (signal, valid) => {
    const value = await cloudPlanApi.query(row.id, inventory, signal);
    if (valid()) { const { inventory: updated, ...result } = value.result; if (updated) accept(updated); setResults(previous => ({ ...previous, [row.id]: result })); }
  });
  const remove = row => setConfirm({ kind: "remove", action: () => run("removing", row.id, async (signal, valid) => {
    const value = await cloudPlanApi.remove(row.id, inventory, signal);
    if (valid()) { accept(value); if (editing?.id === row.id) setEditing(null); setNotice(copy("cloud_plans.removed")); }
  }, true) });
  return <>
    <UnsavedChangesGuard dirty={dirty} busy={busy} />
    <details open={open} onToggle={event => setOpen(event.currentTarget.open)} className="mt-6 rounded-xl border border-oai-gray-200 bg-oai-white dark:border-oai-gray-800 dark:bg-oai-gray-900">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-oai-brand-700 dark:focus-visible:outline-oai-brand-500 [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden className={`h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} /><h2 className="text-sm font-semibold">{copy("cloud_plans.title")}</h2>
      </summary>
      {open ? <div className="space-y-4 border-t border-oai-gray-200 p-4 dark:border-oai-gray-800">
        <p className="max-w-[72ch] text-sm leading-6 text-oai-gray-600 dark:text-oai-gray-300">{copy("cloud_plans.description")}</p>
        <p className="text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-300">{copy("cloud_plans.scope")}</p>
        <div className="flex flex-wrap gap-2"><Button disabled={busy || !inventory} onClick={() => edit(null)}>{copy("cloud_plans.add")}</Button><Button variant="secondary" disabled={busy} onClick={() => void load()}>{copy("cloud_plans.refresh")}</Button></div>
        {phase ? <p role="status" className="text-sm text-oai-gray-600 dark:text-oai-gray-300">{copy(`cloud_plans.phase.${phase.kind}`)}</p> : null}
        {error ? <p role="alert" className="break-words text-sm leading-6 text-amber-800 dark:text-amber-300">{error}</p> : null}
        {notice ? <p role="status" className="text-sm leading-6">{notice}</p> : null}
        {editing ? <form className="space-y-3 border-t border-oai-gray-200 pt-4 dark:border-oai-gray-800" onSubmit={event => { event.preventDefault(); void connect(); }}>
          <fieldset disabled={busy} className="space-y-3">
            <legend className="mb-3 text-sm font-semibold">{copy(`cloud_plans.${editing.kind}`)}</legend>
            {!editing.id ? <Select value={editing.kind} onValueChange={kind => setEditing(previous => ({ ...previous, kind, credential: "" }))} options={["ollama", "qianwen", "qianfan"].map(value => ({ value, label: copy(`cloud_plans.${value}`) }))} ariaLabel={copy("cloud_plans.kind")} disabled={busy} className="w-full sm:w-auto" /> : null}
            <label className="block text-sm font-medium">{copy("cloud_plans.label")}<Input className="mt-1 w-full" value={editing.label} maxLength={120} onChange={event => setEditing(previous => ({ ...previous, label: event.target.value }))} /></label>
            <label className="block text-sm font-medium">{copy(editing.kind === "qianwen" ? "cloud_plans.qianwen_token" : editing.kind === "qianfan" ? "cloud_plans.qianfan_cookie" : "cloud_plans.key")}<Input type="password" maxLength={editing.kind === "qianfan" ? 16384 : 4096} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} className="mt-1 w-full" value={editing.credential} onChange={event => setEditing(previous => ({ ...previous, credential: event.target.value }))} /></label>
            <p className="text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-300">{copy(editing.kind === "qianwen" ? "cloud_plans.qianwen_token_hint" : editing.kind === "qianfan" ? "cloud_plans.qianfan_cookie_hint" : editing.id ? "cloud_plans.key_keep" : "cloud_plans.key_hint")}</p>
            {editing.kind === "qianfan" ? <a href="https://console.bce.baidu.com/qianfan/resource/token-plan" target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center rounded-lg px-3 text-sm text-oai-brand-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-oai-brand-500 dark:text-oai-brand-300">{copy("cloud_plans.qianfan_console")}</a> : null}
            <div className="flex flex-wrap gap-2"><Button type="submit" disabled={!editing.label.trim() || !editing.id && !editing.credential.trim()}>{copy("cloud_plans.connect")}</Button><Button type="button" variant="secondary" onClick={() => guarded(() => setEditing(null))}>{copy("shared.cancel")}</Button></div>
          </fieldset>
          {editing.kind === "qianwen" ? <QianwenPlanLogin key={editing.id || "new"} account={editing} disabled={Boolean(phase)} canStart={() => !pending.current} onBusy={value => { loginPending.current = value; setLoginBusy(value); }} onSaved={value => { accept(value); setEditing(null); setNotice(copy("cloud_plans.login_saved")); }} /> : null}
        </form> : null}
        {inventory?.accounts.length === 0 && !editing ? <p className="text-sm text-oai-gray-600 dark:text-oai-gray-300">{copy("cloud_plans.empty")}</p> : null}
        <ul className="max-h-[32rem] divide-y divide-oai-gray-200 overflow-y-auto dark:divide-oai-gray-800">
          {(inventory?.accounts || []).map(row => {
            const result = results[row.id], quota = result?.quota || result?.lastGood || row.lastResult;
            const failure = result ? result.ok === false ? result.error : null : row.lastError;
            const stale = result?.stale || !result && row.stale;
            const queriedAt = result?.queriedAt || row.queriedAt;
            return <li key={row.id} className="space-y-3 py-4">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-3"><div className="min-w-0"><h3 className="break-words text-sm font-semibold">{row.label}</h3><p className="text-xs text-oai-gray-600 dark:text-oai-gray-300">{copy(`cloud_plans.${row.kind}`)}</p></div><div className="flex flex-wrap gap-2"><Button variant="secondary" disabled={busy} onClick={() => void query(row)}>{copy("cloud_plans.query")}</Button><Button variant="secondary" disabled={busy} onClick={() => edit(row)}>{copy("cloud_plans.edit")}</Button><Button variant="secondary" disabled={busy} onClick={() => remove(row)}>{copy("cloud_plans.remove")}</Button></div></div>
              {row.kind === "qianwen" ? <><p className="break-words text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-300">{copy("cloud_plans.account_identity", { value: row.email || row.userId || copy("cloud_plans.unknown") })}</p><p className={`break-words text-xs leading-5 ${row.expired ? "text-amber-800 dark:text-amber-300" : "text-oai-gray-600 dark:text-oai-gray-300"}`}>{copy("cloud_plans.access_expiry", { date: stamp(row.expiresAt) })}</p></> : null}
              {failure ? <p role="alert" className="break-words text-sm leading-6 text-amber-800 dark:text-amber-300">{cloudPlanError({ code: failure }, row.kind)}</p> : null}
              {stale && quota ? <p className="text-xs leading-5 text-amber-800 dark:text-amber-300">{copy("cloud_plans.stale", { date: stamp(queriedAt) })}</p> : null}
              <CloudQuotaFacts quota={quota} accountLabel={row.label} />
              {!quota && !result ? <p className="text-xs text-oai-gray-600 dark:text-oai-gray-300">{copy("cloud_plans.query_hint")}</p> : null}
              {!stale && quota && queriedAt ? <p className="text-xs text-oai-gray-600 dark:text-oai-gray-300">{copy("cloud_plans.queried", { date: stamp(queriedAt) })}</p> : null}
            </li>;
          })}
        </ul>
      </div> : null}
    </details>
    <ConfirmModal open={Boolean(confirm)} destructive={confirm?.kind === "remove"} title={copy(confirm?.kind === "remove" ? "cloud_plans.remove_title" : "shared.unsaved.title")} description={copy(confirm?.kind === "remove" ? "cloud_plans.remove_hint" : "shared.unsaved.description")} confirmLabel={copy(confirm?.kind === "remove" ? "cloud_plans.remove" : "shared.unsaved.discard")} cancelLabel={copy("shared.cancel")} busy={busy} onCancel={() => setConfirm(null)} onConfirm={() => { const action = confirm?.action; setConfirm(null); action?.(); }} />
  </>;
}
