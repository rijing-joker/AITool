import React, { useEffect, useState } from "react";
import { copy } from "../lib/copy";
import { mcpApi } from "../lib/provider-switch-api";
import { Button, Card } from "../ui/components";
export function McpJsonExchange({ disabled, run, onSaved, onEditorStateChange }) {
  const [text, setText] = useState(""), [preview, setPreview] = useState(null), [error, setError] = useState(""), [secrets, setSecrets] = useState(false);
  useEffect(() => { onEditorStateChange?.({ dirty: Boolean(text), busy: disabled }); return () => onEditorStateChange?.({ dirty: false, busy: false }); }, [text, disabled, onEditorStateChange]);
  const inspect = async () => {
    setPreview(null); setError(""); let document;
    try { document = JSON.parse(text); } catch { setError(copy("pswitch.mcp.json.invalid")); return; }
    const result = await run(() => mcpApi.exchange({ action: "preview", document })); if (result) setPreview(result);
  };
  const exportFile = async () => {
    const result = await run(() => mcpApi.exchange({ action: "export", includeSecrets: secrets })); if (!result) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(result.document, null, 2) + "\n"], { type: "application/json" })); const link = document.createElement("a"); link.href = url; link.download = "aitool-mcp.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <Card><details><summary className="min-h-10 cursor-pointer text-sm font-semibold">{copy("pswitch.mcp.json.title")}</summary>
    <p className="mt-2 text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.mcp.json.hint")}</p>
    <label className="mt-3 flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={secrets} disabled={disabled} onChange={event => setSecrets(event.target.checked)} />{copy("pswitch.mcp.json.secrets")}</label><Button variant="secondary" disabled={disabled} onClick={() => void exportFile()}>{copy("pswitch.mcp.json.export")}</Button>
    <label className="mt-4 block text-sm">{copy("pswitch.mcp.json.input")}<textarea rows={6} value={text} disabled={disabled} onChange={event => { setText(event.target.value); setPreview(null); setError(""); }} className="mt-2 w-full rounded-lg border border-oai-gray-300 bg-transparent p-3 font-mono text-xs dark:border-oai-gray-700" /></label>
    {error ? <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p> : null}
    {preview ? <div className="my-3 space-y-2"><p className="text-sm">{copy("pswitch.mcp.json.preview", { count: preview.additions.length })}</p><ul className="space-y-1 text-xs">{preview.additions.map(row => <li key={row.id} className="break-all">{row.id} · {row.transport} · {row.apps.join(", ")}</li>)}</ul>{preview.conflicts.length ? <p role="alert" className="break-all text-sm text-red-700 dark:text-red-300">{copy("pswitch.mcp.json.conflicts", { ids: preview.conflicts.join(", ") })}</p> : null}</div> : null}
    <div className="mt-3 flex flex-wrap gap-2"><Button variant="secondary" disabled={disabled || !text.trim()} onClick={() => void inspect()}>{copy("pswitch.mcp.json.inspect")}</Button><Button disabled={disabled || !preview || preview.conflicts.length > 0 || !preview.additions.length} onClick={() => void run(async () => { const result = await mcpApi.exchange({ action: "import", document: JSON.parse(text), revision: preview.revision }); setText(""); setPreview(null); await onSaved?.(); return result; })}>{copy("pswitch.mcp.json.import")}</Button><Button variant="ghost" disabled={disabled || !text} onClick={() => { setText(""); setPreview(null); }}>{copy("shared.action.cancel")}</Button></div>
  </details></Card>;
}
