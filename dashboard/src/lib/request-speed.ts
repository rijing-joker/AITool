export type SpeedMode = "ttft" | "total";
const KEY = "aitool.usage-events-speed-mode";
let fallback: SpeedMode | undefined;
export function getSpeedMode(): SpeedMode { if (fallback) return fallback; try { return localStorage.getItem(KEY) === "total" ? "total" : "ttft"; } catch { return "ttft"; } }
export function setSpeedMode(mode: SpeedMode): void { try { localStorage.setItem(KEY, mode); fallback = undefined; } catch { fallback = mode; } }
export function formatGenerationSpeed(input: { outputTokens: number; latencyMs: number; ttftMs?: number | null; failed?: boolean; canceled?: boolean }, mode: SpeedMode): string {
  if (input.failed || input.canceled || !Number.isFinite(input.outputTokens) || input.outputTokens <= 0 || !Number.isFinite(input.latencyMs) || input.latencyMs <= 0) return "—";
  let milliseconds = input.latencyMs;
  if (mode === "ttft") {
    if (input.ttftMs == null || !Number.isFinite(input.ttftMs) || input.ttftMs <= 0 || input.ttftMs >= milliseconds || milliseconds - input.ttftMs < 100) return "—";
    milliseconds -= input.ttftMs;
  }
  return `${(input.outputTokens * 1000 / milliseconds).toFixed(1)} t/s`;
}
