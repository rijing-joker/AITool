import React, { useEffect, useRef, useState } from "react";
import { copy } from "../lib/copy";
import { configErrorMessage } from "../lib/proxy-api";
import { getLocalApiAuthHeaders } from "../lib/local-api-auth";
import { Button, Card } from "../ui/components";

export function validConfigDuration(value, seconds = false, disabled = false) {
  if (disabled && ["0", "0s", "none", "unlimited", "disabled", "off", "never"].includes(value.toLowerCase())) return true;
  if (seconds && /^\d+$/.test(value)) return Number(value) <= 9223372036 && Number(value) > 0;
  const units = { ns: 1, us: 1000, "µs": 1000, "μs": 1000, ms: 1e6, s: 1e9, m: 6e10, h: 3.6e12 };
  let end = 0, total = 0;
  for (const part of value.matchAll(/(\d+(?:\.\d*)?|\.\d+)(ns|us|µs|μs|ms|s|m|h)/g)) {
    if (part.index !== end) return false;
    end += part[0].length; total += Number(part[1]) * units[part[2]];
  }
  return end === value.length && total <= 9223372036854775807 && total >= 1 && end > 0;
}
const specs = [
  ["requests.streaming.send-keepalive-before-ft", "boolean", "beforeToken"],
  ["requests.streaming.keepalive-seconds", "integer", "streamHeartbeat", -2147483648],
  ["requests.nonstream-keepalive-interval", "integer", "nonstreamHeartbeat", -2147483648],
  ["requests.tls-handshake-timeout-seconds", "integer", "tlsTimeout", 0],
  ["routing.cooldown.transient-error-cooldown-seconds", "integer", "cooldown", -1],
  ["routing.cooldown.save-cooldown-status", "boolean", "persistCooldown"],
  ["routing.session-affinity-subagents", "boolean", "subagentAffinity"],
  ["client.codex.web-search-result-cache.enabled", "boolean", "searchCache"],
  ["client.codex.web-search-result-cache.ttl", "seconds", "searchTtl"],
  ["client.codex.web-search-result-cache.limit", "integer", "searchLimit", 0],
  ["server.max-request-body-bytes", "integer", "bodyLimit", 0],
  ["server.response-compression.enabled", "boolean", "compression"],
  ["server.response-compression.min-bytes", "integer", "compressionMin", 0],
  ["requests.passthrough-headers", "boolean", "passthrough"],
  ["upstream.codex.stream-bootstrap-buffering", "boolean", "bootstrapBuffer"],
  ["upstream.codex.stream-bootstrap-timeout", "duration", "bootstrapTimeout"],
  ["upstream.codex.upstream-request-compression", "boolean", "requestCompression"],
  ["upstream.codex.upstream-request-compression-min-bytes", "integer", "requestCompressionMin", 0],
  ["upstream.codex.websocket-compression", "boolean", "websocketCompression"],
  ["upstream.codex.response-steering", "boolean", "responseSteering"],
  ["upstream.codex.orphan-delegation-compatibility", "boolean", "orphanDelegation"],
  ["upstream.codex.model-level-cooling", "boolean", "codexCooling"],
  ["upstream.claude.tool-search", "boolean", "toolSearch"],
  ["upstream.claude.server-side-fallback", "boolean", "serverFallback"],
  ["upstream.claude.model-level-cooling", "boolean", "claudeCooling"],
  ["upstream.claude.session-date-pin-days", "integer", "datePin", 0],
  ["oauth.auth-auto-refresh-workers", "integer", "refreshWorkers", 0],
];
const read = fields => Object.fromEntries(specs.map(([path]) => [path, fields?.[path] == null ? "" : String(fields[path])]));
export function AdvancedProxySettings({ fields, etag, disabled, onDirty, onSaved, onReloaded, onBusy }) {
  const [editor, setEditor] = useState(() => ({ draft: read(fields), saved: read(fields), etag }));
  const { draft, saved } = editor;
  const setDraft = update => setEditor(current => ({ ...current, draft: update(current.draft) }));
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [reloadRequired, setReloadRequired] = useState(false);
  const lock = useRef(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  useEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);
  useEffect(() => {
    // An edited draft keeps the revision it was based on until explicit reload.
    setEditor(current => JSON.stringify(current.draft) !== JSON.stringify(current.saved) ? current : { draft: read(fields), saved: read(fields), etag });
  }, [fields, etag]);
  const errors = specs.flatMap(([path, type, label, min]) => {
    const value = draft[path].trim();
    if (!value) return [];
    const invalid = type === "integer" ? !/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > 2147483647 : ["duration", "seconds"].includes(type) ? !validConfigDuration(value, type === "seconds", path === "upstream.codex.stream-bootstrap-timeout") : false;
    return invalid ? [{ path, label, message: copy(["duration", "seconds"].includes(type) ? "proxy.settings.errors.duration" : "proxy.advanced.integer", { min }) }] : [];
  });
  const save = async () => {
    if (lock.current || disabled || !fields || !dirty || reloadRequired || errors.length) return;
    lock.current = true; setBusy("save"); onBusy?.(true); setError(""); setNotice("");
    const patch = Object.fromEntries(specs.filter(([path]) => draft[path] !== saved[path]).map(([path, type]) => [path, !draft[path].trim() ? null : type === "integer" ? Number(draft[path]) : type === "boolean" ? draft[path] === "true" : draft[path].trim()]));
    try {
      const response = await fetch("/api/proxy/config-fields", { method: "PATCH", headers: { ...(await getLocalApiAuthHeaders()), "content-type": "application/json" }, body: JSON.stringify({ fields: patch, etag: editor.etag }) });
      const data = await response.json(); if (!data?.ok) throw new Error(data?.error || `HTTP ${response.status}`);
      const next = read(data.fields);
      setEditor({ draft: next, saved: next, etag: data.etag }); onSaved?.(data); setNotice(copy("proxy.settings.sectionSaved"));
    } catch (reason) {
      setError(configErrorMessage(reason));
      if (/PROXY_CONFIG_(CONFLICT|REVISION_REQUIRED)/.test(reason.message)) setReloadRequired(true);
    }
    finally { lock.current = false; setBusy(""); onBusy?.(false); }
  };
  const reload = async () => {
    if (lock.current || disabled) return;
    lock.current = true; setBusy("reload"); onBusy?.(true); setNotice("");
    try {
      const response = await fetch("/api/proxy/config-fields", { cache: "no-store" });
      const data = await response.json(); if (!data?.ok) throw new Error(data?.error || `HTTP ${response.status}`);
      if (!data.fields || typeof data.etag !== "string" || !/^"[^"\r\n]+"$/.test(data.etag)) throw new Error("PROXY_CONFIG_REVISION_REQUIRED");
      const next = read(data.fields);
      const merged = Object.fromEntries(specs.map(([path]) => [path, draft[path] !== saved[path] ? draft[path] : next[path]]));
      setEditor({ draft: merged, saved: next, etag: data.etag }); onReloaded?.(data);
      setReloadRequired(false); setError(""); setNotice(copy("proxy.advanced.reloaded"));
    } catch (reason) { setError(configErrorMessage(reason)); }
    finally { lock.current = false; setBusy(""); onBusy?.(false); }
  };
  return <Card><details><summary className="min-h-10 cursor-pointer text-sm font-semibold">{copy("proxy.advanced.title")}</summary>
    <p className="mt-2 max-w-[72ch] text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-400">{copy("proxy.advanced.hint")}</p>
    <fieldset disabled={disabled || Boolean(busy) || !fields} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {specs.map(([path, type, label]) => <label key={path} className="min-w-0 space-y-1 text-sm"><span className="block">{copy(`proxy.advanced.${label}`)}</span>
        {type === "boolean" ? <select className="h-10 w-full rounded-lg border border-oai-gray-300 bg-transparent px-3 dark:border-oai-gray-700" value={draft[path]} onChange={event => setDraft(value => ({ ...value, [path]: event.target.value }))}><option value="">{copy("proxy.advanced.default")}</option><option value="true">{copy("proxy.advanced.on")}</option><option value="false">{copy("proxy.advanced.off")}</option></select> : <input className="h-10 w-full rounded-lg border border-oai-gray-300 bg-transparent px-3 dark:border-oai-gray-700" value={draft[path]} placeholder={copy("proxy.advanced.default")} inputMode={type === "integer" ? "numeric" : "text"} aria-invalid={errors.some(row => row.path === path)} onChange={event => setDraft(value => ({ ...value, [path]: event.target.value }))} />}
        {errors.find(row => { return row.path === path; }) ? <span role="alert" className="block text-xs text-red-700 dark:text-red-300">{errors.find(row => row.path === path).message}</span> : null}
      </label>)}
    </fieldset>
    {error ? <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p> : null}{notice ? <p role="status" className="mt-3 text-sm">{notice}</p> : null}
    <div className="mt-4 flex flex-wrap gap-2">
      <Button disabled={disabled || Boolean(busy) || !fields || !dirty || reloadRequired || errors.length > 0} onClick={() => void save()}>{copy(busy === "save" ? "proxy.settings.saving" : "shared.action.save")}</Button>
      <Button variant="secondary" disabled={disabled || Boolean(busy) || !dirty} onClick={() => { setDraft(() => saved); setNotice(""); if (!reloadRequired) setError(""); }}>{copy("proxy.action.revert")}</Button>
      {error || reloadRequired || busy === "reload" ? <Button variant="secondary" className="h-auto min-h-10 max-w-full whitespace-normal py-2" disabled={disabled || Boolean(busy)} onClick={() => void reload()}>{copy(busy === "reload" ? "shared.loading" : "proxy.advanced.reload_keep")}</Button> : null}
    </div>
  </details></Card>;
}
