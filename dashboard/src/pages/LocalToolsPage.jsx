import { ZcodeNativeEditor } from "../components/NativeConfiguration";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { copy } from "../lib/copy";
import { Button } from "../ui/components";
import { PageHeader } from "../ui/components/PageHeader";
import { PageTabs } from "../ui/components/PageTabs";
import { LocalOnlyNotice } from "../components/LocalOnlyNotice";
import { isLocalDashboardHost } from "../lib/host-mode";
import { getLocalApiAuthHeaders } from "../lib/local-api-auth";
import { useVisiblePolling } from "../hooks/use-visible-polling";
import { sessionAppLabel } from "./cli-sessions-model";
const fieldClass = "h-10 w-full rounded-lg border border-oai-gray-300 bg-oai-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-oai-brand-500 dark:border-oai-gray-700 dark:bg-oai-gray-900";
const states = { loading: () => copy("localtools.state.loading"), running: () => copy("localtools.state.running"), complete: () => copy("localtools.state.complete"), failed: () => copy("localtools.state.failed"), cancelled: () => copy("localtools.state.cancelled"), interrupted: () => copy("localtools.state.interrupted"), working: () => copy("localtools.state.working"), tool: () => copy("localtools.state.tool"), approval: () => copy("localtools.state.approval"), completed: () => copy("localtools.state.completed"), stopped: () => copy("localtools.state.stopped"), unknown: () => copy("localtools.state.unknown") };
async function request(route, method = "GET", body, signal) {
  const response = await fetch(route, { method, signal, cache: "no-store", headers: { ...await getLocalApiAuthHeaders(), "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const value = await response.json(); if (!response.ok || !value.ok) throw new Error(value.error || copy("localtools.error")); return value;
}
function exportJob(job) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(job, null, 2)], { type: "application/json" }));
  const link = document.createElement("a"); link.href = url; link.download = `fingerprint-${job.id}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function FingerprintPanel() {
  const [data, setData] = useState(null), [models, setModels] = useState([]), [model, setModel] = useState(""), [keyIndex, setKeyIndex] = useState(0), [api, setApi] = useState("chat_completions"), [parallel, setParallel] = useState(1), [error, setError] = useState(""), [busy, setBusy] = useState(false), [selected, setSelected] = useState(null);
  const inFlight = useRef(false), prefix = "/api/proxy/fingerprint";
  const load = useCallback(async signal => { try { setData(await request(prefix, "GET", undefined, signal)); setError(""); } catch (reason) { if (!signal?.aborted) setError(reason.message); } }, []);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);
  const poll = useCallback(async signal => { if (data?.running) await load(signal); }, [data?.running, load]); useVisiblePolling(poll, 1500);
  const run = async action => { if (inFlight.current) return; inFlight.current = true; setBusy(true); setError(""); try { await action(); await load(); } catch (reason) { setError(reason.message); } finally { inFlight.current = false; setBusy(false); } };
  const job = data?.jobs.find(row => { return row.id === selected; }) || data?.jobs[0];
  const running = data?.running || busy;
  return <div className="space-y-6">
    <p className="max-w-[72ch] text-sm leading-6 text-oai-gray-600 dark:text-oai-gray-400">{copy("localtools.fingerprint.hint")}</p>
    <p className="text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy("localtools.account_unavailable")}</p>
    {error ? <p role="alert" className="break-words text-sm text-red-700 dark:text-red-300">{copy("localtools.error")} {error}</p> : null}
    {!data && error ? <Button variant="secondary" disabled={busy} onClick={() => void run(() => load())}>{copy("shared.action.retry")}</Button> : null}
    {!data ? <p role="status" className="text-sm">{copy(error ? "localtools.error" : "localtools.loading")}</p> : <>
      {!data.clientKeys?.length ? <p className="text-sm">{copy("localtools.no_keys")} <Link className="text-oai-brand-700 underline underline-offset-4 dark:text-oai-brand-300" to="/proxy?tab=keys">{copy("nav.proxy")}</Link></p> : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="space-y-1 text-sm"><span>{copy("localtools.key")}</span><select aria-label={copy("localtools.key")} className={fieldClass} value={keyIndex} disabled={running} onChange={event => { setKeyIndex(Number(event.target.value)); setModels([]); setModel(""); }}>{data.clientKeys.map(row => <option key={row.index} value={row.index}>{copy("localtools.key_number", { index: row.index + 1 })} · {row.display}</option>)}</select></label>
        <label className="space-y-1 text-sm"><span>{copy("localtools.model")}</span><select aria-label={copy("localtools.model")} className={fieldClass} disabled={running || !models.length} value={model} onChange={event => setModel(event.target.value)}><option value="">{copy("localtools.select_model")}</option>{models.map(id => <option key={id} value={id}>{id}</option>)}</select></label>
        <label className="space-y-1 text-sm"><span>{copy("localtools.api")}</span><select aria-label={copy("localtools.api")} className={fieldClass} disabled={running} value={api} onChange={event => setApi(event.target.value)}><option value="chat_completions">{copy("localtools.api.chat")}</option><option value="responses">{copy("localtools.api.responses")}</option><option value="messages">{copy("localtools.api.messages")}</option></select></label>
        <label className="space-y-1 text-sm"><span>{copy("localtools.parallel")}</span><select aria-label={copy("localtools.parallel")} className={fieldClass} disabled={running} value={parallel} onChange={event => setParallel(Number(event.target.value))}>{[1, 2, 3].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
      </div>}
      <div className="flex flex-wrap gap-2"><Button disabled={running || !data.clientKeys?.length} variant="secondary" onClick={() => void run(async () => setModels((await request(`${prefix}/models`, "POST", { keyIndex })).models))}>{copy("localtools.models")}</Button><Button disabled={running || !model} onClick={() => void run(async () => { const value = await request(`${prefix}/start`, "POST", { model, keyIndex, api, parallel }); setSelected(value.job.id); })}>{copy("localtools.start")}</Button>{data.running ? <Button variant="secondary" disabled={busy} onClick={() => void run(async () => { const active = data.jobs.find(row => ["loading", "running"].includes(row.state)); if (active) await request(`${prefix}/cancel`, "POST", { id: active.id }); })}>{copy("shared.cancel")}</Button> : null}</div>
      <div className="flex flex-wrap items-center gap-3"><span className="text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy(data.referenceAvailable ? "localtools.reference_ready" : "localtools.reference_missing")}</span><Button variant="ghost" size="sm" disabled={running} onClick={() => void run(() => request(`${prefix}/reference`, "POST"))}>{copy("localtools.reference")}</Button></div>
      <div className="space-y-4 border-t border-oai-gray-200 pt-6 dark:border-oai-gray-700"><h2 className="text-lg font-semibold">{copy("localtools.history")}</h2>{!data.jobs.length ? <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("localtools.empty")}</p> : <>
        <label className="block max-w-xl"><span className="sr-only">{copy("localtools.history")}</span><select className={fieldClass} value={job.id} onChange={event => setSelected(event.target.value)}>{data.jobs.map(row => <option key={row.id} value={row.id}>{row.model} · {new Date(row.startedAt).toLocaleString()} · {states[row.state]?.()}</option>)}</select></label>
        <div className="flex flex-wrap items-center justify-between gap-3"><p role="status" className="text-sm">{states[job.state]?.()} · {copy("localtools.samples")}: {job.samples.filter(row => row?.state === "complete").length}/3</p><Button variant="secondary" onClick={() => exportJob(job)}>{copy("localtools.export")}</Button></div>
        {job.reference ? <p className="break-all text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy("localtools.reference_version")}: {job.reference.builtAt} · SHA-256 {job.reference.sha256}</p> : null}
        {job.error ? <p className="break-words text-sm text-red-700 dark:text-red-300" role="alert">{job.error}</p> : null}
        {job.analysis?.results?.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b border-oai-gray-200 dark:border-oai-gray-700">{["localtools.candidate", "localtools.probability", "localtools.score"].map(label => <th key={label} className="py-3 pr-4 font-medium">{copy(label)}</th>)}</tr></thead><tbody>{job.analysis.results.slice(0, 10).map(row => <tr key={row.model} className="border-b border-oai-gray-100 dark:border-oai-gray-800"><td className="py-3 pr-4">{row.display_name || row.model}</td><td className="py-3 pr-4 tabular-nums">{Number.isFinite(row.probability) ? `${(row.probability * 100).toFixed(1)}%` : "—"}</td><td className="py-3 tabular-nums">{Number.isFinite(row.score) ? row.score.toFixed(3) : "—"}</td></tr>)}</tbody></table></div> : null}
        {!job.analysis?.results?.length && !data.running ? <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("localtools.no_score")}</p> : null}
      </>}</div>
    </>}
  </div>;
}
function ActivityPanel() {
  const [data, setData] = useState(null), [error, setError] = useState("");
  const load = useCallback(async signal => { try { setData(await request("/api/cli-sessions/activity", "GET", undefined, signal)); setError(""); } catch (reason) { if (!signal.aborted) setError(reason.message); } }, []);
  const refresh = useVisiblePolling(load, 15000);
  return <div className="space-y-4"><div className="flex flex-wrap items-start justify-between gap-4"><p className="max-w-[72ch] text-sm leading-6 text-oai-gray-600 dark:text-oai-gray-400">{copy("localtools.activity.hint")}</p><Button variant="secondary" onClick={refresh}>{copy("clisessions.refresh")}</Button></div>{error ? <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p> : null}{!data ? <p role="status" className="text-sm">{copy("localtools.loading")}</p> : null}{data && !data.sessions.length ? <p className="py-8 text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("localtools.activity.empty")}</p> : null}{data?.sessions.length ? <ul className="divide-y divide-oai-gray-200 dark:divide-oai-gray-700">{data.sessions.map(row => <li key={`${row.app}:${row.sessionId}`} className="grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(140px,auto)_auto]">
    <div className="min-w-0"><p className="text-sm font-medium">{sessionAppLabel(row.app)} <span className="font-mono text-xs text-oai-gray-600 dark:text-oai-gray-400">{row.sessionId.slice(0, 12)}</span></p><p className="mt-1 truncate text-sm text-oai-gray-600 dark:text-oai-gray-400" title={row.project || ""}>{row.project || "—"}</p></div>
    <div className="text-sm"><p>{states[row.phase]?.()} {row.tool ? `· ${row.tool}` : ""}</p><p className="mt-1 text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy("localtools.activity.updated")}: {row.lastSeenAt ? new Date(row.lastSeenAt).toLocaleString() : "—"}</p>{row.stale ? <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">{copy("localtools.activity.stale")}</p> : null}</div>
    <Link className="inline-flex min-h-10 items-center text-sm text-oai-brand-700 underline underline-offset-4 dark:text-oai-brand-300" to={`/cli-sessions?app=${encodeURIComponent(row.app)}&sessionApp=${encodeURIComponent(row.app)}&session=${encodeURIComponent(row.sessionId)}`}>{copy("localtools.activity.open")}</Link>
  </li>)}</ul> : null}{data?.truncated ? <p className="text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy("localtools.activity.truncated")}</p> : null}{data?.errors?.length ? <p className="text-xs text-amber-800 dark:text-amber-300">{copy("localtools.activity.partial")}</p> : null}</div>;
}
export default function LocalToolsPage() {
  const location = useLocation(), navigate = useNavigate(), tab = ["activity", "zcode"].includes(new URLSearchParams(location.search).get("tab")) ? new URLSearchParams(location.search).get("tab") : "fingerprint";
  const ActivePanel = { activity: ActivityPanel, zcode: ZcodeNativeEditor, fingerprint: FingerprintPanel }[tab];
  return <div className="flex flex-1 flex-col"><div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6"><PageHeader title={copy("localtools.title")} /><PageTabs options={[{ id: "fingerprint", label: copy("localtools.fingerprint") }, { id: "activity", label: copy("localtools.activity") }, { id: "zcode", label: copy("zcode_native.title") }]} value={tab} onChange={value => navigate(`/local-tools?tab=${value}`)} label={copy("localtools.title")} panelId="local-tools-panel" /><div id="local-tools-panel" className="pt-6">{isLocalDashboardHost() ? <ActivePanel /> : <LocalOnlyNotice />}</div></div></div>;
}
