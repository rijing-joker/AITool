const fs = require("node:fs/promises");
const path = require("node:path");

const TRACE_PATH = "/api/claude-auto-mode/v1/traces";
const MAX_TRACE_BYTES = 4 * 1024 * 1024;

function usageDirectory(trackerDir) {
  return path.join(trackerDir, "claude-auto-mode");
}

function array(value) {
  return Array.isArray(value) ? value : [];
}

function tokenCount(value) {
  if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function usageFromSpan(span) {
  if (span?.name !== "claude_code.llm_request") return null;
  const attributes = new Map(array(span.attributes).map((attribute) => [attribute?.key, attribute?.value]));
  if (attributes.get("query_source_safe")?.stringValue !== "auto_mode" || attributes.get("success")?.boolValue !== true) {
    return null;
  }

  const model = attributes.get("model")?.stringValue;
  if (typeof model !== "string" || !/^[\w./:@\[\]-]{1,200}$/.test(model)) return null;
  const { traceId, spanId, endTimeUnixNano } = span;
  if (typeof traceId !== "string" || !/^[\da-f]{32}$/i.test(traceId) ||
      typeof spanId !== "string" || !/^[\da-f]{16}$/i.test(spanId) ||
      typeof endTimeUnixNano !== "string" || !/^[1-9]\d{0,19}$/.test(endTimeUnixNano)) return null;

  const usage = {
    input_tokens: tokenCount(attributes.get("input_tokens")?.intValue),
    output_tokens: tokenCount(attributes.get("output_tokens")?.intValue),
    cache_read_input_tokens: tokenCount(attributes.get("cache_read_tokens")?.intValue ?? 0),
    cache_creation_input_tokens: tokenCount(attributes.get("cache_creation_tokens")?.intValue ?? 0),
  };
  const counts = Object.values(usage);
  if (counts.includes(null) || !counts.some(Boolean) || !Number.isSafeInteger(counts.reduce((a, b) => a + b, 0))) return null;

  // The Claude usage parser uses message.id to deduplicate re-deliveries.
  return {
    type: "claude-auto-mode-usage",
    timestamp: new Date(Number(BigInt(endTimeUnixNano) / 1_000_000n)).toISOString(),
    message: { id: `otel:${traceId.toLowerCase()}:${spanId.toLowerCase()}`, model, usage },
  };
}

async function recordTraces(trackerDir, body) {
  const records = new Map();
  for (const resource of array(body.resourceSpans)) {
    for (const scope of array(resource?.scopeSpans)) {
      for (const span of array(scope?.spans)) {
        const record = usageFromSpan(span);
        if (record && !records.has(record.message.id)) records.set(record.message.id, record);
      }
    }
  }
  if (!records.size) return;

  const dir = usageDirectory(trackerDir);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  // A leading newline lets the next export recover after a short write.
  const lines = Array.from(records.values(), (record) => JSON.stringify(record));
  const data = Buffer.from(`\n${lines.join("\n")}\n`);
  const file = await fs.open(path.join(dir, "usage.jsonl"), "a", 0o600);
  try {
    // Use one append per batch so simultaneous exports share line boundaries.
    const { bytesWritten } = await file.write(data);
    if (bytesWritten !== data.length) throw new Error("Incomplete usage append");
  } finally {
    await file.close();
  }
}

module.exports = { TRACE_PATH, MAX_TRACE_BYTES, usageDirectory, recordTraces };
