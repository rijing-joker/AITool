import React, { useEffect, useRef, useState } from "react";
import { copy } from "../lib/copy";
import { getLocalApiAuthHeaders } from "../lib/local-api-auth";
import { Button, Input } from "../ui/components";
const empty = () => ({ name: "", apps: [], servers: [], tools: "{}", maxConcurrent: 4 });
export function McpHubKeyControls({ servers = [], apps = [], disabled, onStateChange }) {
  const [data, setData] = useState(null), [form, setForm] = useState(empty), [id, setId] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(""), [token, setToken] = useState("");
  const base = useRef(JSON.stringify(empty())), lock = useRef(false);
  const dirty = JSON.stringify(form) !== base.current;
  useEffect(() => { onStateChange?.({ dirty, busy }); return () => onStateChange?.({ dirty: false, busy: false }); }, [dirty, busy, onStateChange]);
  const request = async body => {
    const response = await fetch("/api/provider-switch/mcp/hub/keys", { method: body ? "POST" : "GET", headers: { ...await getLocalApiAuthHeaders(), "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const value = await response.json(); if (!response.ok || !value.ok) throw new Error(value.error || copy("proxy.settings.conflict")); return value;
  };
  const load = async () => { if (lock.current) return; lock.current = true; setBusy(true); try { setData(await request()); setError(""); } catch (error) { setError(error.message); } finally { lock.current = false; setBusy(false); } };
  const reset = () => { const next = empty(); base.current = JSON.stringify(next); setForm(next); setId(null); };
  const mutate = async body => {
    if (lock.current) return; lock.current = true; setBusy(true); setError("");
    try { const result = await request({ ...body, revision: data.revision }); setData(result); if (result.token) setToken(result.token); if (body.action !== "delete") reset(); }
    catch (error) { setError(error.message); } finally { lock.current = false; setBusy(false); }
  };
  const toggle = (field, value) => setForm(current => ({ ...current, [field]: current[field].includes(value) ? current[field].filter(item => item !== value) : [...current[field], value] }));
  return <details className="mt-4 border-t border-oai-gray-200 pt-3 dark:border-oai-gray-800" onToggle={event => { if (event.currentTarget.open && !data) void load(); }}><summary className="min-h-10 cursor-pointer text-sm font-semibold">{copy("pswitch.hub_keys.title")}</summary><p className="mt-1 max-w-[72ch] text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.hub_keys.hint")}</p>
    {data ? <div className="mt-3 space-y-3"><ul className="space-y-2">{data.keys.map(key => <li key={key.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-oai-gray-100 pb-2 text-sm dark:border-oai-gray-800"><div className="min-w-0"><strong className="break-words">{key.name}</strong><p className="text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.hub_keys.summary", { clients: key.apps.length, servers: key.servers.length, count: key.maxConcurrent })}</p></div><div className="flex gap-2"><Button variant="secondary" size="sm" disabled={busy || disabled || dirty} onClick={() => { const next = { name: key.name, apps: key.apps, servers: key.servers, tools: JSON.stringify(key.tools, null, 2), maxConcurrent: key.maxConcurrent }; base.current = JSON.stringify(next); setForm(next); setId(key.id); }}>{copy("shared.action.edit")}</Button><Button variant="secondary" size="sm" disabled={busy || disabled || dirty} onClick={() => void mutate({ action: "delete", id: key.id })}>{copy("shared.action.delete")}</Button></div></li>)}</ul>
      <Input label={copy("pswitch.hub_keys.name")} value={form.name} disabled={busy || disabled} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} />
      <fieldset disabled={busy || disabled}><legend className="text-sm">{copy("pswitch.hub_keys.clients")}</legend><div className="mt-1 flex flex-wrap gap-x-4">{apps.map(app => <label key={app.id} className="flex min-h-10 items-center gap-2 text-xs"><input type="checkbox" checked={form.apps.includes(app.id)} onChange={() => toggle("apps", app.id)} />{copy(app.labelKey)}</label>)}</div></fieldset>
      <fieldset disabled={busy || disabled}><legend className="text-sm">{copy("pswitch.hub_keys.servers")}</legend><div className="mt-1 flex flex-wrap gap-x-4">{servers.map(server => <label key={server.id} className="flex min-h-10 items-center gap-2 text-xs"><input type="checkbox" checked={form.servers.includes(server.id)} onChange={() => toggle("servers", server.id)} />{server.name || server.id}</label>)}</div></fieldset>
      <label className="block text-sm">{copy("pswitch.hub_keys.tools")}<textarea rows={3} value={form.tools} disabled={busy || disabled} onChange={event => setForm(current => ({ ...current, tools: event.target.value }))} className="mt-1 w-full rounded-lg border border-oai-gray-300 bg-transparent p-3 font-mono text-xs dark:border-oai-gray-700" /></label>
      <Input type="number" min="1" max="32" label={copy("pswitch.hub_keys.concurrent")} value={form.maxConcurrent} disabled={busy || disabled} onChange={event => setForm(current => ({ ...current, maxConcurrent: Number(event.target.value) }))} />
      <div className="flex flex-wrap gap-2"><Button disabled={busy || disabled || !form.name.trim() || !form.apps.length || !form.servers.length || !dirty} onClick={() => { try { const tools = JSON.parse(form.tools); void mutate({ ...form, tools, id, action: id ? "update" : "create" }); } catch (error) { setError(error.message); } }}>{copy(id ? "shared.action.save" : "pswitch.hub_keys.create")}</Button><Button variant="secondary" disabled={busy} onClick={reset}>{copy("pswitch.hub_keys.clear")}</Button><Button variant="secondary" disabled={busy || disabled || !data} onClick={() => void load()}>{copy("pswitch.hub_keys.reload")}</Button></div>
    </div> : null}
    {token ? <div className="mt-3 space-y-2"><p className="text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.hub_keys.once")}</p><Input label={copy("pswitch.hub_keys.token")} value={token} readOnly /><div className="flex gap-2"><Button variant="secondary" onClick={async () => { try { await navigator.clipboard.writeText(token); } catch (error) { setError(error.message); } }}>{copy("shared.action.copy")}</Button><Button variant="secondary" onClick={() => setToken("")}>{copy("shared.dialog.close")}</Button></div></div> : null}
    {error ? <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p> : null}
  </details>;
}
