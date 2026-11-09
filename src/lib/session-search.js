"use strict";
// Local, explicitly enabled transcript index. Based on cc-switch's FTS5 design
// (deb6d5a1, MIT); native reader/root/revision rules remain AiTool's.
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const { createHash } = require("node:crypto");
const sessions = require("./sessions");
const { writeFileAtomic, withFileLock } = require("./fs");
const MAX_CHARS = 65536, MAX_SESSIONS = 50000, MAX_DB_BYTES = 256 * 1024 * 1024;
const keyOf = (app, source) => JSON.stringify([app, source]);
const revisionOf = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function openDatabase(file, readOnly = false) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(file, { readOnly });
  db.function("lowerUnicode", value => String(value || "").toLowerCase());
  if (readOnly) { db.exec("PRAGMA busy_timeout=3000"); return db; }
  db.exec("PRAGMA busy_timeout=3000; PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON;");
  if (db.prepare("PRAGMA user_version").get().user_version !== 2) db.exec("DROP TABLE IF EXISTS messages; DROP TABLE IF EXISTS sources; PRAGMA user_version=2;");
  db.exec("CREATE TABLE IF NOT EXISTS sources (key TEXT PRIMARY KEY, app TEXT, path TEXT, revision TEXT, metadata TEXT);");
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS messages USING fts5(source UNINDEXED, message UNINDEXED, offset UNINDEXED, text, tokenize='trigram');");
  return db;
}
function visibleText(message) {
  if (message.injected || !["user", "assistant"].includes(message.role)) return "";
  // Content is the reader's visible prose. Thinking and tools are separate.
  return Array.isArray(message.blocks) ? message.blocks.filter(block => block.type === "text").map(block => block.text || "").join("\n") : typeof message.content === "string" ? message.content : "";
}
async function buildIndex({ home, env, file }) {
  const db = openDatabase(file), seen = new Set(), completed = new Set();
  const status = { running: true, processed: 0, total: 0, skipped: 0, limited: false };
  const inventory = [];
  try {
    for (const app of sessions.SESSION_APPS) {
      try {
        const rows = await sessions.listSessions({ app, home, env });
        inventory.push(...rows.slice(0, MAX_SESSIONS - inventory.length).map(row => ({ ...row, appId: app })));
        if (inventory.length >= MAX_SESSIONS) { status.limited = true; break; }
        completed.add(app);
      } catch { status.skipped++; }
    }
    status.total = inventory.length;
    parentPort.postMessage(status);
    const lookup = db.prepare("SELECT revision FROM sources WHERE key=?"), erase = db.prepare("DELETE FROM messages WHERE source=?");
    const source = db.prepare("INSERT OR REPLACE INTO sources VALUES (?,?,?,?,?)"), message = db.prepare("INSERT INTO messages(source,message,offset,text) VALUES (?,?,?,?)");
    for (const row of inventory) {
      const key = keyOf(row.appId, row.sourcePath); seen.add(key);
      try {
        const options = { app: row.appId, sourcePath: row.sourcePath, home, env };
        const revision = await sessions.sessionRevision(options);
        if (lookup.get(key)?.revision !== revision) {
          const transcript = await sessions.readSession(options);
          if (transcript.revision !== revision) throw new Error("Source changed");
          const texts = transcript.messages.map((value, index) => [index, visibleText(value)]).filter(([, text]) => text.trim());
          db.exec("BEGIN IMMEDIATE");
          try {
            erase.run(key);
            source.run(key, row.appId, row.sourcePath, revision, JSON.stringify(row));
            for (const [index, text] of texts) for (let offset = 0; offset < text.length; offset += MAX_CHARS) {
              message.run(key, index, offset, text.slice(offset, offset + MAX_CHARS + 256));
              const pages = Number(db.prepare("PRAGMA page_count").get().page_count), pageSize = Number(db.prepare("PRAGMA page_size").get().page_size);
              if (pages * pageSize > MAX_DB_BYTES) { status.limited = true; throw new Error("Index capacity reached"); }
            }
            const pages = Number(db.prepare("PRAGMA page_count").get().page_count), pageSize = Number(db.prepare("PRAGMA page_size").get().page_size);
            if (pages * pageSize > MAX_DB_BYTES) { status.limited = true; throw new Error("Index capacity reached"); }
            db.exec("COMMIT");
          } catch (error) { db.exec("ROLLBACK"); throw error; }
        }
      } catch { status.skipped++; }
      status.processed++;
      if (status.limited) break;
      if (status.processed % 10 === 0) {
        parentPort.postMessage(status);
        if ((await fs.stat(file)).size > MAX_DB_BYTES) { status.limited = true; break; }
      }
    }
    if (!status.limited) for (const row of db.prepare("SELECT key,app FROM sources").all()) {
      if (completed.has(row.app) && !seen.has(row.key)) {
        erase.run(row.key); db.prepare("DELETE FROM sources WHERE key=?").run(row.key);
      }
    }
    await fs.chmod(file, 0o600);
    parentPort.postMessage({ ...status, running: false });
  } finally { db.close(); }
}
function createManager({ home = os.homedir(), env = process.env, root = path.join(home, ".aitool", "session-search") } = {}) {
  const settingsFile = path.join(root, "settings.json"), file = path.join(root, "session-index.db");
  const queries = new Set();
  let checkedVersion = false;
  let worker = null, progress = { running: false, processed: 0, total: 0, skipped: 0, limited: false };
  let lifecycle = Promise.resolve(), searchGeneration = 0;
  // Reserve starts before their first await. Disabling must finish terminating
  // every registered worker before another start can touch the deleted index.
  function serialize(operation) {
    const result = lifecycle.then(operation);
    lifecycle = result.catch(() => {});
    return result;
  }
  async function preferences() {
    try {
      const stat = await fs.lstat(settingsFile);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) return { enabled: false };
      return { enabled: JSON.parse(await fs.readFile(settingsFile, "utf8")).enabled === true };
    } catch { return { enabled: false }; }
  }
  async function status() {
    const prefs = await preferences();
    if (prefs.enabled && !checkedVersion && !worker) {
      checkedVersion = true;
      try {
        const stat = await fs.lstat(file);
        if (stat.isFile() && !stat.isSymbolicLink() && await require("./session-worker").run({ type: "indexVersion", file }) !== 2) { progress = { ...progress, running: true }; void serialize(refreshIndex).catch(() => { progress = { ...progress, running: false, error: "index-failed" }; }); }
      } catch { /* A missing index is built by enable/refresh. */ }
    }
    return { ...prefs, revision: revisionOf(prefs), ...progress, maxMessageCharacters: null, schemaVersion: 2 }; }
  async function refreshIndex() {
    if (!(await preferences()).enabled) throw Object.assign(new Error("Session content search is disabled"), { status: 409 });
    if (worker) return status();
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    const directory = await fs.lstat(root);
    if (!directory.isDirectory() || directory.isSymbolicLink()) throw new Error("Invalid index directory");
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Invalid index file");
    } catch (error) { if (error.code !== "ENOENT") throw error; const handle = await fs.open(file, "wx", 0o600); await handle.close(); }
    const instance = new Worker(__filename, { workerData: { home, env: { ...env }, file } });
    worker = instance; progress = { ...progress, running: true, processed: 0, total: 0, skipped: 0 };
    instance.on("message", value => { if (worker === instance) progress = value; });
    instance.on("error", () => { if (worker === instance) progress = { ...progress, running: false, error: "index-failed" }; });
    instance.on("exit", code => { if (worker === instance) { worker = null; progress = { ...progress, running: false, ...(code ? { error: "index-failed" } : {}) }; } });
    return status();
  }
  async function cancelIndex() {
    const instance = worker; worker = null;
    if (instance) await instance.terminate();
    progress = { ...progress, running: false };
    return status();
  }
  async function configure(enabled, expectedRevision) {
    if (typeof enabled !== "boolean") throw Object.assign(new Error("Invalid search setting"), { status: 400 });
    return serialize(() => withFileLock(settingsFile, async () => {
      if (expectedRevision !== revisionOf(await preferences())) throw Object.assign(new Error("Search settings changed; reload"), { status: 409 });
      if (!enabled) { searchGeneration++; checkedVersion = false; }
      await writeFileAtomic(settingsFile, JSON.stringify({ enabled }), { mode: 0o600 });
      if (enabled) return refreshIndex();
      await cancelIndex();
      await Promise.all([...queries].map(query => query.terminate()));
      for (const suffix of ["", "-wal", "-shm", "-journal"]) await fs.rm(file + suffix, { force: true });
      progress = { running: false, processed: 0, total: 0, skipped: 0, limited: false };
      return status();
    }));
  }
  async function search(query, apps = sessions.SESSION_APPS) {
    if (typeof query !== "string" || query.length > 256 || !query.trim()) return { hits: [], ...await status() };
    const needle = query.trim().toLowerCase(), hits = new Map();
    const pending = await serialize(async () => {
      if (!(await preferences()).enabled) return { empty: { hits: [], ...await status() } };
      if (!Array.isArray(apps) || apps.some(app => !sessions.SESSION_APPS.includes(app))) throw Object.assign(new Error("Invalid search app"), { status: 400 });
      try { const stat = await fs.lstat(file); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_DB_BYTES) return { empty: { hits: [], ...await status(), limited: true } }; } catch { return { empty: { hits: [], ...await status() } }; }
      if (queries.size >= 4) throw Object.assign(new Error("Search is busy"), { status: 503 });
      // Queue only registration, not the query itself, so cancel/disable can
      // terminate a running query immediately instead of waiting for its SQL.
      return { generation: searchGeneration, rows: new Promise((resolve, reject) => {
        const queryWorker = new Worker(__filename, { workerData: { query: needle, file, apps } });
        queries.add(queryWorker);
        const timer = setTimeout(() => { void queryWorker.terminate(); reject(new Error("Search timed out")); }, 10000);
        queryWorker.once("message", rows => { clearTimeout(timer); resolve(rows); });
        queryWorker.once("error", error => { clearTimeout(timer); reject(error); });
        queryWorker.once("exit", () => { queries.delete(queryWorker); clearTimeout(timer); reject(new Error("Search stopped before returning results")); });
      }) };
    });
    if (pending.empty) return pending.empty;
    try {
      let rows;
      try { rows = await pending.rows; } catch (error) {
        if (pending.generation !== searchGeneration || !(await preferences()).enabled) return { hits: [], ...await status() };
        throw error;
      }
      if (pending.generation !== searchGeneration || !(await preferences()).enabled) return { hits: [], ...await status() };
      for (const row of rows) {
        let hit = hits.get(row.key);
        if (!hit) {
          if (hits.size >= 200) continue;
          try {
            if (await sessions.sessionRevision({ app: row.app, sourcePath: row.path, home, env }) !== row.revision) continue;
            hit = { ...JSON.parse(row.metadata), appId: row.app, sourcePath: row.path, revision: row.revision, messageIndex: row.message, snippets: [], matchCount: 0, matchedMessages: new Set() };
            hits.set(row.key, hit);
          } catch { continue; }
        }
        if (hit.matchedMessages.has(row.message)) continue;
        hit.matchedMessages.add(row.message); hit.matchCount++;
        const at = row.text.toLowerCase().indexOf(needle), start = Math.max(0, at - 40);
        const snippet = row.text.slice(start, start + Math.max(180, needle.length));
        const highlights = []; let cursor = 0;
        while ((cursor = snippet.toLowerCase().indexOf(needle, cursor)) >= 0) { highlights.push({ start: cursor, end: cursor + needle.length }); cursor += needle.length; }
        if (hit.snippets.length < 3) hit.snippets.push({ text: snippet, messageIndex: row.message, offset: Number(row.offset || 0) + start, highlights });
        hit.snippet ||= snippet;
      }
      for (const hit of hits.values()) delete hit.matchedMessages;
      const snapshot = await status();
      return { hits: snapshot.enabled && pending.generation === searchGeneration ? [...hits.values()] : [], ...snapshot };
    } finally { /* Workers own and close the database handles. */ }
  }
  async function forget(app, source) {
    return serialize(async () => {
      await cancelIndex();
      if (!(await preferences()).enabled) return;
      try { await fs.access(file); } catch { return; }
      await new Promise((resolve, reject) => {
        const instance = new Worker(__filename, { workerData: { file, forget: keyOf(app, source) } });
        instance.once("message", resolve); instance.once("error", reject);
        instance.once("exit", code => { if (code) reject(new Error("Index cleanup failed")); });
      });
    });
  }
  return { status, configure, forget, refresh: () => serialize(refreshIndex), cancel: () => serialize(cancelIndex), search };
}
if (!isMainThread && workerData?.file) {
  if (workerData.forget) {
    const db = openDatabase(workerData.file);
    try {
      db.exec("BEGIN IMMEDIATE");
      db.prepare("DELETE FROM messages WHERE source=?").run(workerData.forget);
      db.prepare("DELETE FROM sources WHERE key=?").run(workerData.forget);
      db.exec("COMMIT"); parentPort.postMessage({ ok: true });
    } finally { db.close(); }
  } else if (workerData.query !== undefined) {
    const db = openDatabase(workerData.file, true), needle = workerData.query, apps = workerData.apps;
    try {
  const condition = [...needle].length >= 3 ? "messages MATCH ?" : "instr(lowerUnicode(messages.text),?)>0";
  const value = [...needle].length >= 3 ? '"' + needle.replace(/"/g, '""') + '"' : needle;
  const rows = db.prepare(`SELECT sources.*, messages.message, messages.offset, messages.text FROM messages JOIN sources ON messages.source=sources.key WHERE ${condition} AND sources.app IN (SELECT value FROM json_each(?)) LIMIT 2000`).all(value, JSON.stringify(apps));
      parentPort.postMessage(rows.map(row => {
        const at = row.text.toLowerCase().indexOf(needle), start = Math.max(0, at - 40);
        return { ...row, offset: Number(row.offset || 0) + start, text: row.text.slice(start, start + Math.max(180, needle.length)) };
      }));
    } finally { db.close(); }
  } else buildIndex(workerData).catch(() => { process.exitCode = 1; });
}
module.exports = { createManager, visibleText };
