import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, RefreshCw, Square, X } from "lucide-react";
import { Button, Select } from "../ui/components";
import { copy } from "../lib/copy";
import { fixedTaskApi } from "../lib/fixed-task-api";
import { usePrivacyText } from "../lib/proxy-privacy";
import { useCostFormatter } from "../hooks/useCostFormatter";
import { useLocale } from "../hooks/useLocale";
import { useVisiblePolling } from "../hooks/use-visible-polling";

const emptyChoice = { group: "", key: "", model: "" };
const fixedTaskIds = ["squares-64", "arithmetic", "tool-sum", "tool-label"];
const activePhase = value => ["queued", "running"].includes(value);
function errorCopy(error) {
  const code = error instanceof Error ? error.message : "";
  return copy(/SESSION_ID_REQUIRED/.test(code) ? "proxy.fixed.error_session"
    : /TARGET_CHANGED|REVISION_REQUIRED|PREVIEW_EXPIRED|PREVIEW_USED/.test(code) ? "proxy.fixed.error_changed"
    : /UPDATE_REQUIRED/.test(code) ? "proxy.fixed.error_update"
    : /QUEUE_FULL|PREVIEW_LIMIT|INVENTORY_LIMIT|HISTORY_LIMIT/.test(code) ? "proxy.fixed.error_limit"
    : /OTHER_SERVER/.test(code) ? "proxy.fixed.error_other_server" : "proxy.fixed.error");
}
export function FixedTaskPanel() {
  const [open, setOpen] = useState(false), [catalog, setCatalog] = useState(null), [catalogPhase, setCatalogPhase] = useState("idle"), [catalogError, setCatalogError] = useState("");
  const [choice, setChoice] = useState(emptyChoice), [repeats, setRepeats] = useState(1), [timeout, setTimeout] = useState(15);
  const [preview, setPreview] = useState(null), [action, setAction] = useState(null), [jobs, setJobs] = useState([]), [historyPhase, setHistoryPhase] = useState("idle"), [selection, setSelection] = useState(null);
  const catalogRef = useRef(null), catalogController = useRef(null), prepareController = useRef(null), mutation = useRef(false), mounted = useRef(false), generation = useRef(0);
  const display = usePrivacyText(), { resolvedLocale } = useLocale(), formatCost = useCostFormatter();
  const [now, setNow] = useState(Date.now), [mutationBusy, setMutationBusy] = useState(false);
  const scope = JSON.stringify([catalog?.revision, choice, repeats, timeout]);
  const group = catalog?.groups.find(group => `${group.section}:${group.groupIndex}` === choice.group);
  const key = group?.keys.find(key => String(key.keyIndex) === choice.key);
  const model = group?.models.find(model => model.alias === choice.model);
  const target = group && key?.enabled && model ? { section: group.section, groupIndex: group.groupIndex, keyIndex: key.keyIndex, model: model.alias, revision: catalog.revision } : null;
  const scopeRef = useRef(scope); scopeRef.current = scope;
  const currentPreview = preview?.scope === scope ? preview.value : null, currentAction = action?.scope === scope ? action : null;
  const busy = mutationBusy;
  const previewExpired = currentPreview && currentPreview.expiresAt <= now;
  const selected = selection?.scope === scope ? jobs.find(job => job.id === selection.id) : null;
  const number = value => value == null ? "—" : new Intl.NumberFormat(resolvedLocale, { maximumFractionDigits: 2 }).format(value);
  const wait = value => value == null ? "—" : copy("proxy.performance.wait_value", { value: number(value) });
  const speed = value => value == null ? "—" : copy("proxy.performance.speed_value", { value: number(value) });
  const money = value => formatCost(value, true) ?? copy("proxy.fixed.cost_unknown");
  const date = value => {
    const timestamp = typeof value === "number" ? value : Date.parse(value);
    return value != null && Number.isFinite(timestamp) && Number.isFinite(new Date(timestamp).getTime()) ? new Date(timestamp).toLocaleString(resolvedLocale) : "—";
  };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; generation.current++; catalogController.current?.abort(); prepareController.current?.abort(); };
  }, []);
  useEffect(() => { generation.current++; prepareController.current?.abort(); }, [scope]);
  useEffect(() => {
    if (!currentPreview) return;
    setNow(Date.now());
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, currentPreview.expiresAt - Date.now()) + 1);
    return () => window.clearTimeout(timer);
  }, [currentPreview]);
  const loadCatalog = useCallback(async () => {
    catalogController.current?.abort();
    const controller = new AbortController(); catalogController.current = controller;
    const valid = () => mounted.current && !controller.signal.aborted && catalogController.current === controller;
    setCatalogPhase("loading"); setCatalogError("");
    try {
      const value = await fixedTaskApi.targets(controller.signal); if (!valid()) return;
      if (!Array.isArray(value?.groups) || !value.revision) throw new Error();
      if (catalogRef.current && catalogRef.current.revision !== value.revision) { setChoice(emptyChoice); setPreview(null); setSelection(null); }
      catalogRef.current = value; setCatalog(value); setCatalogPhase("ready");
    } catch (error) { if (valid()) { setCatalogPhase("error"); setCatalogError(errorCopy(error)); } }
  }, []);
  useEffect(() => { if (!open) return; void loadCatalog(); return () => { catalogController.current?.abort(); prepareController.current?.abort(); }; }, [open, loadCatalog]);
  const loadHistory = useCallback(async signal => {
    if (!open) return false;
    try { const result = await fixedTaskApi.list(signal); if (signal.aborted || !mounted.current) return false; if (!Array.isArray(result?.jobs)) throw new Error(); setJobs(result.jobs); setHistoryPhase("ready"); return true; }
    catch { if (!signal.aborted && mounted.current) setHistoryPhase("error"); return false; }
  }, [open]);
  const refreshHistory = useVisiblePolling(loadHistory, 2000);
  const refreshCatalog = () => { void loadCatalog(); };
  const prepare = async () => {
    if (!target || mutation.current) return;
    mutation.current = true; setMutationBusy(true); const requestedScope = scope, requestGeneration = generation.current, controller = new AbortController(); prepareController.current = controller;
    const valid = () => mounted.current && !controller.signal.aborted && scopeRef.current === requestedScope && generation.current === requestGeneration;
    setPreview(null); setAction({ scope: requestedScope, phase: "preparing" });
    try {
      const result = await fixedTaskApi.prepare(target, controller.signal);
      const value = result?.preview;
      if (value?.version !== 1 || !Number.isFinite(value.expiresAt) || !Array.isArray(value.tasks) || value.tasks.length !== 4 || value.tasks.some((task, index) => { return task.id !== fixedTaskIds[index] || task.max_calls !== (index < 2 ? 1 : 2); })) throw new Error("FIXED_TASK_UNAVAILABLE");
      if (valid()) { setPreview({ scope: requestedScope, value }); setNow(Date.now()); setAction({ scope: requestedScope, phase: "ready" }); }
    }
    catch (error) { if (valid()) { setPreview(null); setAction({ scope: requestedScope, phase: "error", error: errorCopy(error) }); } }
    finally { mutation.current = false; if (mounted.current) { setMutationBusy(false); if (controller.signal.aborted && scopeRef.current === requestedScope) setAction(null); } }
  };
  const start = async () => {
    if (!currentPreview || currentPreview.expiresAt <= Date.now() || mutation.current) return;
    mutation.current = true; setMutationBusy(true); const requestedScope = scope, requestGeneration = generation.current;
    const valid = () => mounted.current && scopeRef.current === requestedScope && generation.current === requestGeneration;
    // A lost response can still mean the server queued the task. Consume this
    // one-use preview locally and recover through history, never retry Run.
    setPreview(null); setAction({ scope: requestedScope, phase: "starting" });
    try {
      const result = await fixedTaskApi.start(currentPreview.id, repeats, timeout * 1000);
      if (mounted.current) setJobs(rows => [result.job, ...rows.filter(row => row.id !== result.job.id)]);
      if (valid()) { setSelection({ scope: requestedScope, id: result.job.id }); setAction({ scope: requestedScope, phase: "ready" }); }
    } catch (error) { if (valid()) setAction({ scope: requestedScope, phase: "error", error: /^(?:FIXED_TASK_(?:TARGET_CHANGED|PREVIEW_EXPIRED|PREVIEW_USED|INVALID_OPTIONS|QUEUE_FULL|SERVICE_CLOSED)|PROXY_CONFIG_REVISION_REQUIRED)$/.test(error?.message || "") ? errorCopy(error) : copy("proxy.fixed.start_unknown") }); }
    finally { mutation.current = false; if (mounted.current) { setMutationBusy(false); void refreshHistory(); } }
  };
  const cancel = async job => {
    if (mutation.current) return;
    mutation.current = true; setMutationBusy(true); const requestedScope = scope, requestGeneration = generation.current;
    const valid = () => mounted.current && scopeRef.current === requestedScope && generation.current === requestGeneration;
    setAction({ scope: requestedScope, phase: "canceling", jobId: job.id });
    try { const result = await fixedTaskApi.cancel(job.id); if (mounted.current) setJobs(rows => rows.map(row => row.id === job.id ? result.job : row)); if (valid()) setAction({ scope: requestedScope, phase: "ready" }); }
    catch (error) { if (valid()) setAction({ scope: requestedScope, phase: "error", error: errorCopy(error) }); }
    finally { mutation.current = false; if (mounted.current) { setMutationBusy(false); void refreshHistory(); } }
  };
  return <details open={open} onToggle={event => setOpen(event.currentTarget.open)} className="overflow-hidden rounded-xl border border-oai-gray-200 bg-oai-white dark:border-oai-gray-800 dark:bg-oai-gray-900">
    <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-oai-brand-500 sm:px-5 [&::-webkit-details-marker]:hidden"><ChevronDown aria-hidden className={`h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} /><h2 className="text-sm font-semibold">{copy("proxy.fixed.title")}</h2></summary>
    {open ? <div className="space-y-5 border-t border-oai-gray-200 px-4 py-4 dark:border-oai-gray-800 sm:px-5">
      <p className="max-w-[72ch] text-sm leading-6 text-oai-gray-600 dark:text-oai-gray-300">{copy("proxy.fixed.description")}</p>
      <p className="max-w-[72ch] text-sm leading-6 text-amber-800 dark:text-amber-300">{copy("proxy.fixed.cost_notice", { count: 6 * repeats })}</p>
      <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-semibold">{copy("proxy.fixed.target")}</h3><Button variant="secondary" size="icon" disabled={catalogPhase === "loading"} onClick={refreshCatalog} aria-label={copy("proxy.fixed.refresh_targets")}><RefreshCw aria-hidden className={`h-4 w-4 ${catalogPhase === "loading" ? "animate-spin motion-reduce:animate-none" : ""}`} /></Button></div>
      {catalogError ? <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">{catalogError}</p> : null}
      {!catalog && catalogPhase !== "error" ? <p role="status" className="text-sm">{copy("proxy.loading")}</p> : null}
      {catalog ? <>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="min-w-0 space-y-2 text-sm"><span className="block">{copy("proxy.fixed.group")}</span><Select ariaLabel={copy("proxy.fixed.group")} value={choice.group} onValueChange={value => setChoice({ group: value, key: "", model: "" })} matchTriggerWidth popupClassName="max-w-[calc(100vw-2rem)]" className="w-full" options={[{ value: "", label: copy("proxy.fixed.choose_group") }, ...catalog.groups.map(group => ({ value: `${group.section}:${group.groupIndex}`, label: display(group.name, [group.name]), disabled: group.disabled }))]} /></label>
          <label className="min-w-0 space-y-2 text-sm"><span className="block">{copy("proxy.fixed.key")}</span><Select ariaLabel={copy("proxy.fixed.key")} disabled={!group} value={choice.key} onValueChange={value => setChoice(current => ({ ...current, key: value }))} matchTriggerWidth popupClassName="max-w-[calc(100vw-2rem)]" className="w-full" options={[{ value: "", label: copy("proxy.fixed.choose_key") }, ...(group?.keys || []).map(key => ({ value: String(key.keyIndex), label: copy("proxy.fixed.key_reference", { index: key.keyIndex + 1, reference: key.reference || "—" }), disabled: !key.enabled }))]} /></label>
          <label className="min-w-0 space-y-2 text-sm"><span className="block">{copy("proxy.fixed.model")}</span><Select ariaLabel={copy("proxy.fixed.model")} disabled={!group} value={choice.model} onValueChange={value => setChoice(current => ({ ...current, model: value }))} matchTriggerWidth popupClassName="max-w-[calc(100vw-2rem)]" className="w-full" options={[{ value: "", label: copy("proxy.fixed.choose_model") }, ...(group?.models || []).map(model => ({ value: model.alias, label: display(model.alias) }))]} /></label>
        </div>
        {catalog.groups.length === 0 ? <p className="text-sm text-oai-gray-600 dark:text-oai-gray-300">{copy("proxy.fixed.no_targets")}</p> : null}
        {model ? <p className="break-words text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-300">{copy("proxy.fixed.native_model")} <span className="font-mono">{display(model.name)}</span></p> : null}
        <div className="grid gap-4 sm:grid-cols-2"><label className="space-y-2 text-sm"><span className="block">{copy("proxy.fixed.repeats")}</span><Select ariaLabel={copy("proxy.fixed.repeats")} value={repeats} onValueChange={setRepeats} className="w-full" options={[1, 2, 3].map(value => ({ value, label: copy("proxy.fixed.repeat_value", { value }) }))} /></label><label className="space-y-2 text-sm"><span className="block">{copy("proxy.fixed.timeout")}</span><Select ariaLabel={copy("proxy.fixed.timeout")} value={timeout} onValueChange={setTimeout} className="w-full" options={[5, 15, 30, 60].map(value => ({ value, label: copy("proxy.fixed.timeout_value", { value }) }))} /></label></div>
        <div className="flex flex-wrap items-center gap-3"><Button variant="secondary" disabled={!target || busy} onClick={() => void prepare()}>{copy(currentAction?.phase === "preparing" ? "proxy.fixed.preparing" : "proxy.fixed.prepare")}</Button><Button disabled={!currentPreview || previewExpired || busy} onClick={() => void start()}>{copy(currentAction?.phase === "starting" ? "proxy.fixed.starting" : "proxy.fixed.run")}</Button></div>
        {currentPreview ? <section aria-label={copy("proxy.fixed.preview_details")} className="max-w-[72ch] space-y-3 break-words text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-300">
          <div className="space-y-1"><p>{copy("proxy.fixed.preview_source", { source: display(currentPreview.source.label, [currentPreview.source.label]), key: currentPreview.target.keyIndex + 1, model: display(currentPreview.target.model) })}</p><p>{copy("proxy.fixed.preview_core", { version: currentPreview.coreVersion })}</p><p role="status">{copy(previewExpired ? "proxy.fixed.preview_expired" : "proxy.fixed.preview_expiry", { time: date(currentPreview.expiresAt) })}</p></div>
          <h3 className="text-xs font-semibold text-oai-gray-800 dark:text-oai-gray-100">{copy("proxy.fixed.preview_version", { version: currentPreview.version })}</h3>
          <ul className="space-y-3">{currentPreview.tasks.map(task => <li key={task.id} className="space-y-1"><div className="flex flex-wrap justify-between gap-x-3 gap-y-1"><span className="font-medium text-oai-gray-800 dark:text-oai-gray-100">{copy(`proxy.fixed.task.${task.id}`)}</span><span>{copy("proxy.fixed.preview_calls", { count: task.max_calls })}</span></div><p>{copy(`proxy.fixed.check.${task.id}`)}</p></li>)}</ul>
        </section> : null}
      </> : null}
      {currentAction?.error ? <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">{currentAction.error}</p> : null}
      <section className="space-y-3 border-t border-oai-gray-200 pt-4 dark:border-oai-gray-800" aria-label={copy("proxy.fixed.history")}>
        <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-semibold">{copy("proxy.fixed.history")}</h3><Button variant="secondary" size="icon" onClick={() => void refreshHistory()} aria-label={copy("proxy.fixed.refresh_jobs")}><RefreshCw aria-hidden className="h-4 w-4" /></Button></div>
        {historyPhase === "error" ? <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">{copy(jobs.length ? "proxy.fixed.history_stale" : "proxy.fixed.history_error")}</p> : null}
        {historyPhase === "idle" ? <p role="status" className="text-sm">{copy("proxy.loading")}</p> : null}
        {historyPhase === "ready" && !jobs.length ? <p className="text-sm text-oai-gray-600 dark:text-oai-gray-300">{copy("proxy.fixed.empty")}</p> : null}
        <ul className="max-h-72 overflow-y-auto overscroll-contain divide-y divide-oai-gray-200 dark:divide-oai-gray-800">{jobs.map(job => <li key={job.id} className="flex items-start justify-between gap-3 py-3"><div className="min-w-0"><p className="break-words text-sm">{display(job.source.label, [job.source.label])}</p><p className="mt-1 break-words font-mono text-xs">{display(job.target.model)}</p><p className="mt-1 text-xs tabular-nums text-oai-gray-600 dark:text-oai-gray-300">{date(job.createdAt)}</p><p className="mt-1 text-xs tabular-nums text-oai-gray-600 dark:text-oai-gray-300">{copy(`proxy.fixed.phase.${job.phase}`)} · {copy("proxy.fixed.progress", { done: job.completedCalls, total: job.maxCalls })}</p></div><Button variant="secondary" onClick={() => setSelection({ scope, id: job.id })} aria-label={copy("proxy.fixed.inspect_job", { source: display(job.source.label, [job.source.label]), model: display(job.target.model) })}>{copy("proxy.fixed.inspect")}</Button></li>)}</ul>
      </section>
      {selected ? <section aria-label={copy("proxy.fixed.detail")} className="space-y-3 border-t border-oai-gray-200 pt-4 dark:border-oai-gray-800">
        <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="break-words text-sm font-semibold">{display(selected.source.label, [selected.source.label])}</h3><p className="mt-1 break-words font-mono text-xs">{display(selected.target.model)}</p></div><Button variant="ghost" size="icon" onClick={() => setSelection(null)} aria-label={copy("proxy.fixed.close_detail")}><X aria-hidden className="h-4 w-4" /></Button></div>
        <p role="status" className="text-sm tabular-nums">{copy(`proxy.fixed.phase.${selected.phase}`)} · {copy("proxy.fixed.progress", { done: selected.completedCalls, total: selected.maxCalls })}</p>
        {activePhase(selected.phase) ? <div className="flex flex-wrap items-center gap-3"><p className="min-w-0 flex-1 text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-300">{copy("proxy.fixed.background")}</p><Button variant="secondary" disabled={busy} onClick={() => void cancel(selected)}><Square aria-hidden className="mr-2 h-3 w-3" />{copy("proxy.fixed.cancel")}</Button></div> : null}
        {selected.error ? <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">{errorCopy(new Error(selected.error))}</p> : null}
        {selected.results.length ? <ul className="space-y-2">{selected.results.map(result => <li key={result.taskId} className="flex flex-wrap justify-between gap-2 text-sm"><span>{copy(`proxy.fixed.task.${result.task}`)} · {copy("proxy.fixed.repeat_value", { value: result.repeat })}</span><span className={result.status === "passed" ? "text-emerald-700 dark:text-emerald-300" : "text-amber-800 dark:text-amber-300"}>{copy(`proxy.fixed.result.${result.status}`)}</span></li>)}</ul> : null}
        <ol className="max-h-[32rem] overflow-y-auto overscroll-contain divide-y divide-oai-gray-200 dark:divide-oai-gray-800">{selected.calls.map(call => <li key={call.callId} className="space-y-2 py-3 text-xs leading-5"><div className="flex flex-wrap justify-between gap-2"><span>{copy(`proxy.fixed.task.${call.task}`)} · {copy("proxy.fixed.turn", { repeat: call.repeat, turn: call.turn })}</span><span>{date(call.finishedAt)}</span></div><p className="break-words">{copy("proxy.performance.requested")} <span className="font-mono">{display(call.requestedModel)}</span></p><p className="break-words">{copy("proxy.performance.reported")} <span className="font-mono">{display(call.responseModel || "—")}</span></p><dl className="grid grid-cols-3 gap-3"><div><dt className="text-oai-gray-600 dark:text-oai-gray-300">{copy("proxy.requests.col.ttft")}</dt><dd className="mt-1 tabular-nums">{wait(call.ttftMs)}</dd></div><div><dt className="text-oai-gray-600 dark:text-oai-gray-300">{copy("proxy.performance.speed")}</dt><dd className="mt-1 tabular-nums">{speed(call.decodeTps)}</dd></div><div><dt className="text-oai-gray-600 dark:text-oai-gray-300">{copy("proxy.performance.output")}</dt><dd className="mt-1 tabular-nums">{number(call.outputTokens)}</dd></div></dl><p>{copy("proxy.fixed.cost")} <span className="tabular-nums">{money(call.costUsd)}</span></p><p>{copy(call.attribution === "verified" ? "proxy.fixed.source_verified" : "proxy.fixed.source_unknown", { reference: selected.source.reference })}</p><p>{copy(`proxy.fixed.timing.${call.timingSource}`)} · {copy("proxy.fixed.latency", { value: wait(call.latencyMs) })}</p>{!call.usageKnown ? <p>{copy("proxy.fixed.usage_unknown")}</p> : null}{call.error ? <p className="text-amber-800 dark:text-amber-300">{copy(call.error === "canceled" ? "proxy.fixed.call_canceled" : call.error === "timeout" ? "proxy.fixed.call_timeout" : call.error === "FIXED_TASK_SESSION_ID_REQUIRED" ? "proxy.fixed.call_session_required" : "proxy.fixed.call_failed")}{call.httpStatus ? ` · ${copy("proxy.performance.http_status", { status: call.httpStatus })}` : ""}</p> : null}<ul className="space-y-1 text-oai-gray-600 dark:text-oai-gray-300">{call.nativeExecutions.map(row => <li key={row.executionId} className="break-all">{copy("proxy.fixed.native_execution")} <span className="font-mono">{display(row.provider || "—")} · {row.executionId}</span></li>)}</ul></li>)}</ol>
      </section> : null}
    </div> : null}
  </details>;
}
