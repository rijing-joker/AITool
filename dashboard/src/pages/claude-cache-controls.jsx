import React, { useEffect, useRef, useState } from "react";
import { copy } from "../lib/copy";
import { getLocalApiAuthHeaders } from "../lib/local-api-auth";
import { Button, Select } from "../ui/components";
const keys = ["promptCacheTtl", "subagentPromptCacheTtl"];
export function ClaudeCacheControls({ disabled, onStateChange, onSaved }) {
  const [snapshot, setSnapshot] = useState(null), [draft, setDraft] = useState({}), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const lock = useRef(false);
  const dirty = Boolean(snapshot && keys.some(key => draft[key] !== snapshot.values[key]));
  useEffect(() => { onStateChange?.({ dirty, busy }); return () => onStateChange?.({ dirty: false, busy: false }); }, [dirty, busy, onStateChange]);
  const request = async body => {
    const response = await fetch("/api/provider-switch/claude/cache-ttl", { method: body ? "POST" : "GET", headers: { ...await getLocalApiAuthHeaders(), "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await response.json(); if (!response.ok || !data.ok) throw new Error(data.error || copy("proxy.settings.conflict")); return data;
  };
  const load = async () => { try { const data = await request(); setSnapshot(data); setDraft(data.values); setError(""); } catch (error) { setError(error.message); } };
  useEffect(() => { void load(); }, []);
  return <div className="mt-4 border-t border-oai-gray-200 pt-4 dark:border-oai-gray-800"><h3 className="text-sm font-semibold">{copy("pswitch.cache.title")}</h3><p className="mt-1 max-w-[72ch] text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.cache.hint")}</p>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">{keys.map((key, index) => <div key={key}><label className="mb-1 block text-sm">{copy(index ? "pswitch.cache.subagent" : "pswitch.cache.main")}</label><Select ariaLabel={copy(index ? "pswitch.cache.subagent" : "pswitch.cache.main")} value={draft[key] ?? "unmanaged"} disabled={disabled || busy || !snapshot || Boolean(snapshot.environment[key])} onValueChange={value => setDraft(current => ({ ...current, [key]: value === "unmanaged" ? null : value }))} options={[{ value: "unmanaged", label: copy("pswitch.client_options.unmanaged") }, { value: "5m", label: copy("pswitch.cache.five_minutes") }, { value: "1h", label: copy("pswitch.cache.one_hour") }]} />{snapshot?.environment[key] ? <p className="mt-1 break-words text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.cache.environment", { key: snapshot.environment[key].key, value: snapshot.environment[key].value })}</p> : null}</div>)}</div>
    {error ? <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p> : null}
    <div className="mt-3 flex gap-2"><Button disabled={disabled || busy || !dirty} onClick={async () => { if (lock.current) return; lock.current = true; setBusy(true); try { const data = await request({ values: draft, revision: snapshot.revision }); setSnapshot(data); setDraft(data.values); setError(""); await onSaved?.(); } catch (error) { setError(error.message); } finally { lock.current = false; setBusy(false); } }}>{copy("pswitch.cache.save")}</Button><Button variant="secondary" disabled={busy || disabled} onClick={() => void load()}>{copy("proxy.action.revert")}</Button></div>
  </div>;
}
