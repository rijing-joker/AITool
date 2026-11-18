"use strict";
// Body-free observations grouped by native source identity and response model.
// A median of eligible per-call decode speeds is distinct from the Requests
// tab's existing weighted speed. Unknown sources never get a supplier rank.
const crypto = require("node:crypto");
const fs = require("node:fs/promises"), path = require("node:path");
const { normalizeRecord } = require("./usage-record");
const { physicalJsonlRecords } = require("../jsonl-lines");
const MAX_ROWS = 100000, MAX_DURATION = 60 * 60 * 1000;
const text = (value, limit = 512) => typeof value === "string" ? value.trim().slice(0, limit) : "";
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
function sourceIdentity(row) {
  const provider = text(row.provider), hash = text(row.source_hash), index = text(row.auth_index, 128);
  // The same API key may be reused at different native URLs/proxies. Its hash
  // proves a credential, while the core index distinguishes those runtimes.
  // Legacy hash-only rows must not be assigned to either current native route.
  if (/^[a-f0-9]{64}$/i.test(hash)) return { key: digest(JSON.stringify([provider, hash.toLowerCase(), index || null])), kind: index ? "source-hash" : "hash-only" };
  if (index) return { key: digest(JSON.stringify([provider, "runtime", index])), kind: "runtime-index" };
  return { key: digest(JSON.stringify([provider, "unknown"])), kind: "unknown" };
}
function median(values) {
  if (!values.length) return null;
  values.sort((a, b) => a - b); const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}
function groupIdentity(row) { return digest(JSON.stringify([sourceIdentity(row).key, text(row.response_model || row.model, 4096) || "unknown"])); }
function samples(row) {
  if (row.failed || row.canceled) return { first: null, speed: null };
  const latency = Number(row.latencyMs), first = Number(row.ttftMs), output = Number(row.tokens?.outputTokens);
  const hasFirst = row.ttftMs != null && Number.isFinite(first) && first > 0 && first <= MAX_DURATION && !(Number.isFinite(latency) && latency < 0)
    && (!Number.isFinite(latency) || latency <= 0 || first <= latency);
  // This ranking uses its explicit 100-token floor and a proven positive
  // decode window. The Requests weighted-speed modes are separate metrics.
  const duration = hasFirst && Number.isFinite(latency) && latency > first && latency <= MAX_DURATION ? latency - first : null;
  return { first: hasFirst ? first : null, speed: duration !== null && duration > 0 && Number.isSafeInteger(output) && output >= 100 ? output * 1000 / duration : null };
}
function aggregate(rows, { maxRows = MAX_ROWS } = {}) {
  if (!Array.isArray(rows)) throw new TypeError("Provider performance requires usage rows");
  const limit = Math.min(MAX_ROWS, Math.max(0, Math.floor(Number(maxRows) || 0))), groups = new Map();
  const bounded = rows.slice(0, limit);
  let observedFrom = null, observedUntil = null;
  for (const value of bounded) {
    const row = normalizeRecord(value); if (!row) continue;
    const identity = sourceIdentity(row), model = text(row.response_model || row.model, 4096) || "unknown", provider = text(row.provider);
    const id = groupIdentity(row), previous = groups.get(id);
    const group = previous || { id, source_id: identity.key, attribution: identity.kind, source_label: text(row.source_display) || provider,
      provider, model, attempts: 0, successes: 0, failures: 0, canceled: 0, response_model_differences: 0, first: [], speed: [] };
    group.attempts++;
    if (row.canceled) group.canceled++;
    else if (row.failed) group.failures++;
    else group.successes++;
    const requested = text(row.model, 4096), response = text(row.response_model, 4096);
    if (requested && response && requested !== response) group.response_model_differences++;
    const sample = samples(row); if (sample.first !== null) group.first.push(sample.first); if (sample.speed !== null) group.speed.push(sample.speed);
    const timestamp = Date.parse(row.timestamp);
    if (Number.isFinite(timestamp)) { observedFrom = observedFrom === null ? timestamp : Math.min(observedFrom, timestamp); observedUntil = observedUntil === null ? timestamp : Math.max(observedUntil, timestamp); }
    groups.set(id, group);
  }
  const result = [...groups.values()].map(({ first, speed, ...row }) => ({ ...row, ttft_samples: first.length, speed_samples: speed.length, median_ttft_ms: median(first), median_decode_tps: median(speed), rank: null }));
  result.sort((a, b) => a.model.localeCompare(b.model) || Number(a.attribution !== "source-hash") - Number(b.attribution !== "source-hash")
    || (b.median_decode_tps ?? -1) - (a.median_decode_tps ?? -1) || b.speed_samples - a.speed_samples || a.id.localeCompare(b.id));
  const ranks = new Map();
  for (const row of result) {
    if (row.attribution !== "source-hash" || row.model === "unknown" || row.median_decode_tps === null) continue;
    row.rank = (ranks.get(row.model) || 0) + 1; ranks.set(row.model, row.rank);
  }
  return { groups: result, attempts: result.reduce((sum, row) => sum + row.attempts, 0), scanned_rows: bounded.length, limited: rows.length > bounded.length,
    observed_from: observedFrom === null ? null : new Date(observedFrom).toISOString(), observed_until: observedUntil === null ? null : new Date(observedUntil).toISOString() };
}
// Preserve just the facts needed for filters, native note resolution and
// performance. Arbitrary old record fields never survive in this cache.
function observation(value) {
  const row = normalizeRecord(value); if (!row) return null;
  return { id: text(row.id), request_id: text(row.request_id), execution_id: text(row.execution_id), timestamp: text(row.timestamp),
    provider: text(row.provider), model: text(row.model, 4096), response_model: text(row.response_model, 4096),
    source_hash: text(row.source_hash), auth_index: text(row.auth_index, 128), api_key_hash: text(row.api_key_hash),
    latencyMs: row.latencyMs, ttftMs: row.ttftMs, failed: row.failed, canceled: row.canceled, failure_status: row.failure_status,
    tokens: { outputTokens: row.tokens.outputTokens } };
}
const fileSignature = (file, stat) => [file, stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join("\0");
function createSnapshotReader({ maxFiles = 14, maxBytes = 64 * 1024 * 1024, maxRows = MAX_ROWS, maxRecordBytes = 256 * 1024 } = {}) {
  const filesLimit = Math.max(1, Math.min(365, Math.floor(Number(maxFiles) || 14))), bytesLimit = Math.max(1, Math.min(64 * 1024 * 1024, Math.floor(Number(maxBytes) || 1)));
  const rowsLimit = Math.max(1, Math.min(MAX_ROWS, Math.floor(Number(maxRows) || 1))), recordLimit = Math.max(1, Math.min(1024 * 1024, Math.floor(Number(maxRecordBytes) || 1)));
  let cache = null, pending = null;
  async function load(directory) {
    let handle;
    try { handle = await fs.opendir(directory); } catch (error) { if (error.code === "ENOENT") return { rows: [], limited: false, reasons: [], covered_since: null, scanned_files: 0 }; throw error; }
    const names = [], reasons = new Set(); let entries = 0;
    try {
      for (let entry; (entry = await handle.read());) {
        if (++entries > 4096) { reasons.add("inventory-limit"); break; }
        if (entry.isFile() && /^records-\d{4}-\d{2}-\d{2}\.jsonl$/.test(entry.name)) names.push(entry.name);
      }
    } finally { await handle.close(); }
    names.sort().reverse(); if (names.length > filesLimit) reasons.add("file-limit");
    const files = [];
    for (const name of names.slice(0, filesLimit)) {
      try { files.push({ name, file: path.join(directory, name), stat: await fs.stat(path.join(directory, name), { bigint: true }) }); }
      catch (error) { if (error.code === "ENOENT") { reasons.add("changed"); continue; } throw error; }
    }
    const key = files.map(item => fileSignature(item.file, item.stat)).join("|") + [...reasons].join("|");
    if (cache?.directory === directory && cache.key === key) return cache.value;
    const rows = [], readDays = []; let bytesLeft = bytesLimit, scannedFiles = 0;
    for (const item of files) {
      if (rows.length >= rowsLimit || !bytesLeft) { reasons.add(rows.length >= rowsLimit ? "record-limit" : "byte-limit"); break; }
      if (!Number.isSafeInteger(Number(item.stat.size))) { reasons.add("byte-limit"); break; }
      const input = await fs.open(item.file, "r");
      try {
        const before = await input.stat({ bigint: true });
        if (fileSignature(item.file, before) !== fileSignature(item.file, item.stat)) { reasons.add("changed"); continue; }
        const size = Number(before.size), length = Math.min(bytesLeft, size), start = size - length; bytesLeft -= length; scannedFiles++;
        if (start > 0) reasons.add("byte-limit");
        const perFile = [], room = rowsLimit - rows.length; let first = start > 0, offset = 0;
        if (length) for await (const record of physicalJsonlRecords(input.createReadStream({ start, end: size - 1, autoClose: false }), { maxPhysicalBytes: length, maxRecordBytes: recordLimit, invalidUtf8: "record" })) {
          if (first) { first = false; continue; }
          if (!record.terminated) { reasons.add("pending-tail"); continue; }
          if (record.oversized || !record.utf8Valid) { reasons.add("invalid-record"); continue; }
          if (!record.line.trim()) continue;
          let row;
          try { row = observation(JSON.parse(record.line)); } catch { reasons.add(record.terminated ? "invalid-record" : "pending-tail"); continue; }
          if (!row) continue;
          perFile.push(row);
          if (perFile.length - offset > room) { offset++; reasons.add("record-limit"); }
          if (offset >= room) { perFile.splice(0, offset); offset = 0; }
        }
        const after = await input.stat({ bigint: true });
        if (fileSignature(item.file, after) !== fileSignature(item.file, before)) { reasons.add("changed"); continue; }
        for (let i = offset; i < perFile.length; i++) rows.push(perFile[i]);
        readDays.push(item.name.slice(8, 18));
      } finally { await input.close(); }
    }
    rows.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)) || a.id.localeCompare(b.id));
    const firstDay = readDays.sort()[0] || null;
    const value = { rows, limited: reasons.size > 0, reasons: [...reasons], covered_since: firstDay ? `${firstDay}T00:00:00Z` : null, scanned_files: scannedFiles };
    // Do not retain reads that raced an external edit or an unfinished tail.
    cache = reasons.has("changed") || reasons.has("pending-tail") ? null : { directory, key, value };
    return value;
  }
  return { async read(directory) {
    while (pending && pending.directory !== directory) await pending.promise.catch(() => {});
    if (!pending) { const current = { directory, promise: null }; current.promise = load(directory).finally(() => { if (pending === current) pending = null; }); pending = current; }
    return pending.promise;
  } };
}
module.exports = { aggregate, samples, sourceIdentity, groupIdentity, createSnapshotReader, MAX_ROWS };
