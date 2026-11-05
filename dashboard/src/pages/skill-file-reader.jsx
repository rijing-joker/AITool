import React, { useEffect, useRef, useState } from "react";
import { copy } from "../lib/copy";
import { getLocalApiAuthHeaders } from "../lib/local-api-auth";
import { Button } from "../ui/components";
function fileTree(files) {
  const root = new Map();
  for (const file of files || []) {
    const parts = file.path.split("/"); let branch = root;
    parts.forEach((name, index) => { if (!branch.has(name)) branch.set(name, { name, path: parts.slice(0, index + 1).join("/"), children: new Map() }); const node = branch.get(name); if (index === parts.length - 1) node.file = file; else branch = node.children; });
  }
  return root;
}
function FileBranch({ nodes, selected, onRead }) {
  return <ul>{[...nodes.values()].map(node => <li key={node.path}>{node.file ? <button type="button" title={node.path} aria-pressed={selected === node.path} className={`flex min-h-10 w-full items-center justify-between gap-2 px-2 text-left text-xs hover:bg-oai-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-oai-brand-500 dark:hover:bg-oai-gray-800 ${selected === node.path ? "bg-oai-gray-100 dark:bg-oai-gray-800" : ""}`} onClick={() => onRead(node.file)}><span className="min-w-0 break-all font-mono">{node.name}</span><span className="shrink-0 tabular-nums text-oai-gray-500 dark:text-oai-gray-400">{copy("skills.files.bytes", { size: node.file.size })}</span></button> : <details open><summary className="min-h-10 cursor-pointer break-all px-2 py-2 text-xs font-medium">{node.name}</summary><div className="ml-4"><FileBranch nodes={node.children} selected={selected} onRead={onRead} /></div></details>}</li>)}</ul>;
}
export function SkillFileReader({ skill }) {
  const [files, setFiles] = useState(null), [content, setContent] = useState(null), [selected, setSelected] = useState("");
  const [target, setTarget] = useState(skill.targets?.[0] || ""), [error, setError] = useState(""), [loading, setLoading] = useState(false), [truncated, setTruncated] = useState(false);
  const generation = useRef(0);
  const request = async params => {
    const response = await fetch(`/functions/tokentracker-skills?${new URLSearchParams({ id: skill.id, target, ...params })}`, { headers: await getLocalApiAuthHeaders(), cache: "no-store" });
    const result = await response.json(); if (!response.ok || result.ok === false) throw new Error(result.error || copy("skills.files.failed")); return result;
  };
  const load = async () => {
    const version = ++generation.current; setLoading(true); setContent(null); setFiles(null); setError("");
    try { const result = await request({ mode: "files" }); if (version === generation.current) { setFiles(result.files); setTruncated(result.truncated); setSelected(""); } }
    catch (reason) { if (version === generation.current) setError(reason.message); }
    finally { if (version === generation.current) setLoading(false); }
  };
  useEffect(() => { void load(); return () => { generation.current++; }; }, [skill.id, target]);
  const read = async file => {
    const version = ++generation.current; setSelected(file.path); setContent(null); setLoading(true); setError("");
    try { const result = await request({ mode: "file", path: file.path, revision: file.revision }); if (version === generation.current) setContent(result.text); }
    catch (reason) { if (version === generation.current) setError(reason.message); }
    finally { if (version === generation.current) setLoading(false); }
  };
  if (skill.remote) return null;
  return <section className="mt-6 space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">{copy("skills.files.title")}</h3><Button size="sm" variant="ghost" disabled={loading} onClick={() => void load()}>{copy("proxy.settings.reload")}</Button></div>
    <p className="text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-400">{copy("skills.files.hint")}</p>
    {!skill.managed && 1 < Object.keys(skill.targetPaths || {}).length ? <label className="block text-xs">{copy("skills.files.source")}<select value={target} onChange={event => setTarget(event.target.value)} className="mt-1 h-10 w-full rounded-md border border-oai-gray-300 bg-transparent px-2 dark:border-oai-gray-700">{Object.keys(skill.targetPaths).map(id => <option key={id} value={id}>{id}</option>)}</select></label> : null}
    {loading ? <p role="status" className="text-xs">{copy("shared.loading")}</p> : null}{error ? <p role="alert" className="break-words text-xs text-red-700 dark:text-red-300">{error}</p> : null}
    {files?.length === 0 ? <p className="text-xs">{copy("skills.files.empty")}</p> : null}
    {truncated ? <p className="text-xs">{copy("skills.files.truncated")}</p> : null}
    {files?.length ? <div className="max-h-48 overflow-y-auto border-y border-oai-gray-200 dark:border-oai-gray-800"><FileBranch nodes={fileTree(files)} selected={selected} onRead={file => void read(file)} /></div> : null}
    {content !== null ? <div><p className="mb-2 break-all text-xs font-medium">{selected}</p><pre tabIndex={0} aria-label={selected} className="max-h-96 overflow-auto rounded-md bg-oai-gray-50 p-3 text-xs leading-5 dark:bg-oai-gray-900">{content}</pre></div> : null}
  </section>;
}
