"use strict";
// Local metadata-only consumer. Native tokens retain the ledger's disjoint
// text/reasoning columns; timing samples use the same combined output as the
// transcript consumer. Root authority always comes from shared discovery.
const fs = require("node:fs"), fsp = require("node:fs/promises"), path = require("node:path"), os = require("node:os"), crypto = require("node:crypto");
const discovery = require("./antigravity-discovery"), native = require("./antigravity-native"), timing = require("./antigravity-performance");
const { readSqliteJsonRowsAsync } = require("./sqlite-reader");
const { normalizePerformance, mergePerformance } = require("./session-performance");
const { physicalJsonlRecords } = require("./jsonl-lines");
const MAX_TRANSCRIPT = 128 * 1024 * 1024;
const TOKEN_FIELDS = ["input_tokens", "cached_input_tokens", "cache_creation_input_tokens", "output_tokens", "reasoning_output_tokens", "total_tokens"];
const emptyTokens = () => Object.fromEntries(TOKEN_FIELDS.map(field => [field, 0]));
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const addTokens = (target, delta) => { for (const field of TOKEN_FIELDS) target[field] += delta[field] || 0; };
// Antigravity writes protobuf enum names (MODEL_…) where a model id belongs
// when a generation has none. They name an internal routing mode, not a model.
const internalModelEnum = value => typeof value === "string" && /^MODEL_(?=[A-Z0-9_]*[A-Z])[A-Z0-9_]+$/.test(value.trim());
const SETTINGS_CHANGE = "<USER_SETTINGS_CHANGE>", SELECTION_MARKER = "changed setting `Model Selection` ";
// A generation's own model wins; an enum in its tiered field leaves the base
// field naming the model.
function generationModel(info) {
  if (info?.model && !internalModelEnum(info.model)) return info.model;
  return info?.baseModel && !internalModelEnum(info.baseModel) ? native.resolveNativeModel(info.baseModel, null) : null;
}
// User rows announce `changed setting `Model Selection` from A to B`. Returns
// the selected model id (null = switched to none) or undefined for other rows;
// only the parsed id is kept, the row body is discarded like every other.
function modelSelection(row) {
  if ((!["USER_INPUT", "USER_SETTINGS_CHANGE"].includes(row.type) && row.source !== "USER_EXPLICIT") || typeof row.content !== "string") return undefined;
  const opened = row.content.lastIndexOf(SETTINGS_CHANGE);
  const scope = opened >= 0 ? row.content.slice(opened + SETTINGS_CHANGE.length).split("</USER_SETTINGS_CHANGE>")[0] : row.content.includes("<USER_REQUEST>") ? "" : row.content;
  const marked = scope.lastIndexOf(SELECTION_MARKER);
  if (marked < 0) return undefined;
  const clause = scope.slice(marked + SELECTION_MARKER.length).split("\n")[0].split(". ")[0].trim().replace(/\.+$/, "").trim();
  const target = clause.startsWith("to ") ? clause.slice(3) : clause === "to" ? "" : clause.startsWith("from ")
    ? clause.includes(" to ") ? clause.slice(clause.lastIndexOf(" to ") + 4) : clause.endsWith(" to") ? "" : undefined : undefined;
  if (target === undefined) return undefined;
  const label = target.trim();
  return label && !/^(none|unknown|unknown model)$/i.test(label) && !internalModelEnum(label) ? /\s/.test(label) ? native.modelIdOf(label) : label : null;
}
const sessionId = file => path.basename(path.dirname(path.dirname(path.dirname(file))));
function identity(file) {
  const id = sessionId(file), root = discovery.transcriptRoot(file);
  return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id) ? `${path.basename(root) === "antigravity-insiders" ? "insiders" : "main"}:${id.toLowerCase()}` : file;
}
function dependencies(files) {
  return [...new Set(files.flatMap(file => {
    const db = native.resolveDatabasePath(file), root = discovery.transcriptRoot(file);
    return [file, root, require("./proxy/extensions/acp/accounting").markerPath(file), ...[db, root && path.join(root, "conversation_summaries.db")].filter(Boolean).flatMap(db => [db, `${db}-wal`, `${db}-shm`, `${db}-journal`])].filter(Boolean);
  }))].sort();
}
function revision(files) {
  const hash = crypto.createHash("sha256");
  // The domain also versions attribution rules: internal MODEL_* enums stopped
  // being model buckets, so sessions cached before that are rescanned once.
  hash.update("antigravity-native-step-usage+enum-attribution\0");
  for (const file of dependencies(files)) {
    try {
      const stat = fs.statSync(file, { bigint: true });
      // SQLite read locks change SHM read marks; native content changes are
      // covered by DB/WAL. Match the transcript reader's SHM identity policy.
      const facts = [file, fs.realpathSync(file), stat.dev, stat.ino];
      if (!stat.isDirectory()) facts.push(stat.size);
      if (!stat.isDirectory() && !file.endsWith("-shm")) facts.push(stat.mtimeNs, stat.ctimeNs);
      hash.update(facts.join("\0"));
    } catch (error) { hash.update(`${file}\0${error.code || "unavailable"}`); }
  }
  return hash.digest("hex");
}
function epoch(row) {
  const value = row.created_at_ms ?? row.created_at ?? row.timestamp;
  const ms = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) && ms >= Date.UTC(2020, 0, 1) && ms <= 8.64e15 ? ms : null;
}
async function readSnapshot(file, root, read, temp) {
  const staged = new Map();
  let copiedBytes = 0;
  const validate = async target => {
    if (await fsp.realpath(root.path) !== root.realpath) throw new Error("Antigravity root changed during scan");
    if (!discovery.inside(target, root.aliases.find(alias => discovery.inside(file, alias)) || root.path)) throw new Error("Antigravity companion escapes its root");
    const real = await fsp.realpath(target);
    if (!discovery.inside(real, root.realpath)) throw new Error("Antigravity companion escapes its root");
    return real;
  };
  const query = async (target, sql, options = {}) => {
    await validate(target);
    for (const suffix of ["-wal", "-shm", "-journal"]) {
      try { await fsp.lstat(target + suffix); await validate(target + suffix); } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    let local = staged.get(target);
    if (!local) {
      local = path.join(temp, crypto.createHash("sha256").update(target).digest("hex") + ".db");
      // Read a private DB/WAL view. Even SQLite's -readonly opens can create
      // native WAL/SHM files when the last native writer has exited. Keeping
      // all query-side lock marks in the temporary view avoids that mutation.
      for (const suffix of ["", "-wal", "-journal"]) {
        let stat;
        try { stat = await fsp.stat(target + suffix); } catch (error) { if (error.code === "ENOENT" && suffix) continue; throw error; }
        if (!stat.isFile() || stat.size > 512 * 1024 * 1024 - copiedBytes) throw new Error("Antigravity SQLite snapshot size limit exceeded");
        copiedBytes += stat.size;
        const input = await fsp.open(await validate(target + suffix), "r");
        let output;
        try {
          output = await fsp.open(local + suffix, "wx", 0o600);
          const buffer = Buffer.alloc(64 * 1024); let offset = 0;
          while (offset < stat.size) {
            const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, stat.size - offset), offset);
            if (!bytesRead) throw new Error("Antigravity database changed during snapshot");
            let written = 0;
            while (written < bytesRead) { const result = await output.write(buffer, written, bytesRead - written, offset + written); if (!result.bytesWritten) throw new Error("Antigravity snapshot write failed"); written += result.bytesWritten; }
            offset += bytesRead;
          }
        } finally { await input.close(); if (output) await output.close(); }
      }
      staged.set(target, local);
    }
    return read(local, sql, { readOnly: true, throwOnReadFailure: true, timeout: 15000, maxBuffer: 64 * 1024 * 1024, ...options });
  };
  // Validate every present companion before reads, even an optional/unknown
  // summary schema. Missing companions are part of the before/after revision.
  for (const target of dependencies([file])) {
    try { await fsp.lstat(target); await validate(target); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  const before = revision([file]);
  const handle = await fsp.open(file, "r");
  const metadataRows = [], selections = [];
  try {
    const stat = await handle.stat(); if (stat.size > MAX_TRANSCRIPT) throw new Error("Antigravity transcript size limit exceeded");
    if (stat.size > 0) {
      const stream = fs.createReadStream(file, { fd: handle.fd, autoClose: false, end: stat.size - 1, highWaterMark: 64 * 1024 });
      let records = 0;
      for await (const record of physicalJsonlRecords(stream, { maxPhysicalBytes: MAX_TRANSCRIPT, maxRecordBytes: 64 * 1024 * 1024 })) {
        if (++records > 200000 || record.oversized) throw new Error("Antigravity transcript record limit exceeded");
        if (!record.line.trim()) continue;
        const row = JSON.parse(record.line);
        if (!Number.isSafeInteger(row?.step_index) || row.step_index < 0) continue;
        // Discard bodies/arguments as each line is decoded; the scan keeps
        // only bounded native receipts and timestamps in process memory.
        metadataRows.push({ step_index: row.step_index, type: row.type, status: row.status,
          created_at_ms: row.created_at_ms, created_at: row.created_at, timestamp: row.timestamp,
          reportedUsage: row.type === "PLANNER_RESPONSE" ? native.reportedUsage(row) : null,
          model: typeof row.model === "string" && row.model.length <= 256 ? row.model : null,
          error: Boolean(row.error), is_error: row.is_error === true });
        const selected = modelSelection(row);
        if (selected !== undefined) selections.push({ step: row.step_index, model: selected });
      }
    }
  } finally { await handle.close(); }
  // Do not commit a partial or malformed snapshot. Retrying keeps native DONE
  // receipts and the database metadata in one revision-consistent read view.
  const rows = native.latestSteps(metadataRows);
  const completedSteps = new Set(), failedSteps = new Set();
  for (const row of rows) if (row.type === "PLANNER_RESPONSE") {
    if (row.status === "DONE") completedSteps.add(row.step_index);
    if (["ERROR", "FAILED", "CANCELED", "CANCELLED", "ABORTED"].includes(row.status) || row.error || row.is_error === true) failedSteps.add(row.step_index);
  }
  let data = { generations: new Map(), calls: [] };
  const db = native.resolveDatabasePath(file);
  try { await fsp.lstat(db); data = await timing.readNativeData(db, query, { completedSteps, failedSteps, sessionId: sessionId(file) }); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  let title = null, cwd = null;
  const summary = path.join(discovery.transcriptRoot(file), "conversation_summaries.db");
  try {
    await fsp.lstat(summary);
    const tables = await query(summary, "SELECT name FROM sqlite_master WHERE type='table' AND name='conversation_summaries'", { maxBuffer: 128 * 1024 });
    if (tables.length) {
      const columns = await query(summary, "PRAGMA table_info(conversation_summaries)", { maxBuffer: 128 * 1024 });
      if (["conversation_id", "title", "workspace_uris"].every(name => columns.some(column => column.name === name))) {
        const id = sessionId(file).replaceAll("'", "''");
        const metadata = (await query(summary, `SELECT substr(title,1,1024) AS title, substr(workspace_uris,1,32768) AS workspace_uris FROM conversation_summaries WHERE conversation_id='${id}' LIMIT 1`, { maxBuffer: 128 * 1024 }))[0];
        if (metadata) {
          title = typeof metadata.title === "string" ? metadata.title : null;
          let uris; try { uris = JSON.parse(metadata.workspace_uris); } catch {}
          for (const uri of Array.isArray(uris) ? uris.slice(0, 64) : []) {
            if (typeof uri !== "string" || !uri.startsWith("file:")) continue;
            try { cwd = require("node:url").fileURLToPath(uri); break; } catch {}
          }
        }
      }
    }
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  await validate(file);
  if (revision([file]) !== before) throw new Error("Antigravity session changed during scan; retry");
  // Later rows of one step replace earlier ones; steps are walked in order.
  selections.sort((left, right) => left.step - right.step);
  return { rows, selections, ...data, title, cwd };
}
async function snapshot(file, root, read) {
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), "aitool-agy-read-"));
  try { return await readSnapshot(file, root, read, temp); }
  finally { await fsp.rm(temp, { recursive: true, force: true }); }
}
function buildRow(file, snapshot) {
  const acpAccounting = require("./proxy/extensions/acp/accounting").readMarker(file);
  const { rows, selections, generations, calls, title, cwd } = snapshot, totals = emptyTokens(), models = new Map(), buckets = new Map(), times = new Set(), stepModels = new Map();
  const selectedAt = step => selections.findLast(event => event.step <= step)?.model || null;
  const matched = new Set(rows.filter(row => row.type === "PLANNER_RESPONSE" && row.status === "DONE").map(row => row.step_index));
  const observed = [...rows];
  for (const [step, info] of generations) {
    if (info.stepUsage && info.stepTimeMs && !matched.has(step)) observed.push({ type: "PLANNER_RESPONSE", status: "DONE", step_index: step, created_at_ms: info.stepTimeMs });
  }
  let turns = 0, missingUsage = false;
  for (const row of observed) {
    const time = epoch(row); if (time !== null) times.add(time);
    if (row.type === "USER_INPUT") turns++;
    if (row.type !== "PLANNER_RESPONSE" || row.status !== "DONE") continue;
    const info = generations.get(row.step_index);
    if (info?.borrowed) continue;
    const usage = info?.stepUsage || row.reportedUsage || native.nativeUsage(info);
    if (!usage) { missingUsage = true; continue; }
    const reasoning = Math.min(count(usage.output_tokens), count(usage.reasoning_tokens || info?.reasoningOutput)), delta = { ...emptyTokens(), input_tokens: count(usage.input_tokens), cached_input_tokens: count(usage.cache_read_tokens), cache_creation_input_tokens: count(usage.cache_write_tokens), output_tokens: count(usage.output_tokens) - reasoning, reasoning_output_tokens: reasoning };
    delta.total_tokens = delta.input_tokens + delta.cached_input_tokens + delta.cache_creation_input_tokens + delta.output_tokens + reasoning;
    // A step that only carries an enum follows the model the user selected.
    const modelLabel = generationModel(info) || (internalModelEnum(row.model) ? selectedAt(row.step_index) : row.model);
    const model = modelLabel ? /\s/.test(modelLabel) ? native.modelIdOf(modelLabel) : modelLabel : "antigravity-unknown";
    stepModels.set(row.step_index, model);
    const modelRow = models.get(model) || { model, ...emptyTokens(), usage_events: 0, model_attribution: "effective", selected_models: [] };
    addTokens(totals, delta); addTokens(modelRow, delta); modelRow.usage_events++; models.set(model, modelRow);
    if (time !== null) {
      const timestamp = new Date(Math.floor(time / 60000) * 60000).toISOString(), key = `${model}\0${timestamp}`;
      const bucket = buckets.get(key) || { model, timestamp, ...emptyTokens(), usage_events: 0, model_attribution: "effective", selected_models: [] };
      addTokens(bucket, delta); bucket.usage_events++; buckets.set(key, bucket);
    }
  }
  // Timing follows the model the step's usage was attributed to.
  const timedCalls = calls.map(call => internalModelEnum(call.model) ? { ...call, model: stepModels.get(call.step) || null } : call);
  const performance = timing.performanceFromCalls(timedCalls), ordered = [...times].sort((a, b) => a - b);
  const steps = new Map(observed.map(row => [row.step_index, row]));
  for (const call of timedCalls) {
    const time = epoch(steps.get(call.step) || {}), model = call.model && (/\s/.test(call.model) ? native.modelIdOf(call.model) : call.model);
    if (time === null || !model) continue;
    const bucket = buckets.get(`${model}\0${new Date(Math.floor(time / 60000) * 60000).toISOString()}`);
    if (bucket) bucket.performance = mergePerformance(bucket.performance, timing.performanceFromCalls([call]).performance);
  }
  // Independent activity/walltime: native inference time never substitutes
  // for active_ms or a session's first/last event timestamps.
  let activeMs = 0;
  for (let i = 1; i < ordered.length; i++) { const gap = ordered[i] - ordered[i - 1]; if (gap > 0 && gap <= 30 * 60 * 1000) activeMs += gap; }
  const byModel = new Map();
  for (const [model, value] of performance.byModel) {
    const id = /\s/.test(model) ? native.modelIdOf(model) : model;
    byModel.set(id, mergePerformance(byModel.get(id), value));
  }
  return {
    ...(acpAccounting ? { proxy_usage_identity: { execution_id: acpAccounting.executionId, native_session_id: acpAccounting.nativeSessionId, phase: acpAccounting.phase, through_generation: acpAccounting.maxGeneration } } : {}),
    identity: identity(file), files: [file], session_id: sessionId(file), title, project_ref: cwd,
    tokens: totals, model_usage: [...models.values()].map(row => ({ ...row, performance: byModel.get(row.model) || normalizePerformance() })),
    usage_buckets: [...buckets.values()], turns, edit_turns: 0, retry_turns: 0, subagent_calls: 0, usage_events: [...models.values()].reduce((sum, row) => sum + row.usage_events, 0),
    started_at: ordered.length ? new Date(ordered[0]).toISOString() : null, ended_at: ordered.length ? new Date(ordered.at(-1)).toISOString() : null,
    active_ms: activeMs, performance: performance.performance, performance_source: "antigravity-native", usage_precision: "native", usage_is_incomplete: missingUsage,
    provenance: { source: "local-session-log", confidence: "observed", content_retained: false, usage: "antigravity-native-generation", timing: "native-step-metadata", provider_attribution: "unknown", delivery_signals: "unavailable" },
  };
}
async function readSessions(files, { home = os.homedir(), env = process.env, read = readSqliteJsonRowsAsync } = {}) {
  const report = await discovery.discoverTranscripts({ home, env });
  if (!report.complete) throw new Error("Antigravity discovery incomplete; retry");
  const rows = [];
  for (const file of [...new Set(files)]) {
    if (!report.entries.some(entry => entry.path === file)) throw new Error("Not a registered Antigravity transcript");
    const root = report.roots.find(root => root.readable && root.aliases.some(alias => discovery.inside(file, alias)));
    if (!root) throw new Error("Antigravity root unavailable");
    rows.push(buildRow(file, await snapshot(file, root, read)));
  }
  return rows;
}
module.exports = { readSessions, dependencies, revision };
