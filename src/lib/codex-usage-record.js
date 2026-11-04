"use strict";

// Codex rollouts written since CLI 0.151 carry a top-level
//   {"type":"token_usage_record","payload":{usage,turn_token_usage,thread_token_usage,...}}
// next to the event_msg token_count that has always carried usage (issue
// #652). While both are written they describe the same model response, so
// token_count stays the source of ordinary response usage.
//
// Remote compaction can use either `record → compacted → token_count` with
// repeated cumulative totals, or (CLI 0.153+) adjacent `record → token_count`
// with an all-zero last usage and repeated totals or a delta exactly matching
// the record. The record supplies the missing call; the cumulative baseline
// still advances, so later turns do not bill it again. This includes a first
// event with no previous token_count. Each call is counted once by response_id;
// fork replay keeps its parent's IDs and excludes those calls.
//
// A file whose records are never matched by a token_count is not counted from
// its records. It is flagged `recordOnly` instead, and sync surfaces a
// warning. The proof is the same ordering Codex keeps for every response: its
// token_count is written after its record and before the next record or the
// turn end. So a record followed by another record or a turn end with no
// token_count in between flags the file; a sync that stops between a record
// and its token_count does not.
//
// payload.usage is the per-response delta; turn_token_usage and
// thread_token_usage are cumulative and are never read. All state below is
// persisted in the sync cursor and the session parser resume state, so the
// record, the `compacted` line and the token_count may land in different
// reads.

const { canonicalUsage, sameUsage, diffUsage } = require("./codex-token-usage");

function extractTokenUsageRecord(obj) {
  if (obj?.type !== "token_usage_record") return null;
  const usage = obj.payload?.usage;
  if (!usage || typeof usage !== "object" || Array.isArray(usage)) return null;
  const timestamp = typeof obj.timestamp === "string" ? obj.timestamp : null;
  if (!timestamp) return null;
  // canonicalUsage folds cache_write_input_tokens into
  // cache_creation_input_tokens exactly as the token_count path does.
  const canonical = canonicalUsage(usage);
  if (!canonical) return null;
  const responseId = typeof obj.payload.response_id === "string" && obj.payload.response_id
    ? obj.payload.response_id
    : null;
  return { usage: canonical, timestamp, responseId };
}

// Compaction calls already counted by sync, by response_id, kept in core
// cursor state as cursors.codexCompactionResponseIds (oldest first). The id
// is unique per API response and survives fork replays and file copies, so
// it is the only dedup key a compaction needs. Compactions are rare (19 on
// the maintainer's corpus), so the cap is far above any real history.
const MAX_COMPACTION_RESPONSE_IDS = 20000;

function createCompactionResponseIds(cursors) {
  const stored = Array.isArray(cursors.codexCompactionResponseIds)
    ? cursors.codexCompactionResponseIds
    : [];
  const ids = new Set(stored);
  const added = [];
  return {
    has: (id) => ids.has(id),
    add(id) {
      if (ids.has(id)) return;
      ids.add(id);
      added.push(id);
    },
    persist() {
      if (added.length === 0) return;
      cursors.codexCompactionResponseIds = [...stored, ...added].slice(-MAX_COMPACTION_RESPONSE_IDS);
    },
  };
}

function isCodexTurnEndEvent(obj) {
  if (obj?.type !== "event_msg") return false;
  const type = obj.payload?.type;
  return type === "task_complete" || type === "turn_aborted";
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function createUsageRecordState(snapshot) {
  const compaction = snapshot?.compaction;
  return {
    sawTokenCount: Boolean(snapshot?.sawTokenCount),
    unmatchedRecord: Boolean(snapshot?.unmatchedRecord),
    recordOnly: Boolean(snapshot?.recordOnly),
    compaction: isPlainObject(compaction) && isPlainObject(compaction.candidate)
      ? { candidate: compaction.candidate, compacted: Boolean(compaction.compacted), adjacentTokenCount: Boolean(compaction.adjacentTokenCount) }
      : null,
  };
}

// Called for every token_count carrying an info object.
function noteTokenCount(state) {
  state.sawTokenCount = true;
  state.unmatchedRecord = false;
  state.recordOnly = false;
}

// Called for every record. `candidate` is what the caller would count if the
// record turns out to be a compaction call (null when it cannot be counted).
function noteUsageRecord(state, candidate) {
  state.compaction = candidate ? { candidate, compacted: false, adjacentTokenCount: false } : null;
  if (state.sawTokenCount) {
    return;
  }
  if (state.unmatchedRecord) state.recordOnly = true;
  state.unmatchedRecord = true;
}

// Turn end: a record still waiting for its token_count will not get one.
function noteTurnEnd(state) {
  state.compaction = null;
  if (state.sawTokenCount) return;
  if (state.unmatchedRecord) state.recordOnly = true;
  state.unmatchedRecord = false;
}

// True while the line right after a record decides whether it was a
// compaction call.
function awaitsCompactedLine(state) {
  return Boolean(state?.compaction && !state.compaction.compacted);
}

// Called for each complete line after a record, other than a record. Only a
// `compacted` line directly after the record keeps it as a candidate.
function noteLineAfterUsageRecord(state, isCompactedLine, isTokenCount = false) {
  if (!awaitsCompactedLine(state)) return;
  if (isCompactedLine) state.compaction.compacted = true;
  else if (isTokenCount) state.compaction.adjacentTokenCount = true;
  else state.compaction = null;
}

// Called for every token_count carrying an info object, with the cumulative
// total that was active before it. Returns the compaction candidate to count,
// or null.
function takeCompactionOnTokenCount(state, previousTotal, totalUsage, lastUsage) {
  const compaction = state.compaction;
  state.compaction = null;
  const zero = (value) => {
    const usage = canonicalUsage(value);
    return usage && Object.values(usage).every(count => count === 0);
  };
  // Codex 0.153 also writes a remote-compaction response followed directly
  // by a zero last-usage snapshot, without a `compacted` record. It can be
  // the first request in a page. With no baseline, the cumulative total must
  // match the record; a zero last-usage snapshot never counts that total.
  if (compaction?.adjacentTokenCount && zero(lastUsage)
      && (zero(totalUsage) || sameUsage(previousTotal, totalUsage)
        || (!canonicalUsage(previousTotal) && sameUsage(totalUsage, compaction.candidate.rawUsage))
        || sameUsage(diffUsage(totalUsage, previousTotal), compaction.candidate.rawUsage))) return compaction.candidate;
  if (!compaction?.compacted) return null;
  if (!canonicalUsage(previousTotal) || !sameUsage(previousTotal, totalUsage)) return null;
  return compaction.candidate;
}

function isRecordOnly(state) {
  return Boolean(state?.recordOnly && !state.sawTokenCount);
}

function snapshotUsageRecordState(state) {
  if (!state || (!state.sawTokenCount && !state.unmatchedRecord && !state.recordOnly && !state.compaction)) return null;
  const out = { sawTokenCount: state.sawTokenCount };
  if (state.unmatchedRecord) out.unmatchedRecord = true;
  if (state.recordOnly) out.recordOnly = true;
  if (state.compaction) out.compaction = state.compaction;
  return out;
}

// Sync keeps the flagged rollouts in core cursor state:
// cursors.codexUsageRecordOnlyFiles = { [rolloutPath]: true }.
function countRecordOnlyFiles(cursors) {
  const flagged = cursors?.codexUsageRecordOnlyFiles;
  return isPlainObject(flagged) ? Object.keys(flagged).length : 0;
}

function formatRecordOnlyWarning(count) {
  if (!count) return null;
  return `${count} Codex session(s) report usage only via token_usage_record; not counted yet (see #652)`;
}

function isCodexTotalOnlyResetSentinel(lastUsage, totalUsage) {
  const componentTotal = (usage) => [
    usage?.input_tokens,
    usage?.cached_input_tokens,
    usage?.cache_creation_input_tokens ?? usage?.cache_write_input_tokens,
    usage?.output_tokens,
    usage?.reasoning_output_tokens,
  ].reduce((sum, value) => sum + Math.max(0, Number(value) || 0), 0);
  return Number(lastUsage?.total_tokens || 0) > 0
    && Number(totalUsage?.total_tokens || 0) === 0
    && componentTotal(lastUsage) === 0
    && componentTotal(totalUsage) === 0;
}

module.exports = {
  MAX_COMPACTION_RESPONSE_IDS,
  createCompactionResponseIds,
  countRecordOnlyFiles,
  formatRecordOnlyWarning,
  awaitsCompactedLine,
  createUsageRecordState,
  extractTokenUsageRecord,
  isCodexTotalOnlyResetSentinel,
  isCodexTurnEndEvent,
  isRecordOnly,
  noteLineAfterUsageRecord,
  noteTokenCount,
  noteTurnEnd,
  noteUsageRecord,
  snapshotUsageRecordState,
  takeCompactionOnTokenCount,
};
