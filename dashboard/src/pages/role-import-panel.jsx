import React, { useRef, useState } from "react";
import { copy } from "../lib/copy";
import { distributionApi } from "../lib/provider-switch-api";
import { Button } from "../ui/components";

export function RoleImportPanel({ disabled, onImported }) {
  const [source, setSource] = useState(""), [preview, setPreview] = useState(null), [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [result, setResult] = useState(null);
  const pending = useRef(false);
  const run = async (kind, action) => {
    if (pending.current || disabled) return;
    pending.current = true; setBusy(kind); setError("");
    try { await action(); } catch (failure) {
      const key = { ROLE_IMPORT_EXPIRED: "pswitch.roles.expired", ROLE_IMPORT_SOURCE_CHANGED: "pswitch.roles.source_changed", ROLE_IMPORT_LIBRARY_CHANGED: "pswitch.roles.library_changed" }[failure.payload?.code];
      setError(key ? copy(key) : failure.message);
    } finally { pending.current = false; setBusy(""); }
  };
  const eligible = (preview?.candidates || []).filter(row => { return ["new", "update"].includes(row.state); });
  return <details className="mt-4 border-t border-oai-gray-200 pt-3 dark:border-oai-gray-800">
    <summary className="min-h-10 cursor-pointer text-sm font-medium">{copy("pswitch.roles.import_title")}</summary>
    <p className="mb-3 max-w-[70ch] text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.roles.import_hint")}</p>
    <form className="flex flex-col items-start gap-3 sm:flex-row sm:items-end" onSubmit={event => {
      event.preventDefault(); void run("discover", async () => { setResult(null); const next = await distributionApi.discoverRoles(source.trim()); setPreview(next); setSelected(next.candidates.filter(row => ["new", "update"].includes(row.state)).map(row => row.path)); });
    }}>
      <label className="flex w-full min-w-0 flex-1 flex-col gap-1 text-xs"><span>{copy("pswitch.roles.source")}</span>
        <input value={source} disabled={disabled || Boolean(busy)} onChange={event => { setSource(event.target.value); setPreview(null); setResult(null); setSelected([]); }} placeholder={copy("pswitch.roles.source_placeholder")} spellCheck={false} autoComplete="off" className="h-10 w-full rounded-lg border border-oai-gray-300 bg-transparent px-3 text-sm placeholder:text-oai-gray-600 dark:border-oai-gray-700 dark:placeholder:text-oai-gray-400" />
      </label>
      <Button type="submit" variant="secondary" disabled={disabled || Boolean(busy) || !source.trim()}>{copy(busy === "discover" ? "pswitch.roles.discovering" : "pswitch.roles.discover")}</Button>
    </form>
    {preview ? <div className="mt-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="secondary" disabled={Boolean(busy) || disabled || !eligible.length} onClick={() => setSelected(eligible.map(row => row.path))}>{copy("pswitch.catalog.select_all")}</Button><Button size="sm" variant="secondary" disabled={Boolean(busy) || disabled || !selected.length} onClick={() => setSelected([])}>{copy("pswitch.catalog.select_none")}</Button><span className="text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.roles.selected", { count: selected.length })}</span></div>
      {!preview.candidates.length ? <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.roles.empty")}</p> : null}
      <ul className="max-h-96 divide-y divide-oai-gray-200 overflow-y-auto dark:divide-oai-gray-800">
        {preview.candidates.map(row => <li key={row.path} className="py-3">
          <label className="flex min-h-10 items-start gap-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-oai-brand-600" checked={selected.includes(row.path)} disabled={disabled || Boolean(busy) || !["new", "update"].includes(row.state)} onChange={event => setSelected(values => event.target.checked ? [...values, row.path] : values.filter(value => value !== row.path))} />
            <span className="min-w-0 flex-1"><span className="block break-words font-medium">{row.name}</span><span className="mt-1 block text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-400">{row.description}</span><span className="mt-1 block break-all font-mono text-xs text-oai-gray-500 dark:text-oai-gray-400">{row.path}</span></span>
            <span className="shrink-0 text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy(`pswitch.roles.state.${row.state}`)}</span>
          </label>
          <details className="ml-7 mt-1 text-xs"><summary className="min-h-10 cursor-pointer leading-10 text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.roles.read_prompt")}</summary><pre className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-oai-gray-50 p-3 font-mono leading-5 dark:bg-oai-gray-950">{row.prompt}</pre></details>
        </li>)}
      </ul>
      {preview.left.length ? <details className="text-xs text-oai-gray-600 dark:text-oai-gray-400"><summary className="min-h-10 cursor-pointer leading-5">{copy("pswitch.roles.skipped", { count: preview.left.length })}</summary><ul className="max-h-40 space-y-2 overflow-y-auto">{preview.left.map(item => <li key={item.path} className="break-all"><span className="font-mono">{item.path}</span>{" · "}{copy(item.reason === "duplicate" ? "pswitch.roles.duplicate" : "pswitch.roles.unsupported")}</li>)}</ul></details> : null}
      <Button disabled={disabled || Boolean(busy) || !selected.length} onClick={() => void run("import", async () => { const next = await distributionApi.importRoles(preview.token, selected); setResult(next); setPreview(null); setSelected([]); await onImported?.(); })}>{copy(busy === "import" ? "pswitch.roles.importing" : "pswitch.roles.import_selected")}</Button>
    </div> : null}
    {result ? <p role="status" className="mt-3 text-sm">{copy("pswitch.roles.done", { added: result.added.length, updated: result.updated.length })}</p> : null}
    {error ? <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p> : null}
  </details>;
}
