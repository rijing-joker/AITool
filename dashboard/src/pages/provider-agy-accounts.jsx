import React, { useCallback, useEffect, useRef, useState } from "react";
import { copy } from "../lib/copy";
import { getLocalApiAuthHeaders } from "../lib/local-api-auth";
import { Button, Card, ConfirmModal } from "../ui/components";
import { useVisiblePolling } from "../hooks/use-visible-polling";
import { usePrivacyText } from "../lib/proxy-privacy";

function accountError(error) {
  const code = error.code || error.message || "";
  const key = /SCOPE/.test(code) ? "scope" : /CONFLICT/.test(code) ? "conflict" : /CHANGED|CONFIRMATION_REQUIRED/.test(code) ? "changed" : /RECOVERY_REQUIRED/.test(code) ? "recovery" : /TOO_LARGE/.test(code) ? "size" : /FORMAT|INVALID|PRIVATE_PATH/.test(code) ? "format" : /UNVERIFIED|UNAVAILABLE|UNSUPPORTED|NATIVE_(?:READ|WRITE|TIMEOUT)|WINDOWS_(?:BUSY|TIMEOUT|NATIVE_FAILED)/.test(code) ? "unavailable" : /REAUTH|expired/.test(code) ? "expired" : "failed";
  return copy(`pswitch.agy.account.error.${key}`);
}
async function api(route = "", method = "GET", body, signal) {
  const response = await fetch(`/api/provider-switch/agy/accounts${route}`, { method, signal, cache: "no-store", headers: { ...await getLocalApiAuthHeaders(), "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const payload = await response.json();
  if (!response.ok || !payload.ok) throw Object.assign(new Error(payload.error || copy("pswitch.agy.account.error.failed")), { code: payload.code, recovery: payload.recovery });
  return payload;
}
const version = data => ({ revision: data.revision, scope: data.scope, nativeRevision: data.nativeRevision });

export function ProviderAgyAccounts() {
  const [data, setData] = useState(null), [loading, setLoading] = useState(true);
  const display = usePrivacyText([...(data?.accounts?.flatMap(row => [row.email, row.name, row.id].filter(Boolean)) || []), data?.recovery?.accountId].filter(Boolean));
  const operation = useRef(false), alive = useRef(true), reader = useRef(null), activeFlow = useRef(null);
  const [busy, setBusy] = useState(false), [phase, setPhase] = useState("shared.loading"), [error, setError] = useState("");
  const [flow, setFlow] = useState(null), [quotas, setQuotas] = useState({}), [removing, setRemoving] = useState(null), [keeping, setKeeping] = useState(null);
  activeFlow.current = flow;
  const load = useCallback(async () => {
    if (!alive.current) return;
    reader.current?.abort(); const controller = new AbortController(); reader.current = controller; setLoading(true);
    try { const next = await api("", "GET", undefined, controller.signal); if (!controller.signal.aborted && alive.current) { setData(next); setError(""); } }
    catch (reason) { if (!controller.signal.aborted && alive.current) setError(accountError(reason)); }
    finally { if (!controller.signal.aborted && alive.current) setLoading(false); }
  }, []);
  useEffect(() => {
    alive.current = true; void load();
    return () => { alive.current = false; reader.current?.abort(); if (activeFlow.current) void api("/login", "DELETE", { flowId: activeFlow.current.flowId }).catch(() => {}); };
  }, [load]);
  const poll = useCallback(async signal => {
    const currentFlow = activeFlow.current;
    if (!currentFlow) return;
    try {
      const result = await api(`/login?flowId=${encodeURIComponent(currentFlow.flowId)}`, "GET", undefined, signal);
      if (!alive.current || signal.aborted || activeFlow.current?.flowId !== currentFlow.flowId) return;
      if (["pending", "working"].includes(result.status)) setFlow(current => current && current.phase !== result.status ? { ...current, phase: result.status } : current);
      else { setFlow(null); if (result.status === "success") await load(); else setError(copy("pswitch.agy.account.error")); }
    } catch (reason) { if (alive.current && !signal.aborted && activeFlow.current?.flowId === currentFlow.flowId) { setFlow(null); setError(accountError(reason)); } }
  }, [load]);
  useVisiblePolling(poll, 2000);
  const run = async (action, label = "shared.loading") => {
    if (operation.current) return; operation.current = true; setBusy(true); setPhase(label); setError("");
    try { await action(); }
    catch (reason) { if (alive.current) { setError(accountError(reason)); if (reason.recovery) setData(current => current ? { ...current, recovery: reason.recovery, currentAccountId: null, currentUnknown: true, nativeRevision: null } : current); } }
    finally { operation.current = false; if (alive.current) setBusy(false); }
  };
  const mergeInventory = inventory => { if (alive.current && inventory) setData(current => current ? { ...current, ...inventory } : current); };
  const recoveryInput = () => ({ recoveryRevision: data.recovery.revision, scope: data.scope, nativeRevision: data.nativeRevision });
  const disabled = busy || loading, otherScope = data?.recovery && data.recovery.scope !== data.scope;
  const nativeReady = data?.supported && typeof data.nativeRevision === "string";
  const availability = data?.reason === "AGY_WINDOWS_UNVERIFIED" ? "windows_pending" : data?.reason === "AGY_ACCOUNT_SCOPE_UNSUPPORTED" ? "scope_pending" : data?.supported ? "local" : data?.reason && data.reason !== "AGY_NATIVE_UNSUPPORTED" ? "error.unavailable" : "unsupported";
  return <Card className="p-4" bodyClassName="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-sm font-semibold">{copy("pswitch.agy.account.title")}</h2>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => void run(load)}>{copy("pswitch.agy.account.reload")}</Button>
        <Button size="sm" variant="secondary" disabled={disabled || !nativeReady || Boolean(flow)} onClick={() => void run(async () => { await api("/capture", "POST", version(data)); await load(); })}>{copy("pswitch.agy.account.capture")}</Button>
        <Button size="sm" variant="secondary" disabled={disabled || !data?.supported || Boolean(flow)} onClick={() => void run(async () => {
          const next = await api("/login", "POST", version(data));
          if (alive.current) setFlow({ ...next, phase: "pending" }); else await api("/login", "DELETE", { flowId: next.flowId });
        })}>{copy("pswitch.agy.account.add")}</Button>
      </div>
    </div>
    {loading && !data ? <p role="status" className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("shared.loading")}</p> : <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy(`pswitch.agy.account.${availability}`)}</p>}
    {data?.currentUnknown && !data.recovery ? <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.agy.account.unknown")}</p> : null}
    {flow ? <div className="flex flex-wrap items-center gap-3">
      <p role="status" className="w-full text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy(flow.phase === "working" ? "pswitch.agy.account.saving" : "pswitch.agy.account.waiting")}</p>
      <a href={flow.authUrl} target="_blank" rel="noreferrer" className="text-sm underline underline-offset-4">{copy("pswitch.agy.account.browser")}</a>
      <Button size="sm" variant="secondary" disabled={disabled} onClick={() => void run(async () => { await api("/login", "DELETE", { flowId: flow.flowId }); setFlow(null); await load(); })}>{copy("shared.cancel")}</Button>
    </div> : null}
    {busy ? <p role="status" className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy(phase)}</p> : null}
    {error ? <p role="alert" className="break-words text-sm text-red-700 dark:text-red-300">{error}</p> : null}
    {data?.recovery ? <section className="space-y-2 border-t border-oai-gray-200 pt-3 dark:border-oai-gray-800" aria-label={copy("pswitch.agy.account.recovery_title")}>
      <h3 className="text-sm font-semibold">{copy("pswitch.agy.account.recovery_title")}</h3>
      <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy(otherScope ? "pswitch.agy.account.recovery_other_scope" : "pswitch.agy.account.recovery_hint")}</p>
      <p className="break-all text-sm">{display(data.recovery.accountId)}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={disabled || !nativeReady || otherScope} onClick={() => void run(async () => { await api("/recover", "POST", recoveryInput()); await load(); }, "pswitch.agy.account.recovering")}>{copy("pswitch.agy.account.recover")}</Button>
        <Button size="sm" variant="secondary" disabled={disabled || !nativeReady || otherScope} onClick={() => { setError(""); setKeeping(recoveryInput()); }}>{copy("pswitch.agy.account.keep_current")}</Button>
      </div>
    </section> : null}
    {data?.accounts.length === 0 ? <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.agy.account.empty")}</p> : null}
    <ul aria-label={copy("pswitch.agy.account.title")} className="max-h-[32rem] space-y-3 overflow-y-auto">
      {data?.accounts.map(row => <li key={row.id} className="space-y-2 border-t border-oai-gray-200 pt-3 dark:border-oai-gray-800">
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-full min-w-0 break-all text-sm sm:w-auto sm:flex-1">{display(row.email || row.name || row.id)}</span>
          <Button size="sm" variant="secondary" disabled={disabled || !nativeReady || Boolean(flow) || Boolean(data.recovery) || row.id === data.currentAccountId || row.requiresReauth} onClick={() => void run(async () => { await api("/switch", "POST", { id: row.id, ...version(data) }); await load(); }, "pswitch.agy.account.switching")}>{copy(row.id === data.currentAccountId ? "pswitch.agy.account.current" : "pswitch.agy.account.switch")}</Button>
          <Button size="sm" variant="secondary" disabled={disabled} onClick={() => void run(async () => {
            const params = new URLSearchParams({ id: row.id, revision: data.revision, scope: data.scope });
            const response = await api(`/quota?${params}`); mergeInventory(response.inventory); if (alive.current) setQuotas(current => ({ ...current, [row.id]: response.quota }));
          }, "pswitch.agy.account.querying")}>{copy("pswitch.agy.account.quota")}</Button>
          <Button size="sm" variant="secondary" disabled={disabled} onClick={() => { setError(""); setRemoving({ ...row, confirmation: version(data) }); }}>{copy("pswitch.agy.account.remove")}</Button>
        </div>
        {row.requiresReauth ? <p className="text-sm text-amber-800 dark:text-amber-300">{copy("pswitch.agy.account.reauth")}</p> : null}
        {quotas[row.id]?.plan ? <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{quotas[row.id].plan}</p> : null}
        {quotas[row.id]?.groups.flatMap(group => group.buckets.map((bucket, index) => <div key={`${bucket.bucketId}:${index}`} className="flex flex-wrap justify-between gap-3 text-sm text-oai-gray-600 dark:text-oai-gray-400"><span className="min-w-0 break-all">{bucket.bucketId || group.displayName}</span><span>{bucket.remainingFraction == null ? copy("shared.placeholder.short") : copy("pswitch.agy.account.remaining", { value: Math.round(bucket.remainingFraction * 100) })}{bucket.resetTime && Number.isFinite(Date.parse(bucket.resetTime)) ? ` · ${new Date(bucket.resetTime).toLocaleString()}` : ""}</span></div>))}
      </li>)}
    </ul>
    <ConfirmModal open={Boolean(removing)} busy={busy} error={error} title={copy("pswitch.agy.account.remove")} description={<span className="break-words">{copy("pswitch.agy.account.removeHint", { account: removing ? display(removing.email || removing.name || removing.id) : "" })}</span>} confirmLabel={copy("pswitch.agy.account.remove")} cancelLabel={copy("shared.cancel")} destructive onCancel={() => setRemoving(null)} onConfirm={() => void run(async () => { const response = await api("", "DELETE", { id: removing.id, ...removing.confirmation }); mergeInventory(response.inventory); setRemoving(null); setQuotas(current => { const next = { ...current }; delete next[removing.id]; return next; }); })} />
    <ConfirmModal open={Boolean(keeping)} busy={busy} error={error} title={copy("pswitch.agy.account.keep_current")} description={copy("pswitch.agy.account.keep_hint")} confirmLabel={copy("pswitch.agy.account.keep_current")} cancelLabel={copy("shared.cancel")} destructive onCancel={() => setKeeping(null)} onConfirm={() => void run(async () => { await api("/recover", "POST", { ...keeping, keepCurrent: true }); setKeeping(null); await load(); }, "pswitch.agy.account.recovering")} />
  </Card>;
}

export function AgyAccountSelect({ value, onChange }) {
  const [data, setData] = useState(null);
  const display = usePrivacyText(data?.accounts?.flatMap(row => [row.email, row.name, row.id].filter(Boolean)) || []);
  const [error, setError] = useState("");
  useEffect(() => { const controller = new AbortController(); api("", "GET", undefined, controller.signal).then(result => { if (!controller.signal.aborted) setData(result); }).catch(reason => { if (!controller.signal.aborted) setError(accountError(reason)); }); return () => controller.abort(); }, []);
  function matchesAccount(row) { return row.id === value; }
  const missing = value && !data?.accounts.some(matchesAccount);
  return <label className="block space-y-1 text-sm">{copy("pswitch.agy.account.binding")}
    <select value={value || ""} onChange={event => onChange(event.target.value || undefined)} className="block w-full rounded-lg border border-oai-gray-200 bg-transparent p-2 dark:border-oai-gray-700">
      <option value="">{copy("pswitch.agy.account.follow")}</option>
      {data?.accounts.map(row => <option key={row.id} value={row.id} disabled={row.requiresReauth}>{display(row.email || row.name || row.id)}</option>)}
      {missing ? <option value={value}>{copy("pswitch.agy.account.missing")}</option> : null}
    </select>
    <span className="block text-sm text-oai-gray-600 dark:text-oai-gray-400">{error || copy("pswitch.agy.account.bindingHint")}</span>
  </label>;
}
