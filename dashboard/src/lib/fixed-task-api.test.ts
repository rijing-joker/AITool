import { afterEach, expect, it, vi } from "vitest";
import { fixedTaskApi } from "./fixed-task-api";
import { getLocalApiAuthHeaders } from "./local-api-auth";
vi.mock("./local-api-auth", () => ({ getLocalApiAuthHeaders: vi.fn(async () => ({ "x-aitool-local-token": "private-local-auth" })) }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });
it("authenticates reads and mutations, bounds IDs by URL encoding, and propagates abort signals", async () => {
  const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ ok: true, jobs: [] }))); vi.stubGlobal("fetch", fetcher);
  const abort = new AbortController(); await fixedTaskApi.list(abort.signal); await fixedTaskApi.get("id/escape", abort.signal); await fixedTaskApi.start("preview", 2, 30000);
  expect(getLocalApiAuthHeaders).toHaveBeenCalledTimes(3);
  expect(fetcher.mock.calls[0]).toEqual(["/api/proxy/fixed-tasks", expect.objectContaining({ cache: "no-store", signal: abort.signal, headers: { "x-aitool-local-token": "private-local-auth" } })]);
  expect(fetcher.mock.calls[1][0]).toBe("/api/proxy/fixed-tasks/id%2Fescape");
  expect(fetcher.mock.calls[2][1]).toMatchObject({ method: "POST", body: JSON.stringify({ previewId: "preview", repeats: 2, timeoutMs: 30000 }) });
});
it("preserves typed revision conflicts and rejects malformed successful responses", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: "FIXED_TASK_TARGET_CHANGED" }), { status: 409 })).mockResolvedValueOnce(new Response("malformed")));
  await expect(fixedTaskApi.prepare({ section: "codex", groupIndex: 0, keyIndex: 0, model: "model" })).rejects.toThrow("FIXED_TASK_TARGET_CHANGED");
  await expect(fixedTaskApi.list()).rejects.toThrow("FIXED_TASK_UNAVAILABLE");
});
