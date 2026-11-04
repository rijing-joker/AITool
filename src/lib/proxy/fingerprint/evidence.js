"use strict";

const SAMPLE_FIELDS = ["state", "text", "raw_text", "count", "expected_count", "first_byte_ms", "response_model", "response_id", "error"];
const STORE_BYTES = 8 * 1024 * 1024;

function sanitizeEvidence(secrets) {
  const redact = (value, limit = 4096) => {
    let text = String(value);
    for (const secret of secrets) if (secret) text = text.split(secret).join("[redacted]");
    const bytes = Buffer.from(text);
    return bytes.length <= limit ? text : bytes.subarray(0, limit - 3).toString("utf8");
  };
  const sample = value => Object.fromEntries(SAMPLE_FIELDS.flatMap(field => {
    const item = value?.[field];
    if (item === null || typeof item === "number" && Number.isFinite(item)) return [[field, item]];
    if (typeof item === "string") return [[field, redact(item, ["text", "raw_text"].includes(field) ? 65536 : 4096)]];
    return [];
  }));
  const analysis = value => {
    // Scores are local evidence, but reference labels are still external input.
    let remaining = 256 * 1024;
    const visit = (item, depth) => {
      remaining -= 32;
      if (remaining <= 0 || depth > 10) return null;
      if (typeof item === "string") {
        const text = redact(item, Math.min(4096, Math.max(4, remaining)));
        remaining -= Buffer.byteLength(text);
        return text;
      }
      if (item === null || typeof item === "boolean") return item;
      if (typeof item === "number") return Number.isFinite(item) ? item : null;
      if (Array.isArray(item)) {
        const rows = [];
        for (const row of item.slice(0, 2048)) { if (remaining <= 0) break; rows.push(visit(row, depth + 1)); }
        return rows;
      }
      if (item && typeof item === "object") {
        const rows = [];
        for (const [key, row] of Object.entries(item).slice(0, 64)) {
          if (remaining <= 0) break;
          const label = redact(key, 256); remaining -= Buffer.byteLength(label);
          rows.push([label, visit(row, depth + 1)]);
        }
        return Object.fromEntries(rows);
      }
      return null;
    };
    return visit(value, 0);
  };
  return { redact, sample, analysis };
}

function serializeJobs(jobs) {
  jobs.splice(20);
  let content = JSON.stringify(jobs, null, 2) + "\n";
  while (Buffer.byteLength(content) > STORE_BYTES && jobs.length > 1) {
    jobs.pop();
    content = JSON.stringify(jobs, null, 2) + "\n";
  }
  if (Buffer.byteLength(content) > STORE_BYTES) throw new Error("Fingerprint result exceeds the local evidence limit");
  return content;
}

module.exports = { sanitizeEvidence, serializeJobs, STORE_BYTES };
