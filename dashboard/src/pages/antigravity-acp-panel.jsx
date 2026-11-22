import React, { useCallback, useRef, useState } from "react";
import { Button, Card, ConfirmModal } from "../ui/components";
import { copy } from "../lib/copy";
import { getLocalApiAuthHeaders } from "../lib/local-api-auth";
import { useVisiblePolling } from "../hooks/use-visible-polling";
import { usePrivacyText } from "../lib/proxy-privacy";
import { getInitialLocalePreference, resolvePreferredLocale } from "../lib/locale";

const inputClass = "h-10 w-full rounded-lg border border-oai-gray-300 bg-transparent px-3 text-sm dark:border-oai-gray-700";
async function request(body) {
  const response = await fetch("/api/proxy/antigravity-acp", { method: body ? "POST" : "GET", cache: "no-store", headers: { ...await getLocalApiAuthHeaders(), "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  if (!data.ok || !response.ok) throw Object.assign(new Error(data.error || "ACP_FAILED"), { code: data.error });
  return data;
}
function message(error) {
  const code = error.code || "";
  const kind = /STATE_CHANGED|INTENT_CHANGED|CONTINUATION_CHANGED|MODEL_CHANGED/.test(code) ? "changed" : /GROUP|PROXY_CONFIG/.test(code) ? "group" : /BUSY|PENDING_LIMIT/.test(code) ? "busy" : /PLATFORM/.test(code) ? "platform" : /CLI_/.test(code) ? "cli" : /AUTH|ACCOUNT_REQUIRED/.test(code) ? "auth" : /TIMEOUT/.test(code) ? "timeout" : /CANCELED|OPERATION_CHANGED/.test(code) ? "canceled" : "failed";
  return copy(`proxy.acp.error.${kind}`);
}
export function AntigravityAcpPanel({ onChanged }) {
  const [data, setData] = useState(null), [path, setPath] = useState(""), [label, setLabel] = useState(""), [model, setModel] = useState("");
  const [busy, setBusy] = useState(false), [stopping, setStopping] = useState(false), [error, setError] = useState(""), [logout, setLogout] = useState(null);
  const opened = useRef(false), initialized = useRef(false), lock = useRef(false), stopLock = useRef(false), current = useRef(null);
  const draftPath = useRef(""), draftOrigin = useRef(null);
  current.current = data;
  const display = usePrivacyText(data?.accounts?.flatMap(row => [row.email, row.label, row.id].filter(Boolean)) || []);
  const load = useCallback(async (reset = false) => {
    const next = await request(); setData(next);
    if (!initialized.current || reset || draftPath.current === draftOrigin.current?.executable || next.executable === draftPath.current) { draftPath.current = next.executable; draftOrigin.current = { executable: next.executable, revision: next.revision }; setPath(next.executable); initialized.current = true; }
    return next;
  }, []);
  const poll = useCallback(async () => { if (opened.current) { try { await load(); } catch (reason) { setError(message(reason)); } } }, [load]);
  useVisiblePolling(poll, 2000);
  const run = async action => {
    if (lock.current || stopLock.current) return; lock.current = true; setBusy(true); setError("");
    try { await action(); await load(); onChanged?.(); }
    catch (reason) { setError(message(reason)); }
    finally { lock.current = false; setBusy(false); }
  };
  const stop = async () => {
    if (stopLock.current) return; stopLock.current = true; setStopping(true); setError("");
    try { setData(await request({ action: "disable" })); onChanged?.(); }
    catch (reason) { setError(message(reason)); await load().catch(() => {}); }
    finally { stopLock.current = false; setStopping(false); }
  };
  const selected = data?.accounts.find(row => row.id === data.active), nativeBusy = Boolean(data?.busy || data?.operation);
  const disabled = busy || stopping || nativeBusy, dirty = Boolean(data && path !== draftOrigin.current?.executable);
  const act = (action, extra) => request({ action, revision: current.current?.revision, ...extra });
  return <Card><details onToggle={event => {
    opened.current = event.currentTarget.open;
    if (opened.current && !initialized.current) void run(load);
  }}>
    <summary className="min-h-10 cursor-pointer text-sm font-semibold">{copy("proxy.acp.title")}<span className="mt-2 block max-w-[72ch] font-normal text-oai-gray-600 dark:text-oai-gray-400">{copy("proxy.acp.hint")}</span></summary>
    {error ? <p role="alert" className="mt-3 break-words text-sm text-red-700 dark:text-red-300">{error}</p> : null}
    {data ? <div className="mt-3 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-sm">{copy(`proxy.acp.phase.${data.phase}`)}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={disabled || dirty || !data.available || !selected || data.running} onClick={() => void run(() => act("enable"))}>{copy(data.enabled ? "proxy.acp.retry" : "proxy.acp.enable")}</Button>
          <Button size="sm" variant="secondary" disabled={stopping} onClick={() => void stop()}>{copy("proxy.acp.disable")}</Button>
          <Button size="sm" variant="secondary" disabled={disabled} onClick={() => void run(() => load(true))}>{copy(dirty ? "proxy.acp.reload_draft" : "proxy.acp.reload")}</Button>
        </div>
      </div>
      {data.pendingCalls ? <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("proxy.acp.pending", { count: data.pendingCalls })}</p> : null}
      {!data.available ? <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{data.reason ? message({ code: data.reason }) : copy("proxy.acp.error.platform")}</p> : null}
      {data.lastError && data.available && !error && !nativeBusy && !busy && !stopping ? <p role="alert" className="break-words text-sm text-red-700 dark:text-red-300">{message({ code: data.lastError })}</p> : null}
      <label className="block space-y-1 text-sm"><span>{copy("proxy.acp.cli")}</span><input value={path} onChange={event => { draftPath.current = event.target.value; setPath(event.target.value); }} className={inputClass} disabled={disabled} /></label>
      <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" disabled={disabled || !dirty} onClick={() => void run(() => request({ action: "configure", revision: draftOrigin.current.revision, executable: path }))}>{copy("shared.action.save")}</Button><p className="self-center text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("proxy.acp.cli_hint")}</p></div>
      <div className="space-y-3 border-t border-oai-gray-200 pt-3 dark:border-oai-gray-800">
        <label className="block space-y-1 text-sm"><span>{copy("proxy.acp.account")}</span><select className={inputClass} value={data.active || ""} disabled={disabled || dirty || !data.accounts.length} onChange={event => { const id = event.target.value; void run(() => act("select-account", { id })); }}><option value="" disabled>{copy("proxy.acp.empty")}</option>{data.accounts.map(row => <option key={row.id} value={row.id}>{display(row.email || row.label)}</option>)}</select></label>
        <div className="flex flex-wrap items-end gap-2"><label className="min-w-0 flex-1 space-y-1 text-sm"><span>{copy("proxy.acp.label")}</span><input maxLength={80} className={inputClass} value={label} onChange={event => setLabel(event.target.value)} disabled={disabled || !data.available} /></label><Button size="sm" variant="secondary" disabled={disabled || dirty || !data.available || !label.trim()} onClick={() => void run(async () => { await act("add-account", { label: label.trim() }); setLabel(""); })}>{copy("proxy.acp.add")}</Button></div>
        {selected ? <><p className="break-all text-sm">{display(selected.email || selected.label)}</p><p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy(selected.authenticated ? "proxy.acp.signed_in" : "proxy.acp.signed_out")}</p>
          <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" disabled={disabled || dirty || !data.available} onClick={() => void run(() => act("login"))}>{copy("proxy.acp.login")}</Button><Button size="sm" variant="secondary" disabled={disabled || dirty || !data.available} onClick={() => void run(() => act("refresh"))}>{copy("proxy.acp.refresh")}</Button><Button size="sm" variant="secondary" disabled={disabled || dirty || !data.available || !selected.authenticated} onClick={() => setLogout({ revision: data.revision, account: display(selected.email || selected.label), error: "" })}>{copy("proxy.acp.logout")}</Button></div>
          {selected.models.length ? <><label className="block space-y-1 text-sm"><span>{copy("proxy.acp.models")}</span><select className={inputClass} value={selected.models.some(row => row.id === model) ? model : selected.models[0].id} disabled={disabled} onChange={event => setModel(event.target.value)}>{selected.models.map(row => <option key={row.id} value={row.id}>{row.name} · {`acp/${row.id}`}</option>)}</select></label><div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" disabled={disabled || dirty || !data.running} onClick={() => void run(() => act("test", { model: selected.models.some(row => row.id === model) ? model : selected.models[0].id }))}>{copy("proxy.acp.test")}</Button><p className="self-center text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("proxy.acp.test_hint")}</p></div></> : <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("proxy.acp.no_models")}</p>}
        </> : <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("proxy.acp.empty")}</p>}
      </div>
      {data.operation ? <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy(`proxy.acp.operation.${data.operation.kind}`)}</p><Button size="sm" variant="secondary" disabled={stopping} onClick={() => { const id = data.operation.id; void request({ action: "cancel", id }).then(() => load()).catch(reason => setError(message(reason))); }}>{copy("shared.cancel")}</Button></div> : null}
      {data.lastInference ? <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy(data.lastInference.failed ? "proxy.acp.last_failed" : data.lastInference.usageKnown ? "proxy.acp.usage_known" : "proxy.acp.usage_unknown")}</p> : null}
      {data.lastTest ? <section className="space-y-1 border-t border-oai-gray-200 pt-3 dark:border-oai-gray-800"><h3 className="break-words text-sm font-medium">{copy("proxy.acp.test_result", { model: data.lastTest.model, time: new Date(data.lastTest.at).toLocaleString(resolvePreferredLocale(getInitialLocalePreference())) })}</h3><p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy(data.lastTest.usageKnown ? "proxy.acp.test_usage_known" : "proxy.acp.test_usage_unknown")}</p><p className="break-words text-sm">{data.lastTest.text}</p></section> : null}
      <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("proxy.acp.limits")}</p>
    </div> : <Button className="mt-3" size="sm" variant="secondary" disabled={busy} onClick={() => void run(load)}>{copy("proxy.acp.reload")}</Button>}
    <ConfirmModal open={Boolean(logout)} busy={busy || stopping} error={logout?.error || ""} title={copy("proxy.acp.logout")} description={<span className="break-words">{copy("proxy.acp.logout_hint", { account: logout?.account || "" })}</span>} confirmLabel={copy("proxy.acp.logout")} cancelLabel={copy("shared.cancel")} destructive onCancel={() => setLogout(null)} onConfirm={() => void run(async () => { try { await request({ action: "logout", revision: logout.revision }); setLogout(null); } catch (reason) { setLogout(current => current ? { ...current, error: message(reason) } : null); throw reason; } })} />
  </details></Card>;
}
