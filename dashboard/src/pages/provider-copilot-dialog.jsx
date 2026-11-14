import React, { useEffect, useRef, useState } from "react";
import { copy } from "../lib/copy";
import { providerSwitchApi } from "../lib/provider-switch-api";
import { Button } from "../ui/components";
import { ModalFrame } from "../ui/components/ModalFrame";
import { useGuardedDialog } from "../hooks/use-guarded-dialog";

export function ProviderCopilotDialog({ open, editing, onClose, onSaved, onDirtyChange }) {
  const [name, setName] = useState(""), [raw, setRaw] = useState(""), [error, setError] = useState(""), [saving, setSaving] = useState(false);
  const initial = useRef(""), operation = useRef(false);
  useEffect(() => {
    if (!open) return;
    const text = JSON.stringify(editing?.settingsConfig || { slotKey: "custom", provider: { type: "openai", wireApi: "responses", baseUrl: "", apiKey: "" }, models: [{ id: "", maxContextWindowTokens: 128000, maxOutputTokens: 8192 }] }, null, 2);
    setName(editing?.name || ""); setRaw(text); setError(""); initial.current = JSON.stringify([editing?.name || "", text]);
  }, [open, editing]);
  const dirty = open && JSON.stringify([name, raw]) !== initial.current;
  useEffect(() => { onDirtyChange?.(dirty, saving); }, [dirty, saving, onDirtyChange]);
  const guard = useGuardedDialog({ open, dirty, busy: saving, onClose });
  const save = async () => {
    if (operation.current) return; operation.current = true; setSaving(true); setError("");
    try {
      const settingsConfig = JSON.parse(raw);
      const payload = { name, category: "custom", settingsConfig };
      const result = editing ? await providerSwitchApi.updateProvider("copilot", editing.id, payload) : await providerSwitchApi.createProvider("copilot", payload);
      await onSaved(copy("pswitch.provider.applied_live", { name: result.provider.name })); onClose();
    } catch (reason) { setError(reason.message); } finally { operation.current = false; setSaving(false); }
  };
  return <><ModalFrame open={open} onClose={guard.requestClose} busy={saving} label={copy("pswitch.copilot.title")}>
    <div className="space-y-4 overflow-y-auto p-4 sm:p-6">
      <h2 className="text-lg font-semibold">{copy("pswitch.copilot.title")}</h2>
      <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.copilot.hint")}</p>
      <label className="block space-y-1 text-sm">{copy("pswitch.provider.name")}<input value={name} onChange={event => setName(event.target.value)} disabled={saving} className="h-10 w-full rounded-lg border border-oai-gray-300 bg-transparent px-3 dark:border-oai-gray-700" /></label>
      <label className="block space-y-1 text-sm">{copy("pswitch.provider.config")}<textarea aria-label={copy("pswitch.provider.config")} value={raw} onChange={event => setRaw(event.target.value)} disabled={saving} spellCheck={false} className="min-h-72 w-full rounded-lg border border-oai-gray-300 bg-transparent p-3 font-mono text-xs dark:border-oai-gray-700" /></label>
      {error ? <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p> : null}
    </div>
    <div className="flex justify-end gap-2 border-t border-oai-gray-200 p-4 dark:border-oai-gray-800"><Button variant="secondary" disabled={saving} onClick={guard.requestClose}>{copy("pswitch.action.cancel")}</Button><Button disabled={saving || !name.trim()} onClick={() => void save()}>{copy("pswitch.action.save")}</Button></div>
  </ModalFrame>{guard.confirmation}</>;
}
