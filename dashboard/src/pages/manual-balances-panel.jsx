import React, { useRef, useState } from "react";
import { copy } from "../lib/copy";
import { getLocalApiAuthHeaders } from "../lib/local-api-auth";
import { usePrivacyText } from "../lib/proxy-privacy";
import { Button, Card, Input, Select } from "../ui/components";
export function ManualBalancesPanel() {
  const [data, setData] = useState(null), [selected, setSelected] = useState(""), [name, setName] = useState(""), [amount, setAmount] = useState(""), [currency, setCurrency] = useState("USD"), [exchange, setExchange] = useState(""), [expires, setExpires] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const lock = useRef(false), display = usePrivacyText();
  const request = async body => {
    const response = await fetch("/api/proxy/manual-balances", { method: body ? "POST" : "GET", headers: { ...await getLocalApiAuthHeaders(), "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const result = await response.json(); if (!response.ok || !result.ok) throw new Error(result.error || copy("proxy.settings.conflict")); return result;
  };
  const load = async () => { try { setData(await request()); setError(""); } catch (error) { setError(error.message); } };
  const save = async body => {
    if (lock.current) return; lock.current = true; setBusy(true); setError("");
    try { setData(await request({ ...body, revision: data.revision })); if (body.action === "save") { setAmount(""); setName(""); setExpires(""); } }
    catch (error) { setError(error.message); } finally { lock.current = false; setBusy(false); }
  };
  return <Card><details onToggle={event => { if (event.currentTarget.open && !data) void load(); }}><summary className="min-h-10 cursor-pointer text-sm font-semibold">{copy("proxy.manual_balance.title")}</summary><p className="mt-1 max-w-[72ch] text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-400">{copy("proxy.manual_balance.hint")}</p>
    {data ? <div className="mt-3 space-y-3"><ul className="space-y-2">{data.entries.map(entry => <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-oai-gray-100 pb-2 text-sm dark:border-oai-gray-800"><div><strong>{display(entry.name)}</strong><p className="text-xs text-oai-gray-600 dark:text-oai-gray-400">{entry.incomplete ? copy(entry.historyIncomplete === false ? "proxy.manual_balance.price_incomplete" : "proxy.manual_balance.incomplete") : copy("proxy.manual_balance.remaining", { amount: entry.remaining.toFixed(2), currency: entry.currency })}</p>{entry.unpriced ? <p className="text-xs text-amber-700 dark:text-amber-300">{copy("proxy.manual_balance.unpriced", { count: entry.unpriced })}</p> : null}</div><Button variant="secondary" size="sm" disabled={busy} onClick={() => void save({ action: "delete", id: entry.id })}>{copy("shared.action.delete")}</Button></li>)}</ul>
      <label className="block text-sm"><span className="mb-1 block">{copy("proxy.manual_balance.source")}</span><Select value={selected} onValueChange={setSelected} ariaLabel={copy("proxy.manual_balance.source")} options={data.choices.map(choice => ({ value: `${choice.provider}:${choice.sourceHash}`, label: display(choice.label) }))} disabled={busy} /></label>
      <div className="grid gap-3 sm:grid-cols-2"><Input label={copy("proxy.manual_balance.name")} value={name} disabled={busy} onChange={event => setName(event.target.value)} /><Input type="number" min="0" label={copy("proxy.manual_balance.amount")} value={amount} disabled={busy} onChange={event => setAmount(event.target.value)} /></div>
      <div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm"><span className="mb-1 block">{copy("proxy.manual_balance.currency")}</span><Select ariaLabel={copy("proxy.manual_balance.currency")} value={currency} onValueChange={setCurrency} options={[{ value: "USD", label: "USD" }, { value: "CNY", label: "CNY" }]} disabled={busy} /></label><Input type="datetime-local" label={copy("proxy.manual_balance.expiration")} value={expires} disabled={busy} onChange={event => setExpires(event.target.value)} /></div>
      {currency === "CNY" ? <Input type="number" min="0" step="0.0001" label={copy("proxy.manual_balance.exchange")} value={exchange} disabled={busy} onChange={event => setExchange(event.target.value)} /> : null}
      <div className="flex flex-wrap gap-2"><Button disabled={busy || !selected || !name.trim() || !(Number(amount) > 0) || currency === "CNY" && !(Number(exchange) > 0)} onClick={() => { const choice = data.choices.find(choice => `${choice.provider}:${choice.sourceHash}` === selected); if (choice) void save({ action: "save", ...choice, name, currency, usdPerUnit: currency === "USD" ? 1 : Number(exchange), credits: [{ amount: Number(amount), expiresAt: expires ? new Date(expires).toISOString() : null }] }); }}>{copy("shared.action.save")}</Button><Button variant="secondary" disabled={busy} onClick={() => void load()}>{copy("proxy.action.revert")}</Button></div>
    </div> : null}{error ? <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p> : null}
  </details></Card>;
}
