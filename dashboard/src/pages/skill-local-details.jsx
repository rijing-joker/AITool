import { repositoryLabel } from "../lib/skill-repository";
import React, { useState } from "react";
import { Button } from "../ui/components";
import { copy } from "../lib/copy";
import { getLocalApiAuthHeaders } from "../lib/local-api-auth";
export async function skillLocalAction(action, body) {
  const response = await fetch("/functions/tokentracker-skills", { method: "POST", headers: { ...await getLocalApiAuthHeaders(), "content-type": "application/json" }, body: JSON.stringify({ action, ...body }) });
  const result = await response.json();
  if (!response.ok || result.ok === false) throw new Error(copy("skills.local.error"));
  return result;
}
export function SkillLocalNote({ skill }) {
  const [note, setNote] = useState(skill.note || ""), [saved, setSaved] = useState(skill.note || ""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const save = async () => {
    setBusy(true); setError("");
    try { await skillLocalAction("set_note", { id: skill.id, note }); setSaved(note.trim()); window.dispatchEvent(new CustomEvent("skills:metadataChanged")); }
    catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  };
  return <div className="mt-4 space-y-2">
    <label className="block text-sm font-medium" htmlFor="skill-local-note">{copy("skills.local.note")}</label>
    <textarea id="skill-local-note" value={note} maxLength={1000} disabled={busy} onChange={event => setNote(event.target.value)} rows={3} className="w-full rounded-lg border border-oai-gray-300 bg-oai-white p-3 text-sm dark:border-oai-gray-700 dark:bg-oai-gray-900" />
    <Button variant="secondary" disabled={busy || note.trim() === saved} onClick={save}>{copy("shared.action.save")}</Button>
    {error ? <p role="alert" className="text-xs text-red-700 dark:text-red-300">{error}</p> : null}
  </div>;
}
export function NewSourceSkills({ skills, onInstall, onIgnore, busy }) {
  if (!skills.length) return null;
  return <details className="mb-4 rounded-lg border border-oai-gray-200 px-4 py-2 dark:border-oai-gray-800">
    <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium">{copy("skills.local.discovered", { count: skills.length })}</summary>
    <ul className="divide-y divide-oai-gray-200 dark:divide-oai-gray-800">
      {skills.map(skill => <li key={skill.id} className="flex flex-wrap items-center gap-3 py-3">
        <div className="min-w-0 flex-1"><p className="break-words text-sm font-medium">{skill.name}</p><p className="break-all text-xs text-oai-gray-600 dark:text-oai-gray-400">{repositoryLabel(skill)} · {skill.directory}</p></div>
        <Button variant="secondary" disabled={busy} onClick={() => onInstall(skill)}>{copy("skills.local.install")}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => onIgnore(skill)}>{copy("skills.local.ignore")}</Button>
      </li>)}
    </ul>
  </details>;
}
