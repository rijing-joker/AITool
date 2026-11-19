import React, { useEffect, useRef, useState } from "react";
import { Button } from "../ui/components";
import { cloudPlanApi } from "../lib/cloud-plan-api";
import { copy, getCopyLocale } from "../lib/copy";

export function QianwenPlanLogin({ account, onSaved, onBusy, disabled = false, canStart = () => true }) {
  const [flow, setFlow] = useState(null), [phase, setPhase] = useState(false), [error, setError] = useState("");
  const mounted = useRef(false), pending = useRef(false), current = useRef(null), abort = useRef(null), timer = useRef(null), callbacks = useRef({ onSaved, onBusy });
  callbacks.current = { onSaved, onBusy };
  const active = flow?.status === "pending" || flow?.status === "saving";
  useEffect(() => { callbacks.current.onBusy(phase || active); }, [phase, active]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false; clearTimeout(timer.current); abort.current?.abort(); callbacks.current.onBusy(false);
      const value = current.current;
      if (value && !["complete", "failed", "canceled"].includes(value.status)) void cloudPlanApi.loginCancel(value.id, account.inventory.scope, AbortSignal.timeout(5000)).catch(() => {});
    };
  }, []);
  const accept = value => {
    current.current = value; setFlow(value);
    if (value.status === "complete" && value.inventory) callbacks.current.onSaved(value.inventory);
    else if (value.status === "failed") setError(copy(/CHANGED/.test(value.error || "") ? "cloud_plans.error.changed" : /DENIED/.test(value.error || "") ? "cloud_plans.login_denied" : /EXPIRED/.test(value.error || "") ? "cloud_plans.login_expired" : "cloud_plans.login_failed"));
  };
  const check = async () => {
    const value = current.current;
    if (!mounted.current || !value || ["complete", "failed", "canceled"].includes(value.status)) return;
    const controller = new AbortController(); abort.current = controller;
    try {
      const result = await cloudPlanApi.loginStatus(value.id, account.inventory.scope, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]));
      if (!mounted.current) return;
      setError(""); accept(result.flow);
      if (["pending", "saving"].includes(result.flow.status)) timer.current = setTimeout(() => void check(), 1000);
    } catch {
      if (mounted.current) { setError(copy("cloud_plans.login_unknown")); accept({ ...value, status: "unknown" }); }
    }
  };
  const start = async () => {
    if (pending.current || disabled || !canStart()) return;
    pending.current = true; setPhase(true); setError("");
    callbacks.current.onBusy(true);
    const controller = new AbortController(); abort.current = controller;
    try {
      const result = await cloudPlanApi.loginStart({ id: account.id, label: account.label }, account.inventory, AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]));
      if (!mounted.current) { void cloudPlanApi.loginCancel(result.flow.id, account.inventory.scope, AbortSignal.timeout(5000)).catch(() => {}); return; }
      accept(result.flow); timer.current = setTimeout(() => void check(), 1000);
    } catch (failure) { if (mounted.current) setError(copy(/CHANGED/.test(failure.code || "") ? "cloud_plans.error.changed" : "cloud_plans.login_failed")); }
    finally { pending.current = false; if (mounted.current) setPhase(false); }
  };
  const cancel = async () => {
    if (pending.current) return;
    pending.current = true; clearTimeout(timer.current); abort.current?.abort(); setPhase(true);
    try {
      const result = await cloudPlanApi.loginCancel(current.current.id, account.inventory.scope, AbortSignal.timeout(15000));
      if (mounted.current) { setError(""); accept(result.flow); }
    } catch { if (mounted.current) { setError(copy("cloud_plans.login_unknown")); accept({ ...current.current, status: "unknown" }); } }
    finally { pending.current = false; if (mounted.current) setPhase(false); }
  };
  const waiting = flow && !["complete", "failed", "canceled"].includes(flow.status);
  return <div className="space-y-3">
    <p className="max-w-[72ch] text-sm leading-6 text-oai-gray-600 dark:text-oai-gray-300">{copy("cloud_plans.qianwen_login_hint")}</p>
    {error ? <p role="alert" className="break-words text-sm leading-6 text-amber-800 dark:text-amber-300">{error}</p> : null}
    {waiting ? <>
      <p role="status" className="text-sm leading-6">{copy(flow.status === "saving" ? "cloud_plans.login_saving" : "cloud_plans.login_waiting")}</p>
      <p className="break-words text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-300">{copy("cloud_plans.login_deadline", { date: new Date(flow.expiresAt).toLocaleString(getCopyLocale()) })}</p>
      <div className="flex flex-wrap gap-2">
        <a href={flow.url} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center rounded-lg px-3 text-sm font-medium text-oai-brand-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-oai-brand-500 dark:text-oai-brand-300">{copy("cloud_plans.login_open")}</a>
        <Button type="button" variant="secondary" disabled={phase || flow.status === "saving"} onClick={() => void cancel()}>{copy("cloud_plans.login_cancel")}</Button>
        {flow.status === "unknown" ? <Button type="button" variant="secondary" disabled={phase} onClick={() => void check()}>{copy("cloud_plans.login_check")}</Button> : null}
      </div>
    </> : <Button type="button" disabled={disabled || phase || !account.label.trim()} onClick={() => void start()}>{copy(phase ? "cloud_plans.login_starting" : "cloud_plans.login_start")}</Button>}
    {flow?.status === "canceled" ? <p role="status" className="text-sm leading-6">{copy("cloud_plans.login_canceled")}</p> : null}
  </div>;
}
