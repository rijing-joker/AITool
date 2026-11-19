import { getLocalApiAuthHeaders } from "./local-api-auth";

export interface CommandRow { id?: string; name: string; description: string; prompt: string; apps: string[]; native?: { app: string; raw: string; semanticHash: string } }
export interface CommandAdapter { app: string; supported: boolean; reason?: string; root?: string; extension?: string; nested?: boolean; positional?: boolean }
export interface CommandInventory { revision: string; scope: string; pending: string | null; adapters: CommandAdapter[]; commands: Array<Omit<CommandRow, "prompt" | "native"> & { id: string; size: number; imported: boolean; distributed: boolean }> }
export interface CommandError { app?: string; path?: string; error: string }
export interface NativeCommand { id: string; app: string; nativeName: string; suggestedName: string; description: string; size: number; expiresAt: number }
export interface CommandChange { app: string; path: string; action: string; next: string | null; beforeHash: string | null; nextHash: string | null }
export interface CommandPreview { id: string; revision: string; expiresAt: number; errors: CommandError[]; changes: CommandChange[] }
export interface CommandRecovery { id: string; owner: string; createdAt: string; status: string }
export interface RecoveryPreview { id: string; revision: string; status: string; errors: CommandError[]; files: Array<{ app: string; path: string; status: string }> }
export class CommandApiError extends Error { constructor(public code: string, public status: number) { super(code); } }
async function request<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers = await getLocalApiAuthHeaders();
  const response = await fetch("/api/provider-switch/commands" + path, { method, signal, cache: "no-store", headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.ok !== true) throw new CommandApiError(typeof result?.error === "string" ? result.error : "COMMAND_UNAVAILABLE", response.status);
  return result as T;
}
export const commandApi = {
  list: (signal?: AbortSignal) => request<CommandInventory>("", "GET", undefined, signal),
  get: (id: string, signal?: AbortSignal) => request<{ row: CommandRow; revision: string; scope: string }>("/" + encodeURIComponent(id), "GET", undefined, signal),
  save: (row: CommandRow, revision: string, scope: string, signal?: AbortSignal) => request<{ row: CommandRow; revision: string; scope: string }>("", "POST", { row, revision, scope }, signal),
  remove: (id: string, revision: string, scope: string, signal?: AbortSignal) => request<CommandInventory>("/" + encodeURIComponent(id), "DELETE", { revision, scope }, signal),
  discover: (apps: string[], signal?: AbortSignal) => request<{ scope: string; entries: NativeCommand[]; errors: CommandError[] }>("/discover", "POST", { apps }, signal),
  nativePreview: (id: string, signal?: AbortSignal) => request<{ row: CommandRow; source: { app: string; hash: string }; expiresAt: number }>("/native-preview", "POST", { id }, signal),
  importNative: (id: string, name: string, revision: string, scope: string, signal?: AbortSignal) => request<{ row: CommandRow; revision: string; scope: string }>("/import", "POST", { id, name, revision, scope }, signal),
  preview: (input: { id: string; apps: string[]; revision: string; scope: string }, signal?: AbortSignal) => request<CommandPreview>("/distribution/preview", "POST", input, signal),
  apply: (id: string, revision: string, signal?: AbortSignal) => request<CommandInventory & { status: string; recoveryId: string }>("/distribution/apply", "POST", { id, revision }, signal),
  history: (signal?: AbortSignal) => request<{ recovery: CommandRecovery[] }>("/recovery", "GET", undefined, signal),
  recoveryPreview: (id: string, signal?: AbortSignal) => request<RecoveryPreview>("/recovery/preview", "POST", { id }, signal),
  recover: (id: string, revision: string, signal?: AbortSignal) => request<CommandInventory & { status: string }>("/recovery/apply", "POST", { id, revision }, signal),
};
