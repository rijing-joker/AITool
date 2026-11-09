import { beforeEach, expect, it, vi } from "vitest";
import { formatGenerationSpeed, getSpeedMode, setSpeedMode } from "./request-speed";
beforeEach(() => { localStorage.clear(); setSpeedMode("ttft"); });
it("shows generation speed and total duration as different measurements", () => {
  const input = { outputTokens: 100, latencyMs: 10000, ttftMs: 8000 };
  expect(formatGenerationSpeed(input, "ttft")).toBe("50.0 t/s"); expect(formatGenerationSpeed(input, "total")).toBe("10.0 t/s");
  expect(formatGenerationSpeed({ ...input, failed: true }, "ttft")).toBe("—"); expect(formatGenerationSpeed({ ...input, ttftMs: null }, "ttft")).toBe("—");
});
it("retains the current choice when browser storage refuses a write", () => {
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("unavailable"); });
  setSpeedMode("total"); expect(getSpeedMode()).toBe("total"); write.mockRestore();
});
