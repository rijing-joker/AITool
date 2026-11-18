import React, { useCallback, useEffect, useRef, useState } from "react";
import { copy } from "../lib/copy";
import { providerSwitchApi } from "../lib/provider-switch-api";
import { Button, Input, Select } from "../ui/components";

function effortsFor(models) {
  const candidates = ["off", "on", ...new Set(models.flatMap(model => model.efforts))];
  return candidates.filter(effort => models.length && models.every(model => effort === "off" ? model.canDisableThinking : model.thinking && (effort === "on" || !model.efforts.length || model.efforts.includes(effort))));
}
const messageFor = reason => {
  const message = String(reason?.message || reason);
  if (/CONFLICT|changed|reload/i.test(message)) return copy("pswitch.kimi.options.error.conflict");
  if (/ENVIRONMENT/.test(message)) return copy("pswitch.kimi.options.error.environment");
  if (/ALWAYS_THINKING|CANNOT_DISABLE/.test(message)) return copy("pswitch.kimi.options.error.always");
  if (/EFFORT|default_effort/.test(message)) return copy("pswitch.kimi.options.error.effort");
  if (/secondary_model|missing model/.test(message)) return copy("pswitch.kimi.options.error.pool");
  return copy("pswitch.kimi.options.error.generic");
};

export function ProviderKimiOptions({ onEditorStateChange, revision }) {
  const [state, setState] = useState(null), [draft, setDraft] = useState(null), [phase, setPhase] = useState(null), [error, setError] = useState(""), [saved, setSaved] = useState(false);
  const busy = phase !== null;
  const pending = useRef(false), generation = useRef(0), controller = useRef(null);
  const dirty = Boolean(state && draft && JSON.stringify(state.config) !== JSON.stringify(draft));
  useEffect(() => { onEditorStateChange?.({ dirty, busy }); }, [dirty, busy, onEditorStateChange]);
  useEffect(() => () => { generation.current++; controller.current?.abort(); onEditorStateChange?.({ dirty: false, busy: false }); }, [onEditorStateChange]);
  const load = useCallback(async () => {
    if (pending.current) return;
    pending.current = true; setPhase("loading"); setError(""); setSaved(false);
    const current = ++generation.current; controller.current?.abort(); controller.current = new AbortController();
    try {
      const next = await providerSwitchApi.getKimiRuntimeOptions(controller.current.signal);
      if (current === generation.current) { setState(next); setDraft(structuredClone(next.config)); }
    } catch (reason) { if (current === generation.current && reason.name !== "AbortError") setError(messageFor(reason)); }
    finally { if (current === generation.current) { pending.current = false; setPhase(null); } }
  }, []);
  useEffect(() => { if (!dirty) void load(); }, [revision]);
  const change = (section, key, value) => { setSaved(false); setDraft(current => ({ ...current, [section]: { ...current[section], [key]: value } })); };
  const save = async () => {
    if (pending.current || !state || !dirty) return;
    pending.current = true; setPhase("saving"); setError(""); setSaved(false);
    const current = ++generation.current; controller.current = new AbortController();
    try {
      const next = await providerSwitchApi.saveKimiRuntimeOptions(draft, state.revision, controller.current.signal);
      if (current === generation.current) { setState(next); setDraft(structuredClone(next.config)); setSaved(true); }
    } catch (reason) { if (current === generation.current && reason.name !== "AbortError") setError(messageFor(reason)); }
    finally { if (current === generation.current) { pending.current = false; setPhase(null); } }
  };
  const models = state?.models || [], main = models.find(model => model.alias === state.defaultModel);
  const selected = draft?.secondary.models === null ? [draft?.secondary.defaultModel || state?.defaultModel].filter(Boolean) : Object.keys(draft?.secondary.models || {});
  const displayModels = [...models, ...selected.filter(alias => !models.some(model => model.alias === alias)).map(alias => ({ alias }))];
  const poolModels = selected.map(alias => models.find(model => model.alias === alias)).filter(Boolean);
  const poolInvalid = Boolean(draft?.secondary.models !== null && (!selected.length || !selected.includes(draft?.secondary.defaultModel)));
  const mainEfforts = main ? effortsFor([main]).filter(value => value !== "off") : [];
  const poolEfforts = effortsFor(poolModels);
  const effortOptions = (values, selectedValue) => [{ value: "inherit", label: copy("pswitch.kimi.options.inherit") }, ...[...new Set([...values, ...(selectedValue ? [selectedValue] : [])])].map(value => ({ value, label: value }))];
  const togglePool = alias => {
    const pool = { ...(draft.secondary.models || {}) };
    if (Object.hasOwn(pool, alias)) delete pool[alias]; else pool[alias] = "";
    change("secondary", "models", pool);
  };
  return <details className="mb-4 rounded-lg border border-oai-gray-200 p-4 dark:border-oai-gray-800">
    <summary className="min-h-10 cursor-pointer text-sm font-semibold">{copy("pswitch.kimi.options.title")}</summary>
    <p className="mt-2 text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.kimi.options.hint")}</p>
    {busy ? <p className="mt-3 text-sm" role="status">{copy(phase === "saving" ? "pswitch.action.saving" : "shared.loading")}</p> : null}
    {saved ? <p role="status" className="mt-3 text-sm text-oai-gray-700 dark:text-oai-gray-300">{copy("pswitch.kimi.options.saved")}</p> : null}
    {draft ? <fieldset disabled={busy} className="mt-4 space-y-4">
      <p className="break-all text-sm">{copy("pswitch.kimi.options.main", { model: state.defaultModel || copy("shared.placeholder.short") })}</p>
      {main && !main.canDisableThinking ? <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.kimi.options.error.always")}</p> : null}
      {state.environmentControlled ? <p className="text-sm text-amber-800 dark:text-amber-300">{copy("pswitch.kimi.options.environment")}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="mb-1 block text-sm">{copy("pswitch.kimi.options.thinking")}</label>
          <Select ariaLabel={copy("pswitch.kimi.options.thinking")} disabled={state.environmentControlled} value={draft.thinking.enabled === null ? "inherit" : draft.thinking.enabled ? "on" : "off"} onValueChange={value => change("thinking", "enabled", value === "inherit" ? null : value === "on")} options={[{ value: "inherit", label: copy("pswitch.kimi.options.inherit") }, { value: "on", label: copy("pswitch.kimi.options.on") }, { value: "off", label: copy("pswitch.kimi.options.off"), disabled: main && !main.canDisableThinking }]} className="w-full" matchTriggerWidth />
        </div>
        <div><label className="mb-1 block text-sm">{copy("pswitch.kimi.options.main_effort")}</label>
          <Select ariaLabel={copy("pswitch.kimi.options.main_effort")} value={draft.thinking.effort || "inherit"} disabled={draft.thinking.enabled === false || state.environmentControlled} options={effortOptions(mainEfforts, draft.thinking.effort)} onValueChange={value => change("thinking", "effort", value === "inherit" ? null : value)} className="w-full" matchTriggerWidth />
        </div>
      </div>
      <div className="border-t border-oai-gray-200 pt-4 dark:border-oai-gray-800">
        <h3 className="text-sm font-semibold">{copy("pswitch.kimi.options.secondary")}</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div><label className="mb-1 block text-sm">{copy("pswitch.kimi.options.default")}</label>
            <Select ariaLabel={copy("pswitch.kimi.options.default")} value={draft.secondary.defaultModel || "inherit"} options={[{ value: "inherit", label: copy("pswitch.kimi.options.inherit") }, ...models.map(model => ({ value: model.alias, label: model.alias }))]} onValueChange={value => change("secondary", "defaultModel", value === "inherit" ? null : value)} className="w-full" matchTriggerWidth />
          </div>
          <div><label className="mb-1 block text-sm">{copy("pswitch.kimi.options.pool_effort")}</label>
            <Select ariaLabel={copy("pswitch.kimi.options.pool_effort")} value={draft.secondary.defaultEffort || "inherit"} options={effortOptions(poolEfforts, draft.secondary.defaultEffort)} onValueChange={value => change("secondary", "defaultEffort", value === "inherit" ? null : value)} className="w-full" matchTriggerWidth />
          </div>
        </div>
        <label className="mt-3 flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={draft.secondary.models !== null} onChange={event => change("secondary", "models", event.target.checked ? Object.fromEntries(selected.map(alias => [alias, ""])) : null)} className="h-4 w-4 accent-oai-brand-600" />{copy("pswitch.kimi.options.pool")}</label>
        {draft.secondary.models !== null ? <div className="mt-2 max-h-96 space-y-2 overflow-y-auto">
          {displayModels.map(model => <div key={model.alias} className="grid items-center gap-2 sm:grid-cols-2">
            <label className="flex min-h-10 min-w-0 items-center gap-2 text-sm"><input type="checkbox" checked={selected.includes(model.alias)} onChange={() => togglePool(model.alias)} className="h-4 w-4 shrink-0 accent-oai-brand-600" /><span className="break-all font-mono">{model.alias}</span></label>
            {selected.includes(model.alias) ? <div className="min-w-0"><label htmlFor={`kimi-purpose-${encodeURIComponent(model.alias)}`} className="mb-1 block text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.kimi.options.purpose")}</label><Input id={`kimi-purpose-${encodeURIComponent(model.alias)}`} aria-label={copy("pswitch.kimi.options.description", { model: model.alias })} value={draft.secondary.models[model.alias]} onChange={event => change("secondary", "models", { ...draft.secondary.models, [model.alias]: event.target.value })} maxLength={2048} className="w-full" /></div> : null}
          </div>)}
          {!models.length ? <p className="text-sm">{copy("pswitch.kimi.options.empty")}</p> : null}
        </div> : null}
        {poolInvalid ? <p className="mt-2 text-sm text-amber-800 dark:text-amber-300">{copy("pswitch.kimi.options.error.pool")}</p> : null}
        {!poolEfforts.length && selected.length ? <p className="mt-2 text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.kimi.options.no_common_effort")}</p> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={!dirty || poolInvalid} onClick={() => void save()}>{copy(phase === "saving" ? "pswitch.action.saving" : "pswitch.kimi.options.save")}</Button>
        <Button variant="secondary" disabled={!dirty} onClick={() => { setDraft(structuredClone(state.config)); setError(""); setSaved(false); }}>{copy("shared.cancel")}</Button>
        <Button variant="secondary" disabled={state.environmentControlled} onClick={() => { setSaved(false); setDraft({ thinking: { enabled: null, effort: null }, secondary: { defaultModel: null, models: null, defaultEffort: null } }); }}>{copy("pswitch.kimi.options.reset")}</Button>
        <Button variant="secondary" disabled={dirty} onClick={() => void load()}>{copy("pswitch.action.reload")}</Button>
      </div>
    </fieldset> : null}
    {error ? <div className="mt-3 space-y-2"><p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>{!draft ? <Button variant="secondary" disabled={busy} onClick={() => void load()}>{copy("pswitch.action.reload")}</Button> : null}{dirty ? <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.kimi.options.reload_hint")}</p> : null}</div> : null}
  </details>;
}
