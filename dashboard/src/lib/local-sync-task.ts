type SyncPayload = { ok?: boolean; running?: boolean; taskId?: string; code?: number | string; error?: string };

// Follow a scan that outlives the HTTP wait instead of starting it again.
export async function waitForLocalSyncTask<T extends SyncPayload>(initial: T, options: {
  headers: Record<string, string>; signal?: AbortSignal; isCurrent?: () => boolean;
}): Promise<T> {
  if (!initial.running || !initial.taskId) return initial;
  let payload: SyncPayload = initial;
  while (payload.running) {
    await new Promise<void>((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(options.signal?.reason ?? new DOMException("Aborted", "AbortError")); };
      const timer = setTimeout(() => { options.signal?.removeEventListener("abort", abort); resolve(); }, 2000);
      if (options.signal?.aborted) abort(); else options.signal?.addEventListener("abort", abort, { once: true });
    });
    if (options.isCurrent && !options.isCurrent()) throw new Error("Account session changed");
    const response = await fetch(`/functions/tokentracker-local-sync-status?task=${encodeURIComponent(initial.taskId)}`, {
      headers: { Accept: "application/json", ...options.headers }, cache: "no-store", signal: options.signal,
    });
    payload = await response.json();
    if (!response.ok || payload.ok === false) {
      throw Object.assign(new Error(payload.error || "Local sync did not complete"), { code: payload.code ?? null, status: response.status });
    }
  }
  return { ...initial, ...payload, running: false } as T;
}
