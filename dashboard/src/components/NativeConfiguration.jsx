import React, { useEffect, useRef, useState } from "react";
import { copy } from "../lib/copy";
import { Button } from "../ui/components";
import { getLocalApiAuthHeaders } from "../lib/local-api-auth";
export async function nativeRequest(route, method = "GET", body) {
  try {
    const response = await fetch(`/api/provider-switch/${route}`, { method, cache: "no-store", headers: { ...await getLocalApiAuthHeaders(), "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      const messages = {
        NATIVE_CONFIG_CONFLICT: "native_config.conflict",
        NATIVE_DIRECTORY_ABSOLUTE: "config_directory.absolute",
        NATIVE_DIRECTORY_EXISTING: "config_directory.existing",
        NATIVE_DIRECTORY_APP: "config_directory.unsupported",
        NATIVE_DIRECTORY_STORE: "config_directory.store_error",
        NATIVE_DIRECTORY_INVALID: "config_directory.invalid",
        NATIVE_SCHEMA_UNSUPPORTED: "zcode_native.unsupported",
        NATIVE_SUBAGENT_FIELDS: "zcode_native.subagent_fields",
        NATIVE_OUTPUT_BUDGET: "zcode_native.output_budget",
        NATIVE_RECOVERY_INVALID: "zcode_native.recovery_error",
        NATIVE_CONFIG_INVALID: "zcode_native.invalid",
      };
      const key = response.status === 409 || response.status === 412 ? "native_config.conflict"
        : response.status === 401 || response.status === 403 ? "native_config.unauthorized"
        : messages[data.code] || "shared.error";
      throw Object.assign(new Error(copy(key)), { status: response.status });
    }
    return data;
  } catch (reason) { if (reason.status != null) throw reason; throw new Error(copy("shared.error")); }
}
export function ConfigurationDirectory({ onSelected, onBusyChange, disabled = false }) {
  const [data, setData] = useState(null), [app, setApp] = useState("claude"), [root, setRoot] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const lock = useRef(false);
  useEffect(() => { let live = true; nativeRequest("environments").then(value => { if (live) { setData(value); setRoot(value.roots.claude || ""); } }).catch(reason => { if (live) setError(reason.message); }); return () => { live = false; }; }, []);
  const reload = async () => { const next = await nativeRequest("environments"); setData(next); setRoot(next.roots[app] || ""); setError(""); };
  const save = async () => {
    if (lock.current || disabled || !data) return; lock.current = true; setBusy(true); onBusyChange?.(true); setError("");
    try { const next = await nativeRequest("environments", "PUT", { app, directory: root, revision: data.revision }); setData(next); setRoot(next.roots[app] || ""); await onSelected?.(next); }
    catch (reason) { setError(reason.message); } finally { lock.current = false; setBusy(false); onBusyChange?.(false); }
  };
  return <details className="mb-5 rounded-xl border border-oai-gray-200 p-4 dark:border-oai-gray-700">
    <summary className="cursor-pointer text-sm font-medium">{copy("config_directory.title")}</summary>
    <div className="mt-4 space-y-3">
      <p className="max-w-[72ch] text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-400">{copy("config_directory.hint")}</p>
      {data ? <div className="grid gap-3 sm:flex sm:flex-wrap sm:items-center">
        <label className="flex items-center gap-2 text-sm">{copy("config_directory.app")}
          <select aria-label={copy("config_directory.app")} disabled={busy || disabled} className="h-10 min-w-0 flex-1 rounded-md border border-oai-gray-300 bg-transparent px-2 dark:border-oai-gray-700" value={app} onChange={event => { const value = event.target.value; setApp(value); setRoot(data.roots[value] || ""); }}>
            {data.apps.map(app => <option key={app} value={app}>{app}</option>)}
          </select>
        </label>
        <label className="min-w-0 text-sm sm:flex-1">
          <span className="sr-only">{copy("config_directory.path")}</span>
          <input className="h-10 w-full min-w-0 rounded-md border border-oai-gray-300 bg-transparent px-3 dark:border-oai-gray-700" disabled={busy || disabled} value={root} placeholder={copy("config_directory.default")} onChange={event => setRoot(event.target.value)} />
        </label>
        <Button disabled={busy || disabled} onClick={() => void save()}>{copy("shared.action.save")}</Button>
        {error ? <Button variant="secondary" disabled={busy || disabled} onClick={() => void reload().catch(reason => setError(reason.message))}>{copy("shared.action.reload")}</Button> : null}
      </div> : null}
      {error ? <p role="alert" className="break-words text-sm text-red-700 dark:text-red-300">{error}</p> : null}
    </div>
  </details>;
}
export function ZcodeNativeEditor() {
  const [data, setData] = useState(null), [draft, setDraft] = useState([]), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const lock = useRef(false);
  const load = async () => { const value = await nativeRequest("zcode/native"); setData(value); setDraft(value.files); };
  useEffect(() => { void load().catch(reason => setError(reason.message)); }, []);
  const restore = async () => { if (lock.current) return; lock.current = true; setBusy(true); setError(""); try { const value = await nativeRequest("zcode/native", "POST", { revision: data.revision, recovery: data.recovery }); setData(value); setDraft(value.files); } catch (reason) { setError(reason.message); } finally { lock.current = false; setBusy(false); } };
  const save = async () => { if (lock.current) return; lock.current = true; setBusy(true); setError(""); try { const value = await nativeRequest("zcode/native", "PUT", { revision: data.revision, files: draft }); setData(value); setDraft(value.files); } catch (reason) { setError(reason.message); } finally { lock.current = false; setBusy(false); } };
  return <div className="space-y-4"><ConfigurationDirectory disabled={busy || (data && JSON.stringify(draft) !== JSON.stringify(data.files))} onSelected={() => void load().catch(reason => setError(reason.message))} /><p className="max-w-[72ch] text-sm leading-6 text-oai-gray-600 dark:text-oai-gray-400">{copy("zcode_native.hint")}</p>{data && !data.supported ? <p role="status" className="text-sm">{copy("zcode_native.unsupported")}</p> : null}{draft.map((file, index) => <label key={file.id} className="block space-y-2"><span className="break-all font-mono text-xs">{file.path}</span><textarea aria-label={file.id} spellCheck={false} disabled={busy || !data?.supported} rows={file.id.startsWith("agent:") ? 8 : 14} className="w-full rounded-lg border border-oai-gray-300 bg-transparent p-3 font-mono text-xs leading-5 dark:border-oai-gray-700" value={file.content} onChange={event => setDraft(rows => rows.map((row, at) => at === index ? { ...row, content: event.target.value } : row))} /></label>)}{error ? <p role="alert" className="break-words text-sm text-red-700 dark:text-red-300">{error}</p> : null}{data?.recovery ? <p className="break-all text-xs">{copy("zcode_native.backup")}: {data.recovery}</p> : null}<div className="flex flex-wrap gap-2">{data?.recovery ? <Button variant="secondary" disabled={busy} onClick={() => void restore()}>{copy("zcode_native.restore")}</Button> : null}<Button disabled={busy || !data?.supported || JSON.stringify(draft) === JSON.stringify(data.files)} onClick={() => void save()}>{copy("shared.action.save")}</Button><Button variant="secondary" disabled={busy} onClick={() => { setError(""); void load().catch(reason => setError(reason.message)); }}>{copy("shared.action.reload")}</Button></div></div>;
}
