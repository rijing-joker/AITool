import { afterEach, expect, it, vi } from "vitest";
import { waitForLocalSyncTask } from "./local-sync-task";
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
it("polls the accepted task with local authentication without another sync POST", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, running: true }) }).mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, running: false, phase: "complete", code: 0 }) });
  vi.stubGlobal("fetch", fetcher);
  const pending = waitForLocalSyncTask({ ok: true, running: true, taskId: "fixture" }, { headers: { "x-tokentracker-local-auth": "fixture-token" } });
  await vi.advanceTimersByTimeAsync(4000);
  expect(await pending).toMatchObject({ running: false, code: 0 });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher).toHaveBeenCalledWith("/functions/tokentracker-local-sync-status?task=fixture", expect.objectContaining({ headers: { Accept: "application/json", "x-tokentracker-local-auth": "fixture-token" } }));
});
it("retains a task failure and cancels polling on a changed session", async () => {
  vi.useFakeTimers(); const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: false, running: false, error: "Local sync did not complete" }) }); vi.stubGlobal("fetch", fetcher);
  let pending = waitForLocalSyncTask({ running: true, taskId: "fixture" }, { headers: {} });
  let rejected = expect(pending).rejects.toThrow("Local sync did not complete"); await vi.advanceTimersByTimeAsync(2000); await rejected;
  pending = waitForLocalSyncTask({ running: true, taskId: "fixture" }, { headers: {}, isCurrent: () => false });
  rejected = expect(pending).rejects.toThrow("Account session changed"); await vi.advanceTimersByTimeAsync(2000); await rejected;
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("preserves a rejected device-token code after the sync response is accepted", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
    ok: true, status: 200,
    json: async () => ({ ok: false, running: false, code: "CLOUD_DEVICE_TOKEN_REJECTED", error: "Local sync did not complete" }),
  }));
  const pending = waitForLocalSyncTask({ ok: true, running: true, taskId: "fixture" }, { headers: {} });
  const rejected = expect(pending).rejects.toMatchObject({ code: "CLOUD_DEVICE_TOKEN_REJECTED", message: "Local sync did not complete" });
  await vi.advanceTimersByTimeAsync(2000);
  await rejected;
});
