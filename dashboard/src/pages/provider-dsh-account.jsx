import React, { useCallback, useEffect, useRef, useState } from "react";
import { copy } from "../lib/copy";
import { getLocalApiAuthHeaders } from "../lib/local-api-auth";
import { Button, Card, ConfirmModal } from "../ui/components";
import { useVisiblePolling } from "../hooks/use-visible-polling";
import { usePrivacyText } from "../lib/proxy-privacy";
async function api(route = "", method = "GET", body) {
  const response = await fetch(`/api/provider-switch/dsh/accounts${route}`, { method, headers: { ...await getLocalApiAuthHeaders(), "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const result = await response.json(); if (!result.ok) throw new Error(result.error || copy("pswitch.dsh.account.error")); return result;
}
export function ProviderDshAccount() {
  const [data, setData] = useState(null), [flow, setFlow] = useState(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [logout, setLogout] = useState(false);
  const inFlight = useRef(false);
  const display = usePrivacyText([data?.profile?.name, data?.profile?.contact, data?.profile?.id].filter(Boolean));
  const load = useCallback(async () => { try { setData(await api()); } catch (reason) { setError(reason.message); } }, []);
  useEffect(() => { void load(); }, [load]);
  const run = async action => { if (inFlight.current) return; inFlight.current = true; setBusy(true); setError(""); try { await action(); } catch (reason) { setError(reason.message); } finally { inFlight.current = false; setBusy(false); } };
  const poll = useCallback(async () => { if (!flow) return; try { const result = await api(`/login?flowId=${encodeURIComponent(flow.flowId)}`); if (result.state !== "waiting") { setFlow(null); await load(); if (result.error || result.state === "failed") setError(`${copy("pswitch.dsh.account.login_failed")} ${result.error || ""}`.trim()); } } catch (reason) { setError(reason.message); setFlow(null); } }, [flow, load]);
  useVisiblePolling(poll, 1500);
  return <Card className="mb-4 space-y-3 p-4">
    <div><h2 className="text-sm font-semibold">{copy("pswitch.dsh.account.title")}</h2><p className="mt-1 max-w-[72ch] text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.dsh.account.hint")}</p></div>
    <p className="text-sm" role="status">{!data ? copy(error ? "pswitch.dsh.account.error" : "shared.loading") : copy(data?.signedIn ? "pswitch.dsh.account.signedIn" : "pswitch.dsh.account.signedOut")}{data?.profile ? ` · ${display(data.profile.name || data.profile.contact || data.profile.id)}` : ""}</p>
    {data?.expired ? <p className="text-sm text-red-700 dark:text-red-300">{copy("pswitch.dsh.account.expired")}</p> : null}
    {error || data?.error ? <p role="alert" className="break-words text-sm text-red-700 dark:text-red-300">{error || data.error}</p> : null}
    {data?.wallets?.length || data?.bonusWallets?.length ? <dl className="flex flex-wrap gap-6">{[["wallets", "pswitch.dsh.account.wallet"], ["bonusWallets", "pswitch.dsh.account.bonus"]].map(([key, label]) => <div key={key}><dt className="text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy(label)}</dt><dd className="mt-1 text-sm tabular-nums">{data[key].map(row => `${row.balance} ${row.currency}`).join(" · ") || "—"}</dd></div>)}</dl> : null}
    {!data && error ? <Button variant="secondary" disabled={busy} onClick={() => void run(load)}>{copy("shared.action.retry")}</Button> : null}
    {flow ? <div className="flex flex-wrap items-center gap-3"><span className="text-sm" role="status">{copy("pswitch.dsh.account.wait")}</span><a href={flow.authUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center text-sm text-oai-brand-700 underline underline-offset-4 dark:text-oai-brand-300">{copy("pswitch.dsh.account.open")}</a><Button variant="secondary" disabled={busy} onClick={() => void run(async () => { await api("/login", "DELETE", { flowId: flow.flowId }); setFlow(null); })}>{copy("shared.cancel")}</Button></div> : <div className="flex flex-wrap gap-2"><Button disabled={busy || !data} onClick={() => void run(async () => setFlow(await api("/login", "POST")))}>{copy("pswitch.dsh.account.login")}</Button>{data?.signedIn ? <><Button variant="secondary" disabled={busy} onClick={() => void run(async () => setData(await api("/quota")))}>{copy("pswitch.dsh.account.balance")}</Button><Button variant="secondary" disabled={busy} onClick={() => setLogout(true)}>{copy("pswitch.dsh.account.logout")}</Button></> : null}</div>}
    <ConfirmModal open={logout} title={copy("pswitch.dsh.account.logout")} description={copy("pswitch.dsh.account.logout_hint")} confirmLabel={copy("pswitch.dsh.account.logout")} cancelLabel={copy("shared.cancel")} onCancel={() => setLogout(false)} onConfirm={() => void run(async () => { setData(await api("", "DELETE")); setLogout(false); })} busy={busy} />
  </Card>;
}
