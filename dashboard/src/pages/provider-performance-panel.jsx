import React, { useCallback, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, RefreshCw, X } from "lucide-react";
import { Button } from "../ui/components";
import { copy } from "../lib/copy";
import { providerPerformanceApi } from "../lib/proxy-api";
import { usePrivacyText } from "../lib/proxy-privacy";
import { useLocale } from "../hooks/useLocale";
import { useVisiblePolling } from "../hooks/use-visible-polling";

function Metric({ label, children }) {
  return <div className="min-w-0"><dt className="text-xs text-oai-gray-600 dark:text-oai-gray-400">{label}</dt><dd className="mt-1 break-words text-sm font-medium tabular-nums">{children}</dd></div>;
}

export function ProviderPerformancePanel({ filters, rangeKey, getRangeParams, blocked = false }) {
  const [open, setOpen] = useState(false), [data, setData] = useState(null), [activity, setActivity] = useState(null);
  const [pager, setPager] = useState(null), [selection, setSelection] = useState(null);
  const display = usePrivacyText(), { resolvedLocale } = useLocale();
  const scopeKey = JSON.stringify([filters, rangeKey]);
  const phase = activity?.scopeKey === scopeKey ? activity.phase : "idle";
  const page = pager?.scopeKey === scopeKey ? pager.page : 0;
  const selectedId = selection?.scopeKey === scopeKey ? selection.id : null;
  const offset = selectedId ? selection.offset : 0;
  const current = data?.scopeKey === scopeKey && !blocked ? data : null;
  const load = useCallback(async signal => {
    if (!open || blocked) return false;
    setActivity({ scopeKey, phase: "loading" });
    try {
      const result = await providerPerformanceApi.get({ ...filters, ...getRangeParams(), page: String(page), page_size: "20",
        ...(selectedId ? { selected_group: selectedId, offset: String(offset) } : {}) }, signal);
      if (signal.aborted) return false;
      if (!Array.isArray(result?.groups) || !result.scope) throw new Error("unavailable");
      setData({ ...result, scopeKey, selectedId, requestedOffset: offset }); setActivity({ scopeKey, phase: "ready" }); return true;
    } catch {
      if (!signal.aborted) setActivity({ scopeKey, phase: "error" }); return false;
    }
  }, [open, blocked, scopeKey, getRangeParams, page, selectedId, offset]);
  const refresh = useVisiblePolling(load, 10000);
  const number = value => new Intl.NumberFormat(resolvedLocale, { maximumFractionDigits: 2 }).format(value);
  const speed = value => value == null ? "—" : copy("proxy.performance.speed_value", { value: number(value) });
  const wait = value => value == null ? "—" : copy("proxy.performance.wait_value", { value: number(value) });
  const date = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(resolvedLocale) : copy("proxy.performance.unknown_time");
  const busy = phase === "loading" || blocked;
  const movePage = next => { setSelection(null); setPager({ scopeKey, page: next }); };
  const choose = group => setSelection(selectedId === group.id ? null : { scopeKey, id: group.id, offset: 0 });
  const detailLoaded = current?.selectedId === selectedId && current?.requestedOffset === offset;
  const detail = detailLoaded ? current?.detail : null;
  const showGroupPages = current && current.page_size < current.total_groups;
  const showSamplePages = detail && 20 < detail.total;
  const detailPending = phase !== "error" && (phase === "loading" || !detailLoaded);
  return (
    <details open={open} onToggle={event => setOpen(event.currentTarget.open)} className="overflow-hidden rounded-xl border border-oai-gray-200 bg-oai-white dark:border-oai-gray-800 dark:bg-oai-gray-900">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-oai-brand-500 sm:px-5 [&::-webkit-details-marker]:hidden">
        <ChevronDown className={`h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} aria-hidden />
        <h2 className="min-w-0 flex-1 text-sm font-semibold">{copy("proxy.performance.title")}</h2>
        {phase === "error" ? <span className="text-xs text-amber-800 dark:text-amber-300">{copy("proxy.performance.error_short")}</span> : null}
      </summary>
      {open ? <div className="space-y-4 border-t border-oai-gray-200 px-4 py-4 dark:border-oai-gray-800 sm:px-5">
        <div className="flex items-start justify-between gap-3">
          <p className="max-w-[72ch] text-sm leading-6 text-oai-gray-600 dark:text-oai-gray-300">{copy("proxy.performance.method")}</p>
          <Button variant="secondary" size="icon" disabled={busy} onClick={() => void refresh()} aria-label={copy("proxy.performance.refresh")}><RefreshCw className={`h-4 w-4 ${phase === "loading" ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden /></Button>
        </div>
        {blocked ? <p role="status" className="text-sm text-oai-gray-600 dark:text-oai-gray-300">{copy("proxy.performance.complete_filters")}</p> : null}
        {!blocked && phase === "error" ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-amber-800 dark:text-amber-300"><span className="min-w-0 flex-1">{copy(current ? "proxy.performance.stale" : "proxy.performance.error")}</span><Button variant="secondary" onClick={() => void refresh()}>{copy("shared.action.retry")}</Button></div> : null}
        {!blocked && !current && phase !== "error" ? <div role="status" className="space-y-3"><span className="sr-only">{copy("proxy.loading")}</span>{[0, 1, 2].map(index => <div key={index} className="h-16 animate-pulse rounded-lg bg-oai-gray-100 motion-reduce:animate-none dark:bg-oai-gray-800" />)}</div> : null}
        {current ? (
          <>
            <div role="status" className="space-y-1 text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-300">
              <p>{copy("proxy.performance.scope", { from: date(current.scope.observed_from), until: date(current.scope.observed_until), files: current.scope.scanned_files })}</p>
              {current.scope.limited ? <p className="text-amber-800 dark:text-amber-300">{copy("proxy.performance.limited")}</p> : null}
            </div>
            {current.groups.length === 0 ? <p className="py-4 text-sm text-oai-gray-600 dark:text-oai-gray-300">{copy(current.scope.limited ? "proxy.performance.partial_empty" : "proxy.performance.empty")}</p> : (
              <ol className="max-h-[32rem] overflow-y-auto overscroll-contain divide-y divide-oai-gray-200 dark:divide-oai-gray-800">
                {current.groups.map(group => (
                  <li key={group.id} className="py-3 first:pt-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="break-words font-mono text-sm">{display(group.model)}</h3>
                        <p className="mt-1 break-words text-sm">{display(group.source_label || copy("proxy.performance.unknown_source"), [group.source_label])}</p>
                        <p className="mt-1 text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy("proxy.performance.source_ref")} <span className="font-mono">{group.source_id.slice(0, 8)}</span>{group.rank !== null ? <span className="ml-3">{copy("proxy.performance.rank", { rank: group.rank })}</span> : null}</p>
                      </div>
                      <Button variant="secondary" aria-expanded={selectedId === group.id} disabled={busy} onClick={() => choose(group)}>{copy(selectedId === group.id ? "proxy.performance.hide_samples" : "proxy.performance.view_samples")}</Button>
                    </div>
                    <dl className="mt-3 grid grid-cols-3 gap-x-3 gap-y-3">
                      <Metric label={copy("proxy.performance.ttft")}>{wait(group.median_ttft_ms)}</Metric>
                      <Metric label={copy("proxy.performance.speed")}>{speed(group.median_decode_tps)}</Metric>
                      <Metric label={copy("proxy.performance.samples")}>{number(group.speed_samples)}</Metric>
                      <Metric label={copy("proxy.performance.attempts")}>{number(group.attempts)}</Metric>
                      <Metric label={copy("proxy.performance.failures")}>{number(group.failures)}</Metric>
                      <Metric label={copy("proxy.requests.canceled")}>{number(group.canceled)}</Metric>
                    </dl>
                    <div className="mt-2 space-y-1 text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-300">
                      <p>{copy("proxy.performance.observations", { first: group.ttft_samples, different: group.response_model_differences })}</p>
                      {group.attribution !== "source-hash" ? <p>{copy("proxy.performance.unverified_source")}</p> : null}
                      {group.speed_samples === 0 ? <p>{copy("proxy.performance.no_speed")}</p> : null}
                    </div>
                  </li>
                ))}
              </ol>
            )}
            {showGroupPages ? <div className="flex items-center justify-between gap-3"><Button variant="secondary" disabled={busy || current.page <= 0} onClick={() => movePage(current.page - 1)} aria-label={copy("proxy.performance.previous")}><ChevronLeft size={16} aria-hidden /></Button><span className="text-sm tabular-nums">{copy("proxy.performance.page", { page: current.page + 1, total: Math.ceil(current.total_groups / current.page_size) })}</span><Button variant="secondary" disabled={busy || (current.page + 1) * current.page_size >= current.total_groups} onClick={() => movePage(current.page + 1)} aria-label={copy("proxy.performance.next")}><ChevronRight size={16} aria-hidden /></Button></div> : null}
            {selectedId ? (
              <section aria-label={copy("proxy.performance.detail")} className="space-y-3 border-t border-oai-gray-200 pt-4 dark:border-oai-gray-800">
                <div className="flex items-start justify-between gap-3"><h3 className="min-w-0 break-words text-sm font-semibold">{detail ? display(detail.group.source_label || copy("proxy.performance.unknown_source"), [detail.group.source_label]) : copy("proxy.performance.detail")}</h3><Button variant="ghost" size="icon" onClick={() => setSelection(null)} aria-label={copy("proxy.performance.close_samples")}><X size={16} aria-hidden /></Button></div>
                {detail ? (
                  <>
                    <p className="text-xs tabular-nums text-oai-gray-600 dark:text-oai-gray-300">{copy("proxy.performance.detail_count", { from: detail.offset + 1, until: detail.offset + detail.samples.length, total: detail.total, failed: detail.group.failures })}</p>
                    <ol className="max-h-96 overflow-y-auto overscroll-contain divide-y divide-oai-gray-200 dark:divide-oai-gray-800">
                      {detail.samples.map((sample, index) => <li key={`${sample.execution_id}:${sample.id}:${index}`} className="space-y-2 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs"><span className="tabular-nums">{date(sample.timestamp)}</span><span className={sample.result === "failed" ? "text-red-700 dark:text-red-300" : "text-oai-gray-600 dark:text-oai-gray-300"}>{copy(sample.result === "failed" ? "proxy.requests.filter.failed" : sample.result === "canceled" ? "proxy.requests.canceled" : "proxy.requests.filter.ok")}{sample.failure_status > 0 ? ` · ${copy("proxy.performance.http_status", { status: sample.failure_status })}` : ""}</span></div>
                        <p className="break-all font-mono text-xs">{display(sample.request_id || sample.id)}</p>
                        <dl className="grid grid-cols-3 gap-3"><Metric label={copy("proxy.requests.col.ttft")}>{wait(sample.ttft_ms)}</Metric><Metric label={copy("proxy.performance.speed")}>{speed(sample.decode_tps)}</Metric><Metric label={copy("proxy.performance.output")}>{number(sample.output_tokens)}</Metric></dl>
                        <p className="break-words text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-300">{copy("proxy.performance.requested")} <span className="font-mono">{display(sample.requested_model || "—")}</span></p>
                        <p className="break-words text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-300">{copy("proxy.performance.reported")} <span className="font-mono">{display(sample.response_model || "—")}</span></p>
                      </li>)}
                    </ol>
                    {showSamplePages ? <div className="flex items-center justify-between gap-3"><Button variant="secondary" disabled={busy || detail.offset === 0} onClick={() => setSelection({ scopeKey, id: selectedId, offset: Math.max(0, detail.offset - 20) })} aria-label={copy("proxy.performance.previous_samples")}><ChevronLeft size={16} aria-hidden /></Button><Button variant="secondary" disabled={busy || detail.offset + 20 >= detail.total} onClick={() => setSelection({ scopeKey, id: selectedId, offset: detail.offset + 20 })} aria-label={copy("proxy.performance.next_samples")}><ChevronRight size={16} aria-hidden /></Button></div> : null}
                  </>
                ) : <p role="status" className={`text-sm ${detailPending ? "" : "text-amber-800 dark:text-amber-300"}`}>{copy(detailPending ? "proxy.loading" : "proxy.performance.detail_unavailable")}</p>}
              </section>
            ) : null}
          </>
        ) : null}
      </div> : null}
    </details>
  );
}
