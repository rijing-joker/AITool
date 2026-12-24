"use strict";
// OpenClaw / Copilot transcript mapping follows cc-switch bd487e8 (MIT), with
// OpenClaw live SQLite stores from cc-switch 411687c (#10866).
const fs = require("node:fs/promises");
const path = require("node:path");
const { zstdDecompressSync } = require("node:zlib");
const { nativeBlocks, legacyBlocks } = require("./session-blocks");
const { normalizeShellOutput } = require("./session-tool-results");
const { readSqliteJsonRowsAsync } = require("./sqlite-reader");
const APPS = ["openclaw", "copilot"];
const OPENCLAW_STORE_FILE = "openclaw-agent.sqlite";
const MAX_STORE_EVENT_BYTES = 16 * 1024 * 1024;
const MAX_STORE_EVENTS = 200000;
const parse = (value) => {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};
const time = (value) => {
  const n = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(n) ? n : null;
};
function roots(app, home, env = {}) {
  return app === "openclaw"
    ? [
        path.join(
          env.OPENCLAW_STATE_DIR || path.join(home, ".openclaw"),
          "agents",
        ),
      ]
    : [
        path.join(
          env.COPILOT_HOME || path.join(home, ".copilot"),
          "session-state",
        ),
      ];
}
async function document(file, validate) {
  await validate(file);
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > 128 * 1024 * 1024)
    throw new Error("Session exceeds the transcript size limit");
  return (await fs.readFile(file, "utf8"))
    .split("\n")
    .map(parse)
    .filter(Boolean);
}
async function companion(file, app, validate) {
  const target = path.join(
    path.dirname(file),
    app === "copilot" ? "workspace.yaml" : "sessions.json",
  );
  try {
    await validate(target);
    if ((await fs.stat(target)).size > 4 * 1024 * 1024)
      throw new Error("Session metadata is too large");
    const raw = await fs.readFile(target, "utf8");
    return app === "copilot"
      ? require("yaml").parse(raw) || {}
      : parse(raw) || {};
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}
const sqliteRef = (file, id) => `sqlite:${file}#${encodeURIComponent(id)}`;
function splitSqliteRef(source) {
  if (typeof source !== "string" || !source.startsWith("sqlite:")) return null;
  const pos = source.lastIndexOf("#");
  if (pos < 7) throw new Error("Invalid database session reference");
  const file = source.slice(7, pos);
  const id = decodeURIComponent(source.slice(pos + 1));
  if (!id || id.length > 512 || /[\0\r\n]/.test(id) || !path.isAbsolute(file))
    throw new Error("Invalid database session reference");
  return { file, id };
}
const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;
const trimmed = (value) =>
  typeof value === "string" && value.trim() ? value.trim() : null;

async function queryStore(file, sql, validate) {
  await validate(file);
  for (const suffix of ["-wal", "-shm"]) {
    try {
      await fs.lstat(file + suffix);
      await validate(file + suffix);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return readSqliteJsonRowsAsync(file, sql, {
    readOnly: true,
    throwOnReadFailure: true,
    // Session reads can move tens of MB; never retry them with sync node:sqlite
    // on the HTTP server's event loop.
    syncFallback: false,
    maxBuffer: 128 * 1024 * 1024,
    label: "OpenClaw",
  });
}
async function storeSchema(file, validate) {
  const tables = new Set(
    (await queryStore(file, "SELECT name FROM sqlite_master WHERE type='table'", validate))
      .map((row) => row.name),
  );
  const columns = tables.has("transcript_events")
    ? new Set((await queryStore(file, "SELECT name FROM pragma_table_info('transcript_events')", validate)).map((row) => row.name))
    : new Set();
  const hasZstd = columns.has("event_zstd");
  const zstd = hasZstd ? "hex(event_zstd) AS event_zstd_hex" : "NULL AS event_zstd_hex";
  const zstdQualified = hasZstd ? "hex(e.event_zstd) AS event_zstd_hex" : "NULL AS event_zstd_hex";
  return { tables, zstd, zstdQualified, hasZstd, usable: tables.has("session_windows") && columns.has("event_json") };
}
function decodeStoreEvent(row, zstdEnabled) {
  const json = typeof row.event_json === "string" && row.event_json ? row.event_json : null;
  if (json == null && (!zstdEnabled || row.event_zstd_hex == null || row.event_zstd_hex === ""))
    return { archived: true };
  let text = json;
  if (text == null) {
    if (typeof zstdDecompressSync !== "function") return null;
    const hex = String(row.event_zstd_hex || "");
    if (!/^[0-9A-Fa-f]*$/.test(hex) || hex.length > MAX_STORE_EVENT_BYTES * 2) return null;
    try {
      text = zstdDecompressSync(Buffer.from(hex, "hex"), { maxOutputLength: MAX_STORE_EVENT_BYTES }).toString("utf8");
    } catch {
      return null;
    }
  }
  if (text.length > MAX_STORE_EVENT_BYTES) return null;
  const value = parse(text);
  return value && typeof value === "object" ? { value } : null;
}
function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part && typeof part === "object" && !part.thought && !["tool", "thinking", "reasoning", "toolCall", "tool_use"].includes(part.type))
    .map((part) => (typeof part.text === "string" ? part.text : typeof part.content === "string" ? part.content : ""))
    .filter(Boolean)
    .join("\n");
}
function stripMessageId(text) {
  return text.replace(/\n\[message_id:[^\n]*\]\s*$/, "");
}
function headMetadata(values, name, fallbackName) {
  let cwd = null, createdAt = null, firstUser = null, firstText = null;
  for (const value of values) {
    if (createdAt == null) createdAt = time(value.timestamp);
    if (value.type === "session") {
      cwd ||= typeof value.cwd === "string" && value.cwd ? value.cwd : null;
    } else if (value.type === "message" && value.message && typeof value.message === "object") {
      const cleaned = stripMessageId(contentText(value.message.content)).trim();
      if (!cleaned) continue;
      if (!firstUser && value.message.role === "user") firstUser = cleaned;
      if (!firstText) firstText = cleaned;
    }
  }
  const cut = typeof name === "string" ? name.lastIndexOf(" [message_id:") : -1;
  const trimmedName = typeof name === "string" ? (cut >= 0 ? name.slice(0, cut) : name).trim() || null : null;
  const label = trimmedName || trimmed(fallbackName);
  return {
    title: (label || firstUser || (cwd ? path.basename(cwd) : null) || null)?.slice(0, 80) || null,
    summary: firstText ? firstText.slice(0, 160) : null,
    cwd,
    createdAt,
  };
}
async function listOpenclawStore(db, validate) {
  const schema = await storeSchema(db, validate);
  if (!schema.usable) return [];
  const windows = await queryStore(
    db,
    "SELECT * FROM session_windows w WHERE EXISTS (SELECT 1 FROM transcript_events e WHERE e.session_id = w.session_id) LIMIT 5000",
    validate,
  );
  if (!windows.length) return [];
  const nodes = schema.tables.has("session_nodes")
    ? await queryStore(db, "SELECT * FROM session_nodes LIMIT 20000", validate)
    : [];
  const nodeByKey = new Map(nodes.filter((n) => n?.session_key != null).map((n) => [String(n.session_key), n]));
  const ids = windows.map((w) => w.session_id).filter((id) => id != null && String(id) !== "").map(String);
  const heads = new Map(ids.map((id) => [id, []]));
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200).map(literal).join(",");
    const rows = await queryStore(
      db,
      `SELECT session_id, seq, event_json, ${schema.zstd} FROM (SELECT session_id, seq, event_json, ${schema.hasZstd ? "event_zstd" : "NULL AS event_zstd"}, ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY seq) AS rn FROM transcript_events WHERE session_id IN (${chunk})) WHERE rn <= 10 ORDER BY session_id, seq`,
      validate,
    );
    for (const row of rows) {
      const decoded = decodeStoreEvent(row, schema.hasZstd);
      const bucket = heads.get(String(row.session_id));
      if (decoded?.value && bucket) bucket.push(decoded.value);
    }
  }
  const result = [];
  for (const w of windows) {
    if (w.session_id == null) continue;
    const id = String(w.session_id);
    const node = nodeByKey.get(String(w.session_key));
    const current = node && String(node.current_session_id) === id ? node : null;
    const head = headMetadata(heads.get(id) || [], current ? trimmed(current.label) : null, current ? current.display_name : w.display_name);
    result.push({
      appId: "openclaw",
      sessionId: id,
      sourcePath: sqliteRef(db, id),
      title: head.title,
      summary: head.summary,
      projectDir: head.cwd,
      createdAt: head.createdAt ?? time(w.created_at),
      lastActiveAt: time(current?.last_activity_at) ?? time(w.updated_at) ?? time(w.created_at) ?? head.createdAt,
      resumeCommand: null,
    });
  }
  return result;
}
async function readOpenclawStore(db, sessionId, validate) {
  const schema = await storeSchema(db, validate);
  if (!schema.usable) return { messages: [], usage: null };
  let active = false;
  if (schema.tables.has("session_transcript_active_events")) {
    const rows = await queryStore(db, `SELECT EXISTS(SELECT 1 FROM session_transcript_active_events WHERE session_id = ${literal(sessionId)}) AS present`, validate);
    active = Number(rows[0]?.present) > 0;
  }
  const rows = active
    ? await queryStore(db, `SELECT e.seq, e.event_json, ${schema.zstdQualified} FROM session_transcript_active_events a JOIN transcript_events e ON e.session_id = a.session_id AND e.seq = a.event_seq WHERE a.session_id = ${literal(sessionId)} ORDER BY a.active_position LIMIT ${MAX_STORE_EVENTS}`, validate)
    : await queryStore(db, `SELECT seq, event_json, ${schema.zstd} FROM transcript_events WHERE session_id = ${literal(sessionId)} ORDER BY seq LIMIT ${MAX_STORE_EVENTS}`, validate);
  const values = [];
  let archivedId = null;
  for (const row of rows) {
    const decoded = decodeStoreEvent(row, schema.hasZstd);
    if (!decoded) continue;
    if (decoded.archived) {
      if (!archivedId) {
        archivedId = `openclaw-cold-storage-${row.seq ?? values.length}`;
        values.push({ type: "compaction", id: archivedId, summary: "" });
      }
      continue;
    }
    values.push(decoded.value);
  }
  const folded = foldOpenclaw(values);
  if (archivedId) {
    const notice = folded.messages.find((message) => message.id === archivedId);
    if (notice) {
      notice.blocks = [{ type: "event", kind: "cold_storage", text: "" }];
      notice.injected = true;
    }
  }
  return folded;
}
async function validateSource(app, source, home, env, validate) {
  const ref = app === "openclaw" ? splitSqliteRef(source) : null;
  if (ref) {
    const valid = roots(app, home, env).some((root) => {
      const parts = path.relative(root, ref.file).split(path.sep);
      return parts.length === 3 && parts[1] === "agent" && parts[2] === OPENCLAW_STORE_FILE;
    });
    if (!valid) throw new Error("Not a registered session transcript");
    await validate(ref.file);
    return;
  }
  if (!path.isAbsolute(source))
    throw new Error("Session path must be absolute");
  const valid = roots(app, home, env).some((root) => {
    const parts = path.relative(root, source).split(path.sep);
    return app === "copilot"
      ? parts.length === 2 && parts[1] === "events.jsonl"
      : parts.length === 3 &&
          parts[1] === "sessions" &&
          parts[2].endsWith(".jsonl");
  });
  if (!valid) throw new Error("Not a registered session transcript");
  await validate(source);
}
async function dependencies(app, source, validate) {
  const ref = app === "openclaw" ? splitSqliteRef(source) : null;
  if (ref) {
    const files = [await validate(ref.file)];
    for (const suffix of ["-wal", "-shm"]) {
      try {
        await fs.lstat(ref.file + suffix);
        files.push(await validate(ref.file + suffix));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    return files.sort();
  }
  const files = [await validate(source)];
  const sidecar = path.join(
    path.dirname(source),
    app === "copilot" ? "workspace.yaml" : "sessions.json",
  );
  try {
    await fs.lstat(sidecar);
    files.push(await validate(sidecar));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return files.sort();
}
function foldOpenclaw(values) {
  const folded = require("./session-sources").fold("pi", values);
  for (const message of folded.messages)
    if (message.role === "user") {
      message.content = message.content.replace(
        /\n\[message_id:[^\n]*\]\s*$/,
        "",
      );
      message.blocks = (message.blocks || legacyBlocks(message)).map(
        (block) =>
          block.type === "text"
            ? {
                ...block,
                text: block.text.replace(/\n\[message_id:[^\n]*\]\s*$/, ""),
              }
            : block,
      );
    }
  return folded;
}
async function read(app, source, validate, preloadedRows) {
  const ref = app === "openclaw" ? splitSqliteRef(source) : null;
  if (ref) return readOpenclawStore(ref.file, ref.id, validate);
  const rows = preloadedRows || (await document(source, validate));
  if (app === "openclaw") return foldOpenclaw(rows);
  const messages = [];
  let pending = null;
  for (const event of rows) {
    const data = event.data || {};
    if (data.parentToolCallId != null) continue;
    const row = {
      role: "assistant",
      content: "",
      ts: time(event.timestamp),
      id: data.messageId || event.id,
    };
    if (event.type === "session.usage_record") {
      pending = data.usage;
      continue;
    }
    if (event.type === "user.message") {
      row.role = "user";
      row.content = typeof data.content === "string" ? data.content : "";
    } else if (event.type === "assistant.message") {
      row.content = typeof data.content === "string" ? data.content : "";
      row.thinking = data.reasoningText;
      row.model = data.model || pending?.model;
      row.toolCalls = (data.toolRequests || [])
        .filter((call) => call.name !== "report_intent")
        .map((call) => ({
          id: call.toolCallId,
          name: call.name,
          input: call.arguments,
        }));
      if (pending)
        row.meta = {
          inputTokens: pending.inputTokens,
          outputTokens: pending.outputTokens,
          cacheReadTokens: pending.cacheReadTokens,
          durationMs: pending.durationMs,
        };
      pending = null;
    } else if (event.type === "tool.execution_complete") {
      if (
        data.result?.detailedContent &&
        data.result.content === "Intent logged"
      )
        continue;
      row.role = "tool";
      const content =
        data.success === false
          ? data.error?.message || ""
          : data.result?.content || "";
      row.toolResults = [
        {
          callId: data.toolCallId,
          ...normalizeShellOutput(content),
          status:
            data.success === false
              ? "failed"
              : data.success === true
                ? "success"
                : undefined,
        },
      ];
      row.content = row.toolResults[0].output;
    } else if (event.type === "session.compaction_complete") {
      row.role = "system";
      row.blocks = [
        { type: "event", kind: "compaction", text: data.summaryContent || "" },
      ];
    } else continue;
    row.blocks ||= legacyBlocks(row);
    if (row.blocks.length) messages.push(row);
  }
  return { messages, usage: null };
}
async function list(app, home, env, validate) {
  const files = [];
  const fileAgent = new Map();
  const storeIds = new Map();
  const sessions = [];
  const entries = async (dir) => {
    try {
      await validate(dir);
      return await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  };
  for (const root of roots(app, home, env))
    for (const entry of await entries(root)) {
      if (!entry.isDirectory()) continue;
      if (app === "copilot")
        files.push(path.join(root, entry.name, "events.jsonl"));
      else {
        const agentDir = path.join(root, entry.name);
        const db = path.join(agentDir, "agent", OPENCLAW_STORE_FILE);
        try {
          if ((await fs.lstat(db)).isFile()) {
            await validate(db);
            const stored = await listOpenclawStore(db, validate);
            sessions.push(...stored);
            storeIds.set(agentDir, new Set(stored.map((row) => row.sessionId)));
          }
        } catch {
          // Unreadable or legacy stores still fall back to JSONL transcripts.
        }
        for (const item of await entries(path.join(agentDir, "sessions")))
          if (item.isFile() && item.name.endsWith(".jsonl") && !item.name.includes(".jsonl.deleted.")) {
            const sourcePath = path.join(agentDir, "sessions", item.name);
            files.push(sourcePath);
            fileAgent.set(sourcePath, agentDir);
          }
      }
    }
  const companions = new Map();
  const cachedCompanion = file => {
    const dir = path.dirname(file);
    if (!companions.has(dir)) companions.set(dir, companion(file, app, validate));
    return companions.get(dir);
  };
  const sessionIdFrom = (sourcePath, extra, rows) => {
    const header = rows.find(
      (row) => row.type === (app === "copilot" ? "session.start" : "session"),
    );
    return {
      header,
      sessionId: String(
        extra.id ||
          header?.data?.sessionId ||
          header?.id ||
          path.basename(
            app === "copilot" ? path.dirname(sourcePath) : sourcePath,
            ".jsonl",
          ),
      ),
    };
  };
  for (const sourcePath of files)
    try {
      const knownIds = storeIds.get(fileAgent.get(sourcePath));
      const extra = await cachedCompanion(sourcePath);
      if (knownIds) {
        // Skip legacy JSONL already imported into the live store without
        // reading up to 128 MiB of transcript bodies just to discard them.
        await validate(sourcePath);
        const handle = await fs.open(sourcePath, "r");
        let head = "";
        try {
          const buffer = Buffer.alloc(64 * 1024);
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
          head = buffer.subarray(0, bytesRead).toString("utf8");
        } finally {
          await handle.close();
        }
        const preview = sessionIdFrom(sourcePath, extra, head.split("\n").map(parse).filter(Boolean));
        if (knownIds.has(preview.sessionId)) continue;
      }
      const records = await document(sourcePath, validate);
      const { header, sessionId } = sessionIdFrom(sourcePath, extra, records);
      if (knownIds?.has(sessionId)) continue;
      const transcript = await read(app, sourcePath, validate, records);
      const first = transcript.messages.find(
        (row) => row.role === "user" && !row.injected && row.content?.trim(),
      );
      const last = [...transcript.messages]
        .reverse()
        .find((row) => row.role === "assistant" && row.content?.trim());
      const display =
        app === "openclaw"
          ? Object.values(extra).find((row) => row?.sessionId === sessionId)
              ?.displayName
          : extra.name;
      const times = records
        .map((row) => time(row.timestamp))
        .filter(Number.isFinite);
      sessions.push({
        appId: app,
        sessionId,
        sourcePath,
        title: display || first?.content.slice(0, 80) || null,
        summary:
          extra.summary ||
          last?.content.slice(0, 160) ||
          first?.content.slice(0, 160) ||
          null,
        projectDir:
          extra.cwd || header?.data?.context?.cwd || header?.cwd || null,
        createdAt:
          time(
            extra.created_at || header?.data?.startTime || header?.timestamp,
          ) ||
          times[0] ||
          null,
        lastActiveAt: time(extra.updated_at) || times.at(-1) || null,
        resumeCommand:
          app === "copilot" && /^[\w-]+$/.test(sessionId)
            ? `copilot --resume ${sessionId}`
            : null,
      });
    } catch (error) {
      if (
        error.code !== "ENOENT" &&
        /outside|symlink|metadata/.test(error.message)
      )
        throw error;
    }
  return sessions;
}
module.exports = { APPS, roots, list, read, dependencies, validateSource };
