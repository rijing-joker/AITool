import React, { useRef, useState } from "react";
import { copy } from "../lib/copy";
import { providerGroupKeys, maskSecret } from "../lib/easy-providers";
import { getLocalApiAuthHeaders } from "../lib/local-api-auth";
import { Button } from "../ui/components";
const supported = base => { try { const url = new URL(base); return url.protocol === "https:" && ["open.bigmodel.cn", "dev.bigmodel.cn", "api.z.ai"].includes(url.hostname); } catch { return false; } };
export function UpstreamZaiQuota({ row }) {
  const [quota, setQuota] = useState(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [selected, setSelected] = useState(0); const lock = useRef(false);
  const group = row.record, keys = providerGroupKeys(group);
  const available = keys.map((key, index) => ({ key, index })).filter(({ key }) => supported(key["base-url"] ?? group["base-url"]));
  if (!available.length) return null;
  const load = async () => {
    if (lock.current) return; lock.current = true; setBusy(true); setError("");
    try { const key = available[selected]?.key || available[0].key;
      const raw = JSON.stringify([row.section, group.name || "", group.prefix || "", key["base-url"] ?? group["base-url"] ?? "", key["api-key"] || ""]);
      const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw)))].map(value => value.toString(16).padStart(2, "0")).join("");
      const response = await fetch("/api/proxy/upstream-quota", { method: "POST", headers: { ...await getLocalApiAuthHeaders(), "content-type": "application/json" }, body: JSON.stringify({ section: row.section, identity: digest }) }); const result = await response.json();
      if (!result.ok || !result.quota?.ok) throw new Error(result.error || result.quota?.error); setQuota(result.quota);
    } catch (reason) { setError(reason.message); } finally { lock.current = false; setBusy(false); }
  };
  return <details className="mt-2"><summary className="min-h-10 cursor-pointer text-xs font-medium">{copy("proxy.zai.title")}</summary><div className="mt-2 flex flex-wrap items-center gap-2"><select aria-label={copy("proxy.zai.key")} disabled={busy} value={selected} onChange={event => { setSelected(Number(event.target.value)); setQuota(null); setError(""); }} className="h-10 max-w-full rounded-md border border-oai-gray-300 bg-transparent px-2 text-xs dark:border-oai-gray-700">{available.map(({ key, index }, position) => <option key={index} value={position}>{copy("proxy.upstream.groups.keyNumber", { number: index + 1 })} · {maskSecret(key["api-key"] || "")}</option>)}</select><Button size="sm" variant="secondary" disabled={busy} onClick={() => void load()}>{copy(busy ? "proxy.zai.loading" : "proxy.zai.query")}</Button></div>
    {error ? <p role="alert" className="mt-2 break-words text-xs text-red-700 dark:text-red-300">{error}</p> : null}
    {quota?.tiers?.length ? <ul className="mt-2 space-y-1 text-xs tabular-nums">{quota.tiers.map(tier => <li key={tier.id}>{copy(["five_hour", "weekly", "mcp"].includes(tier.id) ? `proxy.zai.${tier.id}` : "proxy.zai.unknown")} · {copy("proxy.zai.remaining", { percent: (100 - tier.used_percent).toFixed(1) })}{tier.reset_at ? <span className="ml-2 text-oai-gray-500 dark:text-oai-gray-400">{copy("proxy.zai.reset", { time: new Date(tier.reset_at).toLocaleString() })}</span> : null}</li>)}</ul> : null}
    {quota?.balances?.map((balance, index) => <p key={index} className="mt-2 text-xs">{balance.remaining} {balance.unit}</p>)}
    <p className="mt-2 text-xs text-oai-gray-500 dark:text-oai-gray-400">{copy("proxy.zai.hint")}</p>
  </details>;
}
