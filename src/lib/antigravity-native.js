"use strict";
const path = require("node:path");
// Shared native AGY generation semantics. Only reviewed aliases resolve roles;
// request/display mode and per-generation model identity remain distinct.
const GENERIC_MODES = new Set(["orchestrator-carbon", "orchestrator-argon", "gemini-pro-orchestrator", "gemini-pro-orchestrator-argon", "gemini-flash", "gemini-flash-worker-agy"]);
const ROLE_MODELS = new Map([["gemini-pro-orchestrator", "gemini-4-carbon"], ["gemini-pro-orchestrator-argon", "gemini-4-argon"], ["gemini-flash-worker-agy", "gemini-4-hydrogen"]]);
function modelIdOf(value) {
  return typeof value === "string" ? value.trim().toLowerCase().replace(/[()]/g, " ").replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "") : "";
}
// MODEL_* names describe internal routing when generation metadata lacks an ID.
const internalModelEnum = value => typeof value === "string" && /^MODEL_(?=[A-Z0-9_]*[A-Z])[A-Z0-9_]+$/.test(value.trim());

function modelName(value) {
  if (typeof value !== "string" || !value.trim() || internalModelEnum(value)) return null;
  return /[\s|]/.test(value.trim()) ? modelIdOf(value) || null : value.trim();
}
// The transcript displays the original label. Analytics keeps only its ID.
// An explicit clear is null and an unrelated row returns undefined.
function modelSelectionLabel(row) {
  if ((!["USER_INPUT", "USER_SETTINGS_CHANGE"].includes(row.type) && row.source !== "USER_EXPLICIT") || typeof row.content !== "string") return undefined;
  if (!/Model Selection/i.test(row.content)) return undefined;
  // Legacy events start on the first line. Native exports concatenate tagged
  // blocks. Treat prompts, context and attachments as opaque, even when the
  // user quoted a complete settings event inside them.
  let rest = row.content.trimStart();
  const events = [];
  if (rest.startsWith("<")) {
    while (rest.startsWith("<")) {
      const tag = /^<([A-Za-z0-9_:-]+)>/.exec(rest);
      if (!tag) break;
      const closing = "</" + tag[1] + ">";
      const end = rest.indexOf(closing, tag[0].length);
      if (end < 0) break;
      if (tag[1] === "USER_SETTINGS_CHANGE") events.push(rest.slice(tag[0].length, end));
      rest = rest.slice(end + closing.length).trimStart();
    }
  } else {
    events.push(rest.split("\n", 1)[0]);
  }
  const scope = events.join("\n");
  let change;
  // Modern settings events and legacy "Model Selection changed to ..." rows.
  for (const match of scope.matchAll(/(?:^|\n)[ \t]*(?:The user )?(?:changed setting `Model Selection` (?:from [^\n]*? to|to)|Model Selection changed to)\b([^\n]*)/gi)) {
    change = match[1];
  }
  if (change === undefined) return undefined;
  const label = change.split(". ")[0].trim().replace(/\.+$/, "").trim();
  if (label.length > 256 || /[<>\x00-\x1f]/.test(label)) return undefined;
  if (!label || /^(none|unknown|unknown model)$/i.test(label) || internalModelEnum(label)) return null;
  return label;
}
function modelSelection(row) {
  const label = modelSelectionLabel(row);
  return label === undefined ? undefined : modelName(label);
}
// Database-only steps are visited separately from the ordered transcript.
// Find the most recent selection at or before the step, including clears.
function selectionAt(changes, step) {
  let lo = 0, hi = changes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (changes[mid].step_index <= step) lo = mid + 1;
    else hi = mid;
  }
  return changes[lo - 1]?.selection ?? null;
}
function stepModel(info, transcriptModel, selected) {
  const actual = modelName(info?.model) || modelName(transcriptModel);
  if (actual) return actual;
  if (internalModelEnum(info?.nativeModelId) || internalModelEnum(info?.baseModel) || internalModelEnum(transcriptModel)) {
    return selected || "antigravity-unknown";
  }
  return null;
}
function protoString(value) {
  if (!Buffer.isBuffer(value)) return null;
  try { return new TextDecoder("utf-8", { fatal: true }).decode(value).trim() || null; } catch { return null; }
}
function resolveNativeModel(base, tiered) {
  if (internalModelEnum(base)) base = null;
  if (internalModelEnum(tiered)) tiered = null;
  const role = ROLE_MODELS.get(base);
  if (tiered && tiered.toLowerCase() !== "unknown" && !(role && GENERIC_MODES.has(modelIdOf(tiered)))) return tiered;
  return role || (base?.toLowerCase() !== "unknown" ? base : null);
}
function decodeAntigravityVarint(buf, offset) {
  if (!Buffer.isBuffer(buf) || !Number.isSafeInteger(offset) || offset < 0) {
    throw new RangeError("invalid Antigravity protobuf offset");
  }
  const start = offset;
  let res = 0;
  for (let count = 0; count < 10; count++) {
    if (offset >= buf.length) throw new RangeError("truncated Antigravity protobuf varint");
    const b = buf[offset++];
    // 64 bits is nine 7-bit groups plus one bit of a tenth byte.
    if (count === 9 && b > 1) throw new RangeError("Antigravity protobuf varint exceeds 64 bits");
    res += (b & 0x7f) * 2 ** (count * 7);
    if (!(b & 0x80)) {
      if (Number.isSafeInteger(res)) return [res, offset];
      // Antigravity writes 2^64 - 1 in fields the extractor never reads. The
      // float sum has already lost precision, so re-read the bytes exactly.
      let exact = 0n;
      for (let i = start; i < offset; i++) {
        exact |= BigInt(buf[i] & 0x7f) << BigInt((i - start) * 7);
      }
      return [exact, offset];
    }
  }
  throw new RangeError("overlong Antigravity protobuf varint");
}

function findAntigravityProtoFields(buf) {
  if (!Buffer.isBuffer(buf)) throw new RangeError("invalid Antigravity protobuf payload");
  const fields = [];
  let offset = 0;
  while (offset < buf.length) {
    const [tag, next] = decodeAntigravityVarint(buf, offset);
    if (typeof tag !== "number") throw new RangeError("unsafe Antigravity protobuf field tag");
    offset = next;
    const fieldNum = Math.floor(tag / 8);
    const wireType = tag & 7;
    if (fieldNum <= 0) throw new RangeError("invalid Antigravity protobuf field number");
    if (wireType === 0) {
      // May be a BigInt; token reads use Number.isSafeInteger, so it is never billed.
      const [val, vNext] = decodeAntigravityVarint(buf, offset);
      offset = vNext;
      fields.push({ num: fieldNum, val });
    } else if (wireType === 2) {
      const [len, lNext] = decodeAntigravityVarint(buf, offset);
      offset = lNext;
      if (len > buf.length - offset) {
        throw new RangeError("truncated Antigravity protobuf field");
      }
      fields.push({ num: fieldNum, val: buf.subarray(offset, offset + len) });
      offset += len;
    } else if (wireType === 1) {
      if (buf.length - offset < 8) throw new RangeError("truncated Antigravity protobuf field");
      offset += 8;
    } else if (wireType === 5) {
      if (buf.length - offset < 4) throw new RangeError("truncated Antigravity protobuf field");
      offset += 4;
    } else {
      throw new RangeError("unsupported Antigravity protobuf wire type");
    }
  }
  return fields;
}

function extractAntigravityGenInfo(buf) {
  try {
    const root = findAntigravityProtoFields(buf);
    const f1 = root.find((f) => f.num === 1)?.val;
    if (!f1) return null;

    const inner = findAntigravityProtoFields(f1);
    const baseModel = protoString(inner.find(f => f.num === 19)?.val);
    const nativeModelId = protoString(inner.find(f => f.num === 21)?.val);
    const model = resolveNativeModel(baseModel, nativeModelId);

    let contextTokens = 0;
    const f9 = inner.find((f) => f.num === 9)?.val;
    if (f9) {
      const f10 = findAntigravityProtoFields(f9).find((f) => f.num === 10)?.val;
      if (f10) {
        const tok = findAntigravityProtoFields(f10).find((f) => f.num === 1)?.val;
        if (Number.isSafeInteger(tok)) contextTokens = tok;
      }
    }

    let lastStepIndex = null;
    for (const f of inner) {
      if (f.num !== 20 || !f.val) continue;
      const kv = findAntigravityProtoFields(f.val);
      const k = kv.find((x) => x.num === 1)?.val;
      const v = kv.find((x) => x.num === 2)?.val;
      if (k && Buffer.from(k).toString("utf8") === "last_step_index" && v) {
        const rawStepIndex = Buffer.from(v).toString("utf8").trim();
        if (/^\d+$/.test(rawStepIndex)) {
          const parsed = Number(rawStepIndex);
          if (Number.isSafeInteger(parsed)) lastStepIndex = parsed;
        }
      }
    }

    let uncachedInput;
    let cachedInput;
    let outputTokens;
    let textOutput;
    let reasoningOutput;
    let hasUsageMetadata = false;

    const f4 = inner.find((f) => f.num === 4)?.val;
    if (f4) {
      // Antigravity internal usage message layout (Field 4):
      // - f4.1: system / tool instruction prefix tokens (per-model fixed prefix)
      // - f4.2: user / prompt tokens for this turn
      // - f4.3: total output tokens checksum (f4.9 text + f4.10 reasoning)
      // - f4.5: cached prompt tokens (cache read)
      // - f4.9: text output tokens
      // - f4.10: reasoning / thought tokens
      const f4fields = findAntigravityProtoFields(f4);
      const sTok = f4fields.find((f) => f.num === 1)?.val;
      const pTok = f4fields.find((f) => f.num === 2)?.val;
      const cTok = f4fields.find((f) => f.num === 5)?.val;
      const oTok = f4fields.find((f) => f.num === 3)?.val;
      const tTok = f4fields.find((f) => f.num === 9)?.val;
      const rTok = f4fields.find((f) => f.num === 10)?.val;
      if (
        Number.isSafeInteger(sTok) ||
        Number.isSafeInteger(pTok) ||
        Number.isSafeInteger(cTok) ||
        Number.isSafeInteger(oTok) ||
        Number.isSafeInteger(tTok) ||
        Number.isSafeInteger(rTok)
      ) {
        hasUsageMetadata = true;
        const sysTokens = Number.isSafeInteger(sTok) ? sTok : 0;
        const promptTokens = Number.isSafeInteger(pTok) ? pTok : 0;
        uncachedInput = sysTokens + promptTokens;
        cachedInput = Number.isSafeInteger(cTok) ? cTok : 0;
        outputTokens = Number.isSafeInteger(oTok) ? oTok : 0;
        textOutput = Number.isSafeInteger(tTok) ? tTok : 0;
        reasoningOutput = Number.isSafeInteger(rTok) ? rTok : 0;
      }
    }

    return {
      model,
      baseModel,
      nativeModelId,
      contextTokens,
      lastStepIndex,
      ...(hasUsageMetadata
        ? {
            uncachedInput,
            cachedInput,
            outputTokens,
            textOutput,
            reasoningOutput,
            hasUsageMetadata: true,
          }
        : {}),
    };
  } catch (_error) {
    return null;
  }
}


const GENERATIONS_SQL = "SELECT 'generation' AS kind, idx, NULL AS step_type, NULL AS status, quote(data) AS hex FROM gen_metadata";
const TABLES_SQL = "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('steps','gen_metadata')";
const STEP_COLUMNS_SQL = "PRAGMA table_info(steps)";
function hasStepMetadata(columns) {
  const names = new Set(columns.map(row => row.name));
  return ["idx", "step_type", "metadata"].every(name => names.has(name));
}
function generationQuery(tables, stepColumns) {
  const queries = [];
  if (tables.some(row => row.name === "gen_metadata")) queries.push(GENERATIONS_SQL);
  if (hasStepMetadata(stepColumns)) {
    const status = stepColumns.some(row => row.name === "status") ? "status" : "NULL AS status";
    queries.push(`SELECT 'step' AS kind, idx, step_type, ${status}, quote(metadata) AS hex FROM steps WHERE step_type=15`);
  }
  return queries.length ? queries.join(" UNION ALL ") + " ORDER BY kind, idx LIMIT 100001" : null;
}
function decodeHex(row) {
  if (!row || !Number.isSafeInteger(row.idx) || row.idx < 0 || typeof row.hex !== "string" || !/^X'[0-9a-f]*'$/i.test(row.hex)) return null;
  return Buffer.from(row.hex.slice(2, -1), "hex");
}
function stepTimestamp(value) {
  if (!Buffer.isBuffer(value)) return null;
  try {
    const fields = findAntigravityProtoFields(value);
    const seconds = fields.find(field => field.num === 1)?.val;
    const nanos = fields.find(field => field.num === 2)?.val ?? 0;
    if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 2 ** 40 || !Number.isSafeInteger(nanos) || nanos < 0 || nanos >= 1e9) return null;
    return seconds * 1000 + nanos / 1e6;
  } catch { return null; }
}

function reportedUsage(row) {
  const fields = ["input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens"];
  const usage = Object.fromEntries(fields.map(key => [key, row[key] ?? 0]));
  const counts = Object.values(usage);
  if (!counts.every(value => Number.isSafeInteger(value) && value >= 0) || !counts.some(Boolean)) return null;
  const reasoning = row.reasoning_tokens;
  usage.reasoning_tokens = Number.isSafeInteger(reasoning) ? Math.max(0, Math.min(usage.output_tokens, reasoning)) : 0;
  return usage;
}

function generationsFromRows(rows, sessionId) {
  const generations = new Map(), legacy = new Map(), result = new Map(), linked = new Set();
  if (!Array.isArray(rows) || rows.length > 100_000) throw new Error("Antigravity generation row limit exceeded");
  for (const row of rows) {
    if (row.kind !== "generation") continue;
    const bytes = decodeHex(row); if (!bytes) continue;
    const info = extractAntigravityGenInfo(bytes); if (!info) continue;
    generations.set(row.idx, info);
    if (info.lastStepIndex !== null && (info.hasUsageMetadata || info.contextTokens > 0)) legacy.set(info.lastStepIndex + 1, { ...info, generationIndex: row.idx });
  }
  for (const row of rows) {
    if (row.kind !== "step" || row.step_type !== 15) continue;
    const bytes = decodeHex(row); if (!bytes) continue;
    try {
      const fields = findAntigravityProtoFields(bytes);
      const get = number => fields.find(field => field.num === number)?.val;
      const reference = get(20);
      const links = Buffer.isBuffer(reference) ? findAntigravityProtoFields(reference) : [];
      // Proto3 omits generation index zero; an existing empty message means 0.
      const generation = Buffer.isBuffer(reference) ? links.find(f => f.num === 3)?.val ?? 0 : null;
      const info = generations.get(generation);
      const origin = protoString(links.find(f => f.num === 4)?.val);
      const borrowed = Boolean(sessionId && origin && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(origin) && origin.toLowerCase() !== sessionId.toLowerCase());
      let stepUsage = null;
      if (!borrowed && row.status === 3 && Buffer.isBuffer(get(9))) {
        // CortexStepMetadata uses a different usage layout from gen_metadata.
        const usage = findAntigravityProtoFields(get(9));
        const token = number => usage.find(field => field.num === number)?.val;
        const reasoning = token(9) || 0;
        const visible = token(10);
        stepUsage = reportedUsage({ input_tokens: token(2), cache_read_tokens: token(5), cache_write_tokens: token(4),
          output_tokens: Number.isSafeInteger(visible) ? visible + reasoning : token(3), reasoning_tokens: reasoning });
      }
      if (info) linked.add(generation);
      if (info || stepUsage || borrowed) result.set(row.idx, {
        ...info,
        ...(Number.isSafeInteger(generation) && generation >= 0 ? { generationIndex: generation } : {}),
        ...(info ? { modelEvidence: "native-step-generation" } : {}),
        ...(stepUsage ? { stepUsage, stepTimeMs: stepTimestamp(get(1)) } : {}),
        ...(borrowed ? { borrowed: true } : {}),
      });
    } catch { /* Unknown metadata cannot grant an association. */ }
  }
  for (const [step, info] of legacy) if (!result.has(step) && !linked.has(info.generationIndex)) result.set(step, { ...info, modelEvidence: "legacy-last-step-index" });
  return result;
}
const options = { readOnly: true, throwOnReadFailure: true, maxBuffer: 64 * 1024 * 1024, timeout: 15_000 };
function readGenerationsSync(dbPath, read, sessionId) {
  const tables = read(dbPath, TABLES_SQL, options);
  const columns = tables.some(row => row.name === "steps") ? read(dbPath, STEP_COLUMNS_SQL, options) : [];
  const sql = generationQuery(tables, columns);
  return sql ? generationsFromRows(read(dbPath, sql, options), sessionId) : new Map();
}
async function readGenerations(dbPath, read, sessionId) {
  const tables = await read(dbPath, TABLES_SQL, options);
  const columns = tables.some(row => row.name === "steps") ? await read(dbPath, STEP_COLUMNS_SQL, options) : [];
  const sql = generationQuery(tables, columns);
  return sql ? generationsFromRows(await read(dbPath, sql, options), sessionId) : new Map();
}
function resolveDatabasePath(transcriptPath) {
  if (typeof transcriptPath !== "string") return null;
  const match = transcriptPath.match(/^(.*)[/\\]brain[/\\]([^/\\]+)[/\\]\.system_generated[/\\]logs[/\\]transcript.*\.jsonl$/);
  return match ? path.join(match[1], "conversations", `${match[2]}.db`) : null;
}
function nativeUsage(info) {
  if (info?.borrowed) return null;
  if (info?.stepUsage) return info.stepUsage;
  if (!info?.hasUsageMetadata) return null;
  const reasoning = info.reasoningOutput || 0;
  return { input_tokens: info.uncachedInput || 0, cache_read_tokens: info.cachedInput || 0,
    output_tokens: info.textOutput > 0 ? info.textOutput + reasoning : Math.max(reasoning, info.outputTokens || 0),
    reasoning_tokens: reasoning };
}
function latestSteps(rows) {
  const latest = new Map();
  for (const row of rows) {
    if (!Number.isSafeInteger(row?.step_index) || row.step_index < 0) continue;
    if (latest.size >= 100000 && !latest.has(row.step_index)) throw new Error("Antigravity step inventory limit exceeded");
    latest.set(row.step_index, row);
  }
  return [...latest].sort((a, b) => a[0] - b[0]).map(([, row]) => row);
}
module.exports = { resolveDatabasePath, nativeUsage, reportedUsage, stepTimestamp, hasStepMetadata, generationQuery, modelIdOf, protoString, resolveNativeModel,
  modelSelectionLabel, modelSelection, selectionAt, stepModel, decodeAntigravityVarint, findAntigravityProtoFields, extractAntigravityGenInfo, generationsFromRows, readGenerationsSync, readGenerations, latestSteps };
