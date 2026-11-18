"use strict";
const path = require("node:path");
// Shared native AGY generation semantics. Only reviewed aliases resolve roles;
// request/display mode and per-generation model identity remain distinct.
const GENERIC_MODES = new Set(["orchestrator-carbon", "orchestrator-argon", "gemini-pro-orchestrator", "gemini-pro-orchestrator-argon", "gemini-flash", "gemini-flash-worker-agy"]);
const ROLE_MODELS = new Map([["gemini-pro-orchestrator", "gemini-4-carbon"], ["gemini-pro-orchestrator-argon", "gemini-4-argon"], ["gemini-flash-worker-agy", "gemini-4-hydrogen"]]);
function modelIdOf(value) {
  return typeof value === "string" ? value.trim().toLowerCase().replace(/[()]/g, " ").replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "") : "";
}
function protoString(value) {
  if (!Buffer.isBuffer(value)) return null;
  try { return new TextDecoder("utf-8", { fatal: true }).decode(value).trim() || null; } catch { return null; }
}
function resolveNativeModel(base, tiered) {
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


const GENERATIONS_SQL = "SELECT 'generation' AS kind, idx, NULL AS step_type, quote(data) AS hex FROM gen_metadata";
const STEPS_SQL = "SELECT 'step' AS kind, idx, step_type, quote(metadata) AS hex FROM steps WHERE step_type=15";
function decodeHex(row) {
  if (!row || !Number.isSafeInteger(row.idx) || row.idx < 0 || typeof row.hex !== "string" || !/^X'[0-9a-f]*'$/i.test(row.hex)) return null;
  return Buffer.from(row.hex.slice(2, -1), "hex");
}
function generationsFromRows(rows) {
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
      const reference = findAntigravityProtoFields(bytes).find(f => f.num === 20)?.val;
      if (!Buffer.isBuffer(reference)) continue;
      // Proto3 omits generation index zero; an existing empty message means 0.
      const generation = findAntigravityProtoFields(reference).find(f => f.num === 3)?.val ?? 0;
      if (!Number.isSafeInteger(generation) || generation < 0) continue;
      const info = generations.get(generation);
      if (info) { linked.add(generation); result.set(row.idx, { ...info, generationIndex: generation, modelEvidence: "native-step-generation" }); }
    } catch { /* Unknown metadata cannot grant an association. */ }
  }
  for (const [step, info] of legacy) if (!result.has(step) && !linked.has(info.generationIndex)) result.set(step, { ...info, modelEvidence: "legacy-last-step-index" });
  return result;
}
const options = { readOnly: true, throwOnReadFailure: true, maxBuffer: 64 * 1024 * 1024, timeout: 15_000 };
function readGenerationsSync(dbPath, read) {
  const tables = read(dbPath, "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('steps','gen_metadata')", options);
  if (!tables?.some(row => row.name === "gen_metadata")) return new Map();
  const sql = GENERATIONS_SQL + (tables.some(row => row.name === "steps") ? " UNION ALL " + STEPS_SQL : "");
  return generationsFromRows(read(dbPath, sql + " ORDER BY kind, idx", options));
}
async function readGenerations(dbPath, read) {
  const tables = await read(dbPath, "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('steps','gen_metadata')", options);
  if (!tables?.some(row => row.name === "gen_metadata")) return new Map();
  const sql = GENERATIONS_SQL + (tables.some(row => row.name === "steps") ? " UNION ALL " + STEPS_SQL : "");
  return generationsFromRows(await read(dbPath, sql + " ORDER BY kind, idx", options));
}
function resolveDatabasePath(transcriptPath) {
  if (typeof transcriptPath !== "string") return null;
  const match = transcriptPath.match(/^(.*)[/\\]brain[/\\]([^/\\]+)[/\\]\.system_generated[/\\]logs[/\\]transcript.*\.jsonl$/);
  return match ? path.join(match[1], "conversations", `${match[2]}.db`) : null;
}
function nativeUsage(info) {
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
module.exports = { resolveDatabasePath, nativeUsage, modelIdOf, protoString, resolveNativeModel, decodeAntigravityVarint, findAntigravityProtoFields, extractAntigravityGenInfo, generationsFromRows, readGenerationsSync, readGenerations, latestSteps };
