import { copy } from "../lib/copy";

export function ConnectionPoolEditor({ value, inherited, disabled, onChange }) {
  const set = (field, next) => {
    const pool = { ...value };
    if (next === undefined) delete pool[field];
    else pool[field] = next;
    onChange(pool);
  };
  const inputClass = "min-h-10 w-full rounded-lg border border-oai-gray-300 bg-oai-white px-3 text-sm dark:border-oai-gray-700 dark:bg-oai-gray-900";
  return <fieldset disabled={disabled} className="mt-3 space-y-2">
    <legend className="text-sm font-medium">{copy("proxy.pool.title")}</legend>
    <p className="text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy("proxy.pool.hint")}</p>
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <input type="checkbox" checked={value != null} onChange={event => onChange(event.target.checked ? {} : undefined)} />
      {copy(inherited ? "proxy.pool.override" : "proxy.pool.configure")}
    </label>
    {value != null ? <div className="grid gap-3 sm:grid-cols-3">
      <label className="text-sm">{copy("proxy.pool.enabled")}
        <select className={inputClass} value={value.enabled == null ? "" : String(value.enabled)} onChange={event => set("enabled", event.target.value === "" ? undefined : event.target.value === "true")}>
          <option value="">{copy(inherited ? "proxy.upstream.option.inherit" : "proxy.pool.defaultEnabled")}</option>
          <option value="true">{copy("proxy.upstream.common.enabled")}</option><option value="false">{copy("proxy.upstream.common.disabled")}</option>
        </select>
      </label>
      <label className="text-sm">{copy("proxy.pool.timeout")}
        <input className={inputClass} placeholder={inherited?.["idle-conn-timeout"] || "300s"} value={value["idle-conn-timeout"] ?? ""} onChange={event => set("idle-conn-timeout", event.target.value || undefined)} />
      </label>
      <label className="text-sm">{copy("proxy.pool.maxIdle")}
        <input className={inputClass} type="number" step="1" placeholder={String(inherited?.["max-idle-conns-per-host"] ?? 2)} value={value["max-idle-conns-per-host"] ?? ""} onChange={event => set("max-idle-conns-per-host", event.target.value === "" ? undefined : Number(event.target.value))} />
      </label>
    </div> : null}
  </fieldset>;
}
