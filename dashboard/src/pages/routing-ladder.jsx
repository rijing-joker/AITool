import React, { useEffect, useRef, useState } from "react";
import { copy } from "../lib/copy";
import { providerGroupsApi, stripResponseFields } from "../lib/easy-providers";
import { proxyApi } from "../lib/proxy-api";
import { usePrivacyText } from "../lib/proxy-privacy";
import { useVisiblePolling } from "../hooks/use-visible-polling";
import { Button } from "../ui/components";
import { routingStats } from "../lib/routing-stats";
const field = "h-10 w-24 rounded-md border border-oai-gray-300 bg-transparent px-2 dark:border-oai-gray-700";
const groupIdentity = row => JSON.stringify([row.name ?? "", row["base-url"] ?? row.baseUrl ?? "", row.prefix ?? ""]);
const keyIdentity = row => row["api-key"] ?? row.apiKey ?? "";
export function rebaseRoutingDraft(before, draft, latest) {
  const next = structuredClone(latest);
  const changed = (a, b, fields) => fields.some(field => a[field] !== b[field]);
  const apply = (a, b, target, fields) => {
    for (const field of fields) if (a[field] !== b[field]) {
      if (b[field] === undefined) delete target[field]; else target[field] = b[field];
    }
  };
  before.forEach((group, index) => {
    const edited = draft[index];
    const editedKeys = (group.keys || []).map((key, keyIndex) => ({ key, edited: edited.keys[keyIndex] }))
      .filter(row => changed(row.key, row.edited, ["priority", "weight"]));
    if (!changed(group, edited, ["priority"]) && !editedKeys.length) return;
    const identity = groupIdentity(group), matches = next.filter(row => groupIdentity(row) === identity);
    if (before.filter(row => groupIdentity(row) === identity).length !== 1 || matches.length !== 1) throw new Error(copy("routing_ladder.reload_unmatched"));
    const target = matches[0];
    apply(group, edited, target, ["priority"]);
    for (const row of editedKeys) {
      const identity = keyIdentity(row.key), matches = (target.keys || []).filter(key => keyIdentity(key) === identity);
      if (!identity || group.keys.filter(key => keyIdentity(key) === identity).length !== 1 || matches.length !== 1) throw new Error(copy("routing_ladder.reload_unmatched"));
      apply(row.key, row.edited, matches[0], ["priority", "weight"]);
    }
  });
  return next;
}
function DraftNumber({ value, onCommit, ...props }) {
  const [text, setText] = useState(value ?? "");
  useEffect(() => { setText(value ?? ""); }, [value]);
  return <input {...props} value={text} onChange={event => setText(event.target.value)} onBlur={() => onCommit(text === "" ? undefined : Number(text))} />;
}
export function RoutingLadder({ section, groups, onSaved, onReloaded, onEditorStateChange }) {
  const [open, setOpen] = useState(false), [draft, setDraft] = useState(groups), [busy, setBusy] = useState(false), [error, setError] = useState(""), [records, setRecords] = useState([]);
  const baseline = useRef(groups), lock = useRef(false), display = usePrivacyText();
  const [matched, setMatched] = useState([]);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let live = true;
    void routingStats(section, draft, records).then(rows => { if (live) setMatched(rows); }).catch(() => { if (live) setMatched([]); });
    return () => { live = false; };
  }, [section, draft, records]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline.current);
  useEffect(() => { onEditorStateChange?.({ dirty, busy }); }, [dirty, busy, onEditorStateChange]);
  useEffect(() => { if (!dirty) { baseline.current = groups; setDraft(groups); } }, [groups, dirty]);
  useVisiblePolling(async () => {
    if (!open) return;
    try { setRecords((await proxyApi.records({ pageSize: 1000 })).records); } catch { setRecords([]); }
  }, 5000);
  const change = (index, key, value) => setDraft(current => current.map((row, position) => position === index ? { ...row, [key]: value } : row));
  const save = async () => {
    if (lock.current) return; lock.current = true; setBusy(true); setError(""); setNotice("");
    try {
      for (const group of draft) {
        if (!Number.isInteger(group.priority ?? 0) || Math.abs(group.priority ?? 0) > 2147483647) throw new Error(copy("proxy.upstream.error.priorityInteger"));
        for (const key of group.keys || []) { if (key.priority != null && (!Number.isInteger(key.priority) || Math.abs(key.priority) > 2147483647)) throw new Error(copy("proxy.upstream.error.priorityInteger")); if (key.weight != null && (!Number.isInteger(key.weight) || 0 > key.weight || key.weight > 1000000)) throw new Error(copy("routing_ladder.invalid_weight")); }
      }
      await providerGroupsApi.put(section, draft.map(stripResponseFields), baseline.current);
      baseline.current = draft; await onSaved();
    } catch (reason) { setError(reason.message); }
    finally { lock.current = false; setBusy(false); }
  };
  const reload = async () => {
    if (lock.current) return; lock.current = true; setBusy(true); setNotice("");
    try {
      const latest = await providerGroupsApi.get(section);
      const rebased = rebaseRoutingDraft(baseline.current, draft, latest);
      onReloaded?.(latest); baseline.current = latest; setDraft(rebased); setError("");
      setNotice(copy("routing_ladder.reloaded"));
    } catch (reason) { setError(reason.message); }
    finally { lock.current = false; setBusy(false); }
  };
  const changes = draft.flatMap((group, index) => {
    const before = baseline.current[index]; if (!before) return [];
    const rows = [];
    if ((group.priority ?? 0) !== (before.priority ?? 0)) rows.push({ group: index, key: null, field: "priority", before: before.priority ?? 0, after: group.priority ?? 0 });
    (group.keys || []).forEach((key, keyIndex) => { for (const field of ["priority", "weight"]) if (key[field] !== before.keys?.[keyIndex]?.[field]) rows.push({ group: index, key: keyIndex, field, before: before.keys?.[keyIndex]?.[field], after: key[field] }); });
    return rows;
  });
  const keyLabel = (group, key) => display(matched.find(row => row.groupIndex === group && row.keyIndex === key)?.label || copy("routing_ladder.key", { key: key + 1 }));
  const priorities = [...new Set(draft.map(row => row.priority ?? 0))].sort((a, b) => { return b - a; });
  return <details open={open} onToggle={event => setOpen(event.currentTarget.open)} className="rounded-xl border border-oai-gray-200 p-4 dark:border-oai-gray-800">
    <summary className="cursor-pointer text-sm font-medium">{copy("routing_ladder.title")}</summary>
    {open ? <div className="mt-4 space-y-4">
      <p className="text-xs leading-5 text-oai-gray-500 dark:text-oai-gray-400">{copy("routing_ladder.hint")}</p>
      <p className="text-xs tabular-nums">{copy("routing_ladder.stats", { requests: records.length, failed: records.filter(row => row.failed).length })}</p>
      <p className="max-w-[72ch] text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-400">{copy("routing_ladder.match_hint")}</p>
      <ul className="space-y-1 text-xs tabular-nums">{[...new Set(matched.map(row => row.priority))].sort((a, b) => { return b - a; }).map(priority => {
        const rows = matched.filter(row => { return row.priority === priority; });
        return <li key={priority}>{copy("proxy.upstream.field.priority")}: {priority} · {copy("routing_ladder.stats", { requests: rows.reduce((sum, row) => sum + row.requests, 0), failed: rows.reduce((sum, row) => sum + row.failed, 0) })}</li>;
      })}</ul>
      {!draft.length ? <p className="text-sm">{copy("routing_ladder.empty")}</p> : null}
      {priorities.map((priority, lane) => <section key={priority} className="border-l border-oai-gray-300 pl-4 dark:border-oai-gray-700">
        <h3 className="text-sm font-medium">{copy("routing_ladder.tier", { tier: lane + 1, priority })}</h3>
        {draft.map((group, index) => { return (group.priority ?? 0) === priority ? <div key={index} className="mt-3 flex flex-wrap items-center gap-3 text-xs">
          <strong className="min-w-24 break-all">{display(group.name || section)}</strong>
          <label>{copy("proxy.upstream.field.priority")} <DraftNumber className={field} type="number" step="1" disabled={busy} value={group.priority ?? 0} onCommit={value => change(index, "priority", value ?? 0)} /></label>
          {(group.keys || []).map((key, keyIndex) => <div key={keyIndex} className="flex flex-wrap gap-3"><label>{keyLabel(index, keyIndex)} · {copy("proxy.upstream.field.priority")} <DraftNumber className={field} type="number" step="1" disabled={busy} value={key.priority} placeholder={String(group.priority ?? 0)} onCommit={value => change(index, "keys", group.keys.map((item, position) => position === keyIndex ? { ...item, priority: value } : item))} /></label><label>{keyLabel(index, keyIndex)} · {copy("routing_ladder.weight")} <input className={field} type="number" min="0" max="1000000" step="1" placeholder={copy("routing_ladder.inherited")} disabled={busy} value={key.weight ?? ""} onChange={event => change(index, "keys", group.keys.map((item, position) => position === keyIndex ? { ...item, weight: event.target.value === "" ? undefined : event.target.valueAsNumber } : item))} /></label><span className="self-center text-oai-gray-600 dark:text-oai-gray-400">{copy("routing_ladder.stats", { requests: matched.find(row => row.groupIndex === index && row.keyIndex === keyIndex)?.requests ?? 0, failed: matched.find(row => row.groupIndex === index && row.keyIndex === keyIndex)?.failed ?? 0 })}</span></div>)}
        </div> : null; })}
      </section>)}
      {changes.length ? <section className="border-t border-oai-gray-200 pt-3 dark:border-oai-gray-800"><h3 className="text-sm font-medium">{copy("routing_ladder.preview", { count: changes.length })}</h3><ul className="mt-2 space-y-2 text-xs tabular-nums">{changes.map((change, index) => <li key={index} className="break-words">{display(draft[change.group].name || section)} · {change.key === null ? copy("routing_ladder.group") : keyLabel(change.group, change.key)} · {copy(change.field === "priority" ? "proxy.upstream.field.priority" : "routing_ladder.weight")} · {change.before ?? copy("routing_ladder.inherited")} → {change.after ?? copy("routing_ladder.inherited")}</li>)}</ul></section> : null}
      {error ? <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p> : null}
      {notice ? <p role="status" className="text-sm">{notice}</p> : null}
      <div className="flex flex-wrap gap-2"><Button disabled={!dirty || busy} onClick={() => void save()}>{copy("shared.action.save")}</Button>{error ? <Button variant="secondary" disabled={busy} onClick={() => void reload()}>{copy("routing_ladder.reload_keep")}</Button> : null}<Button variant="secondary" disabled={busy} onClick={() => { baseline.current = groups; setDraft(groups); setError(""); setNotice(""); }}>{copy("shared.action.cancel")}</Button></div>
    </div> : null}
  </details>;
}
