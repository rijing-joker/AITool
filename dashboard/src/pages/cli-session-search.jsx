import React, { useEffect, useRef, useState } from "react";
import { Button } from "../ui/components";
import { copy } from "../lib/copy";
import { getLocalApiAuthHeaders } from "../lib/local-api-auth";

async function api(path, options = {}) {
  const response = await fetch(`/api/cli-sessions/search${path}`, { cache: "no-store", ...options });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(copy("clisessions.content_search_error"));
  return data;
}
export function useSessionContentSearch(query, app) {
  const [status, setStatus] = useState(null), [hits, setHits] = useState(null), [error, setError] = useState("");
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false), locked = useRef(false);
  useEffect(() => { let alive = true; api("/status").then(value => { if (alive) setStatus(value); }).catch(() => {}); return () => { alive = false; }; }, []);
  useEffect(() => {
    if (!status?.running) return;
    let alive = true;
    const timer = setInterval(() => api("/status").then(value => { if (alive) setStatus(value); }).catch(() => {}), 1000);
    return () => { alive = false; clearInterval(timer); };
  }, [status?.running]);
  useEffect(() => {
    if (!status?.enabled || !query) { setHits(null); setSearching(false); return; }
    const controller = new AbortController(); setHits(null); setSearching(true);
    api(`?q=${encodeURIComponent(query)}&app=${encodeURIComponent(app)}`, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) { setHits(value.hits); setStatus(value); setSearching(false); setError(""); } })
      .catch(reason => { if (!controller.signal.aborted) { setError(reason.message); setHits([]); setSearching(false); } });
    return () => controller.abort();
  }, [query, app, status?.enabled, status?.processed]);
  const mutate = async (method, body) => {
    if (locked.current) return; locked.current = true; setBusy(true); setError("");
    try { setStatus(await api("/status", { method, headers: { ...await getLocalApiAuthHeaders(), "content-type": "application/json" }, body: JSON.stringify(body) })); }
    catch (reason) { setError(reason.message); setStatus(await api("/status").catch(() => null)); }
    finally { locked.current = false; setBusy(false); }
  };
  return { status, hits, error, busy, searching, toggle: () => mutate("PUT", { enabled: !status?.enabled, revision: status?.revision }),
    refresh: () => mutate("POST", { action: "refresh" }), cancel: () => mutate("POST", { action: "cancel" }) };
}
export function SessionSearchControls({ search }) {
  const { status, error, busy } = search;
  if (!status) return null;
  return <details className="mb-4 text-sm">
    <summary className="min-h-10 cursor-pointer py-2 text-oai-gray-600 dark:text-oai-gray-400">{copy("clisessions.content_search")}</summary>
    <div className="mt-2 space-y-2">
      <p className="max-w-prose text-xs leading-relaxed text-oai-gray-600 dark:text-oai-gray-400">{copy("clisessions.content_search_hint")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" disabled={busy} aria-pressed={status.enabled} onClick={search.toggle}>{copy(status.enabled ? "clisessions.content_search_disable" : "clisessions.content_search_enable")}</Button>
        {status.enabled ? <Button variant="secondary" disabled={busy} onClick={status.running ? search.cancel : search.refresh}>{copy(status.running ? "clisessions.content_search_cancel" : "clisessions.content_search_refresh")}</Button> : null}
        {status.running ? <span role="status" className="text-xs tabular-nums">{copy("clisessions.content_search_progress", status)}</span> : null}
      </div>
      {status.limited ? <p role="status" className="text-xs">{copy("clisessions.content_search_limited")}</p> : null}
      {status.error ? <p role="alert" className="text-xs text-red-700 dark:text-red-300">{copy("clisessions.content_search_error")}</p> : null}
      {error ? <p role="alert" className="text-xs text-red-700 dark:text-red-300">{error}</p> : null}
    </div>
  </details>;
}
