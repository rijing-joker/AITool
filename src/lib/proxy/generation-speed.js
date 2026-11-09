"use strict";
function duration(row, mode = "ttft") {
  const output = Number(row?.tokens?.outputTokens), latency = Number(row?.latencyMs), ttft = Number(row?.ttftMs);
  if (row?.failed || row?.canceled || !Number.isFinite(output) || output <= 0 || !Number.isFinite(latency) || latency <= 0) return null;
  if (mode === "total") return latency;
  if (!Number.isFinite(ttft) || ttft <= 0 || ttft >= latency || latency - ttft < 100) return null;
  return latency - ttft;
}
function summarize(rows, mode = "ttft") {
  let tokens = 0, milliseconds = 0, samples = 0;
  for (const row of rows) {
    const window = duration(row, mode);
    if (window == null) continue;
    tokens += Number(row.tokens.outputTokens); milliseconds += window; samples++;
  }
  return { speed_mode: mode === "total" ? "total" : "ttft", speed_tps: milliseconds > 0 ? tokens * 1000 / milliseconds : null, speed_samples: samples };
}
module.exports = { duration, summarize };
