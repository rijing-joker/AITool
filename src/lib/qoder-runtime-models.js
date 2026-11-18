"use strict";

const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const { physicalJsonlRecords } = require("./jsonl-lines");
const MAX_FILE_BYTES = 256 * 1024 * 1024;
const MAX_RECORD_BYTES = 16 * 1024 * 1024;
const MAX_CONFIG_EVENTS = 100000;
const byokPrefix = /^qoder-custom-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\//i;

function normalizeQoderModel(value) {
  const model = typeof value === "string" ? value.trim().replace(byokPrefix, "").trim() : "";
  return model.toLowerCase() === "auto" ? "auto" : model;
}
function sessionIdOf(record) {
  const value = record?.sessionId || record?.session_id;
  return typeof value === "string" ? value.trim() : "";
}

// Both passes read the same bounded byte prefix. Appends are deferred; rewrites
// or partial reads reject before the contribution ledger can be published.
async function scanQoderRecords(filePath, onRecord, { snapshot } = {}) {
  const handle = await fs.open(filePath, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error("Qoder transcript exceeds the snapshot limit");
    if (snapshot && (stat.dev !== snapshot.dev || stat.ino !== snapshot.ino || stat.size < snapshot.size)) {
      throw new Error("Qoder transcript changed during model attribution; retry sync");
    }
    const size = snapshot?.size ?? stat.size;
    const digest = crypto.createHash("sha256");
    let bytes = 0, complete = true, lineIdx = 0;
    async function* input() {
      if (!size) return;
      const stream = handle.createReadStream({ start: 0, end: size - 1, autoClose: false });
      for await (const chunk of stream) { digest.update(chunk); bytes += chunk.length; yield chunk; }
    }
    for await (const physical of physicalJsonlRecords(input(), { maxRecordBytes: MAX_RECORD_BYTES, maxPhysicalBytes: MAX_FILE_BYTES })) {
      const index = lineIdx++;
      if (physical.oversized) throw new Error("Qoder JSONL record exceeds the snapshot limit");
      // Legacy Qoder archives may finish with a complete JSON value but no LF.
      // Keep that admission contract; an unfinished tail cannot retract history.
      if (!physical.terminated) complete = false;
      if (!physical.line.trim()) continue;
      let record;
      try { record = JSON.parse(physical.line); } catch { complete = false; continue; }
      await onRecord(record, index);
    }
    if (bytes !== size) throw new Error("Qoder transcript was truncated during model attribution; retry sync");
    const result = { size, dev: stat.dev, ino: stat.ino, digest: digest.digest("hex"), complete };
    if (snapshot && result.digest !== snapshot.digest) throw new Error("Qoder transcript changed during model attribution; retry sync");
    return result;
  } finally { await handle.close(); }
}

async function collectQoderRuntimeModels(files, timestampOf) {
  const bySession = new Map(), snapshots = new Map();
  let complete = true, eventCount = 0;
  for (const filePath of files) {
    const snapshot = await scanQoderRecords(filePath, (record, lineIdx) => {
      if (record?.type !== "runtime-config") return;
      const model = normalizeQoderModel(record.model), sessionId = sessionIdOf(record), ts = timestampOf(record);
      if (!model || !sessionId || !ts) return;
      if (++eventCount > MAX_CONFIG_EVENTS) throw new Error("Qoder runtime model timeline exceeds the event limit");
      const events = bySession.get(sessionId) || [];
      events.push({ model, ts, filePath, lineIdx, main: !/[\\/]subagents[\\/]/.test(filePath) });
      bySession.set(sessionId, events);
    });
    snapshots.set(filePath, snapshot);
    complete &&= snapshot.complete;
  }
  for (const events of bySession.values()) events.sort((a, b) => a.ts - b.ts || Number(a.main) - Number(b.main)
    || (a.filePath < b.filePath ? -1 : a.filePath > b.filePath ? 1 : 0) || a.lineIdx - b.lineIdx);
  return { bySession, snapshots, complete };
}

function resolveQoderRuntimeModel(record, timelines, fallback, timestamp, filePath, lineIdx) {
  if (fallback.toLowerCase() !== "auto" || !timestamp) return fallback;
  const events = timelines.get(sessionIdOf(record));
  if (!events?.length) return fallback;
  let low = 0, high = events.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (events[mid].ts <= timestamp) low = mid + 1; else high = mid;
  }
  for (let index = low - 1; index >= 0; index--) {
    const event = events[index];
    if (event.ts === timestamp && event.filePath === filePath && event.lineIdx > lineIdx) continue;
    return event.model;
  }
  return fallback;
}

module.exports = { normalizeQoderModel, scanQoderRecords, collectQoderRuntimeModels, resolveQoderRuntimeModel };
