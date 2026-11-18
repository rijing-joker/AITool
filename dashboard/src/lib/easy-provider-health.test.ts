import { afterEach, expect, it, vi } from "vitest";
import { buildProviderHealthProbe, checkProviderModelHealth, checkProviderModelsHealth } from "./easy-providers";
vi.mock("./local-api-auth", () => ({ getLocalApiAuthHeaders: vi.fn(async () => ({})) }));
afterEach(() => vi.unstubAllGlobals());
const options = { provider: "gemini" as const, baseUrl: "https://fixture.test", apiKeys: ["fixture"] };
it("uses native 256-token generation fields without deprecated Chat fields", () => {
  expect(JSON.parse(buildProviderHealthProbe("gemini", options.baseUrl, "model", "key").data).generationConfig.maxOutputTokens).toBe(256);
  expect(JSON.parse(buildProviderHealthProbe("claude", options.baseUrl, "model", "key").data).max_tokens).toBe(256);
  expect(JSON.parse(buildProviderHealthProbe("codex", options.baseUrl, "model", "key").data)).not.toHaveProperty("max_tokens");
});
it("separates budget exhaustion from healthy and never manufactures TTFT", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, result: { responseLatencyMs: 20, budgetExhausted: true } }))));
  expect(await checkProviderModelHealth(options, "fixture-model")).toEqual({ model: "fixture-model", status: "budget-exhausted", success: false, budgetExhausted: true, responseLatencyMs: 20 });
});
it("does not manufacture TTFT from an older response-only result", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, result: { responseLatencyMs: 20 } }))));
  const result = await checkProviderModelHealth(options, "fixture-model");
  expect(result.firstTokenLatencyMs).toBeUndefined();
});
it("passes cancellation into an actual request and stops batch scheduling", async () => {
  const controller = new AbortController();
  const fetcher = vi.fn((_url: unknown, init: RequestInit) => new Promise((_resolve, reject) => {
    expect(init.signal).toBe(controller.signal);
    init.signal?.addEventListener("abort", () => reject(new Error("canceled")), { once: true });
    controller.abort();
  }));
  vi.stubGlobal("fetch", fetcher);
  const results = await checkProviderModelsHealth(options, [{ name: "one" }, { name: "two" }], undefined, 1, controller.signal);
  expect(results).toEqual([]);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("an aborted operation sends no credentials", async () => {
  const controller = new AbortController(); controller.abort();
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  expect((await checkProviderModelHealth({ ...options, signal: controller.signal }, "one")).success).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
});
it("preserves bounded localizable failure codes and rejects missing observations", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, code: "no-text-output", error: "No output" })))
    .mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, code: "upstream-error", error: "Stream error" })))
    .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true })));
  vi.stubGlobal("fetch", fetcher);
  expect((await checkProviderModelHealth(options, "one")).errorCode).toBe("no-text-output");
  expect((await checkProviderModelHealth(options, "one")).errorCode).toBe("upstream-error");
  expect((await checkProviderModelHealth(options, "one")).success).toBe(false);
});
