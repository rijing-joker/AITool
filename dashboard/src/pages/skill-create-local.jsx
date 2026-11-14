import React, { useState } from "react";
import { copy } from "../lib/copy";
import { Button } from "../ui/components";
import { ModalFrame } from "../ui/components/ModalFrame";
import { useGuardedDialog } from "../hooks/use-guarded-dialog";
import { skillLocalAction } from "./skill-local-details";
export function SkillCreateLocal({ busy, run }) {
  const [open, setOpen] = useState(false), [directory, setDirectory] = useState(""), [content, setContent] = useState(""), [error, setError] = useState("");
  const close = () => { setOpen(false); setDirectory(""); setContent(""); setError(""); };
  const guard = useGuardedDialog({ open, dirty: Boolean(directory || content), busy, onClose: close });
  const valid = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(directory) && directory.length <= 64 && content.trim();
  const save = () => run("create-local", async () => {
    setError("");
    try { await skillLocalAction("create_local", { directory, content, targets: [] }); close(); }
    catch (reason) { setError(reason.message); throw reason; }
  });
  return <><Button variant="secondary" size="sm" disabled={busy} onClick={() => setOpen(true)}>{copy("skills.local.create")}</Button><ModalFrame open={open} onClose={guard.requestClose} busy={busy} label={copy("skills.local.create")}>
    <div className="space-y-4 overflow-y-auto p-4 sm:p-6"><h2 className="text-lg font-semibold">{copy("skills.local.create")}</h2><p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("skills.local.create_hint")}</p>
      <label className="block space-y-1 text-sm">{copy("skills.local.create_name")}<input value={directory} maxLength={64} disabled={busy} onChange={event => setDirectory(event.target.value)} className="h-10 w-full rounded-lg border border-oai-gray-300 bg-transparent px-3 dark:border-oai-gray-700" /></label>
      <label className="block space-y-1 text-sm">{copy("skills.local.create_content")}<textarea aria-label={copy("skills.local.create_content")} value={content} disabled={busy} onChange={event => setContent(event.target.value)} className="min-h-64 w-full rounded-lg border border-oai-gray-300 bg-transparent p-3 font-mono text-xs dark:border-oai-gray-700" /></label>
      {error ? <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p> : null}</div>
    <div className="flex justify-end gap-2 border-t border-oai-gray-200 p-4 dark:border-oai-gray-800"><Button variant="secondary" disabled={busy} onClick={guard.requestClose}>{copy("shared.cancel")}</Button><Button disabled={busy || !valid} onClick={() => void save()}>{copy("shared.action.save")}</Button></div>
  </ModalFrame>{guard.confirmation}</>;
}
