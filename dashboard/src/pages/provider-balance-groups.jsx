import React from "react";
import { Button } from "../ui/components";
import { copy } from "../lib/copy";

const fieldClass = "min-h-10 w-full rounded-lg border border-oai-gray-200 bg-oai-white px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900";
const fields = [
  ["label", "name"], ["usedPath", "used_path"], ["limit", "limit"], ["resetPath", "reset"], ["models", "models"],
];

export function BalanceGroupEditor({ value, onChange }) {
  const groups = Array.isArray(value?.groups) ? value.groups : [];
  const change = (next) => onChange(next.length ? { path: value?.path || "", groups: next } : undefined);

  return (
    <details className="rounded-xl border border-oai-gray-200 p-3 dark:border-oai-gray-800">
      <summary className="min-h-10 cursor-pointer text-sm font-medium leading-10">{copy("pswitch.quota_groups.title")}</summary>
      <div className="space-y-3">
        <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.quota_groups.hint")}</p>
        {groups.length ? (
          <label className="block space-y-1 text-sm">
            <span>{copy("pswitch.quota_groups.path")}</span>
            <input className={fieldClass} value={value.path ?? ""} maxLength={512}
              onChange={event => onChange({ path: event.currentTarget.value, groups })} />
          </label>
        ) : null}
        {groups.map((group, index) => (
          <div key={index} className="space-y-2 border-t border-oai-gray-200 pt-3 dark:border-oai-gray-800">
            <div className="grid gap-2 sm:grid-cols-2">
              {fields.map(([key, label]) => (
                <label key={key} className="min-w-0 space-y-1 text-sm">
                  <span>{copy(`pswitch.quota_groups.${label}`)}</span>
                  <input className={fieldClass} value={Array.isArray(group[key]) ? group[key].join(", ") : group[key] ?? ""}
                    onChange={event => {
                      const field = event.currentTarget.value;
                      change(groups.map((row, i) => i === index ? { ...row, [key]: field } : row));
                    }} />
                </label>
              ))}
            </div>
            <Button type="button" size="sm" variant="ghost" onClick={() => change(groups.filter((_, i) => i !== index))}>
              {copy("pswitch.quota_groups.remove")}
            </Button>
          </div>
        ))}
        <Button type="button" size="sm" variant="secondary" disabled={groups.length >= 12} onClick={() => change([...groups, {}])}>
          {copy("pswitch.quota_groups.add")}
        </Button>
      </div>
    </details>
  );
}
