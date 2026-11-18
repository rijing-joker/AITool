import { getLocalApiAuthHeaders } from "./local-api-auth";

export interface FixedTarget { section: string; groupIndex: number; keyIndex: number; model: string; revision?: string }
export interface FixedTargetGroup {
  section: string; groupIndex: number; name: string; disabled: boolean;
  keys: Array<{ keyIndex: number; reference: string | null; enabled: boolean }>;
  models: Array<{ name: string; alias: string }>;
}
export interface FixedTargetInventory { revision: string; groups: FixedTargetGroup[] }
export interface FixedPreview {
  id: string; expiresAt: number; target: FixedTarget; coreVersion: string;
  source: { label: string; hash: string; reference: string };
  version: number; tasks: Array<{ id: string; tool: string | null; max_calls: number }>;
  max_calls_per_repeat: number; isolated: boolean; maxRepeats: number; maxTimeoutMs: number; costKnown: boolean;
}
export interface FixedCall {
  callId: string; taskId: string; task: string; repeat: number; turn: number; startedAt: string; finishedAt: string;
  requestedModel: string; responseModel: string | null;
  nativeExecutions: Array<{ executionId: string; requestId: string; sourceHash: string | null; provider: string | null; failed: boolean; canceled: boolean; failureStatus: number }>;
  attribution: "verified" | "mismatch" | "unknown"; outputTokens: number | null; ttftMs: number | null; latencyMs: number | null; decodeTps: number | null;
  timingSource: "core" | "client" | "unknown"; usageKnown: boolean; failed: boolean; canceled: boolean; error: string | null; httpStatus: number | null;
  finishReason: string | null; costUsd: number | null; costStatus: "estimated" | "unknown";
}
export interface FixedJob {
  version: number; id: string; phase: "queued" | "running" | "completed" | "canceled" | "failed" | "interrupted";
  createdAt: string; startedAt: string | null; finishedAt: string | null; target: FixedTarget;
  source: { label: string; hash: string; reference: string }; coreVersion: string; protocolVersion: number;
  repeats: number; timeoutMs: number; maxCalls: number; completedCalls: number; calls: FixedCall[];
  results: Array<{ taskId: string; task: string; repeat: number; status: "passed" | "mismatch" | "failed" | "canceled"; toolMatched: boolean | null; answerMatched: boolean; reason: string | null }>;
  error: string | null; activeCall?: { callId: string; taskId: string; startedAt: string };
}
async function request<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers = await getLocalApiAuthHeaders();
  const response = await fetch("/api/proxy/fixed-tasks" + path, { method, cache: "no-store", signal,
    headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result || result.ok !== true) throw new Error(typeof result?.error === "string" ? result.error : "FIXED_TASK_UNAVAILABLE");
  return result as T;
}
export const fixedTaskApi = {
  targets: (signal?: AbortSignal) => request<FixedTargetInventory>("/targets", "GET", undefined, signal),
  prepare: (target: FixedTarget, signal?: AbortSignal) => request<{ preview: FixedPreview }>("/prepare", "POST", { target }, signal),
  start: (previewId: string, repeats: number, timeoutMs: number) => request<{ job: FixedJob }>("", "POST", { previewId, repeats, timeoutMs }),
  list: (signal?: AbortSignal) => request<{ jobs: FixedJob[] }>("", "GET", undefined, signal),
  get: (id: string, signal?: AbortSignal) => request<{ job: FixedJob }>("/" + encodeURIComponent(id), "GET", undefined, signal),
  cancel: (id: string) => request<{ job: FixedJob }>("/" + encodeURIComponent(id) + "/cancel", "POST"),
};
