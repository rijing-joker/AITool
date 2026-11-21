import { getLocalApiAuthHeaders } from "./local-api-auth";

export interface CloudQuotaTier { id: string; usedPercent: number; remaining?: number; total?: number; unit?: string; resetsAt: string | null; periodStart?: string | null; windowSeconds?: number | null; count?: number; periodUnit?: string; nativeWindow?: string }
export interface CloudQuotaPool { id: string; nativeId?: string; name?: string; plan?: string; kind?: string; status: string; unit: string | null; remaining: number | null; total: number | null; usedPercent: number | null; expiresAt: string | null; usable?: boolean | null; autoRenew?: boolean | null }
export interface CloudQuota { status: string; tiers: CloudQuotaTier[]; purchased?: { remaining: number; unit: string }; resources?: CloudQuotaPool[]; packs?: CloudQuotaPool[] }
export interface CloudPlanAccount { id: string; kind: string; label: string; revision: string; configured: boolean; lastResult?: CloudQuota; queriedAt?: number; lastError?: string; stale?: boolean; expiresAt?: string | null; email?: string; userId?: string; expired?: boolean; endedAt?: string | null }
export interface CloudPlanInventory { revision: string; scope: string; accounts: CloudPlanAccount[] }
export interface CloudPlanResult { ok: boolean; quota?: CloudQuota; error?: string; lastGood?: CloudQuota; queriedAt?: number; stale?: boolean; cached?: boolean; inventory?: CloudPlanInventory }
export interface CloudPlanLogin { id: string; status: string; url: string; expiresAt: number; error?: string; inventory?: CloudPlanInventory }
export class CloudPlanError extends Error { constructor(public code: string) { super(code); } }
async function request<T>(route: string, method: string, value?: unknown, signal?: AbortSignal): Promise<T> {
  const headers = await getLocalApiAuthHeaders();
  const response = await fetch("/api/cloud-plans" + route, { method, headers: { ...headers, ...(value === undefined ? {} : { "content-type": "application/json" }) }, cache: "no-store", signal, body: value === undefined ? undefined : JSON.stringify(value) });
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.ok !== true) throw new CloudPlanError(result?.error || "CLOUD_PLAN_UNAVAILABLE");
  return result as T;
}
export const cloudPlanApi = {
  list: (signal?: AbortSignal) => request<CloudPlanInventory>("", "GET", undefined, signal),
  connect: (account: { id?: string; kind: string; label: string; credential: string }, inventory: CloudPlanInventory, signal?: AbortSignal) => request<CloudPlanInventory>("", "POST", { account, revision: inventory.revision, scope: inventory.scope }, signal),
  remove: (id: string, inventory: CloudPlanInventory, signal?: AbortSignal) => request<CloudPlanInventory>("", "DELETE", { id, revision: inventory.revision, scope: inventory.scope }, signal),
  query: (id: string, inventory: CloudPlanInventory, signal?: AbortSignal) => request<{ result: CloudPlanResult }>("/query", "POST", { id, revision: inventory.revision, scope: inventory.scope, nocache: true }, signal),
  loginStart: (account: { id?: string; label: string }, inventory: CloudPlanInventory, signal?: AbortSignal) => request<{ flow: CloudPlanLogin }>("/login/start", "POST", { account, revision: inventory.revision, scope: inventory.scope }, signal),
  loginStatus: (id: string, scope: string, signal?: AbortSignal) => request<{ flow: CloudPlanLogin }>("/login/status?" + new URLSearchParams({ id, scope }), "GET", undefined, signal),
  loginCancel: (id: string, scope: string, signal?: AbortSignal) => request<{ flow: CloudPlanLogin }>("/login/cancel", "POST", { id, scope }, signal),
  provider: async (app: string, id: string, revision: string, signal?: AbortSignal): Promise<{ quota: CloudQuota & { ok: boolean; errorCode?: string } }> => {
    const headers = await getLocalApiAuthHeaders();
    const response = await fetch("/api/provider-switch/ollama-quota", { method: "POST", signal, cache: "no-store", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ app, id, revision }) });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.ok !== true) throw new CloudPlanError(result?.error || "CLOUD_PLAN_UNAVAILABLE");
    return result;
  },
};
