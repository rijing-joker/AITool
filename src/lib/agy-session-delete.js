"use strict";
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto"), os = require("node:os");
const index = require("./agy-summary-index"), durable = require("./native-recovery-file");
const { privateDirectory } = require("./provider-switch/agy-fs");
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = code => Object.assign(new Error(code), { code, status: 409 });
const inside = (file, root) => { const rel = path.relative(root, file); return !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep); };
const ident = name => { if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) throw fail("AGY_DELETE_UNKNOWN_SCHEMA"); return `"${name}"`; };
async function readIndex(file) { try { return await durable.read(file, 64 * 1024 * 1024); } catch (error) { if (error.code === "ENOENT") return null; throw error; } }
function indexMatches(bytes, manifest, after = false) { return (bytes !== null) === manifest.indexPresent && hash(bytes || Buffer.alloc(0)) === (after ? manifest.indexAfter : manifest.indexBefore); }
function requireRawSummary(row) {
  if (!(row?.raw_summary instanceof Uint8Array)) throw fail("AGY_DELETE_UNKNOWN_SCHEMA");
  index.validateSummary(Buffer.from(row.raw_summary));
}

async function context(options) {
  const sessions = require("./sessions"), home = sessions.resolveHome(options);
  const sourceEnv = options.env || process.env, env = Object.fromEntries(["GEMINI_HOME", "TOKENTRACKER_ANTIGRAVITY_HOME", "TOKENTRACKER_T3_HOME"].filter(key => sourceEnv[key] !== undefined).map(key => [key, sourceEnv[key]]));
  const source = options.sourcePath, root = require("./antigravity-discovery").transcriptRoot(source || "");
  if (!root || !index.uuid.test(options.sessionId) || path.relative(root, source).split(path.sep)[1] !== options.sessionId) throw fail("AGY_DELETE_IDENTITY");
  const discovery = await require("./antigravity-discovery").discoverRoots({ home, env });
  const known = discovery.roots.find(row => row.aliases.includes(root) || row.realpath === root);
  if (!known || known.readOnly || !["native-cli", "managed-cli"].includes(known.kind) || !known.readable) throw fail("AGY_DELETE_NATIVE_ONLY");
  const physical = await fs.realpath(root);
  if (physical !== root || (await fs.lstat(root)).isSymbolicLink()) throw fail("AGY_DELETE_PATH_CHANGED");
  const brain = path.join(root, "brain", options.sessionId), presence = path.join(root, "presence", options.sessionId + ".lock");
  // Same filesystem as the native files: each removal can be an atomic rename.
  return { root, home, env, scopeRevision: hash(JSON.stringify([known.kind, known.scope, known.aliases, known.realpath])), brain, source, id: options.sessionId, presence, indexFile: path.join(root, "jetbox_summaries_proto.pb"), summaryFile: path.join(root, "conversation_summaries.db"), journalRoot: path.join(root, ".aitool-delete-recovery") };
}
function candidates(ctx) {
  return [ctx.brain, ...["", "-wal", "-shm", "-journal"].map(suffix => path.join(ctx.root, "conversations", ctx.id + ".db") + suffix), path.join(ctx.root, "annotations", ctx.id + ".pbtxt")];
}
async function snapshot(ctx) {
  const entries = []; let total = 0;
  async function walk(file) {
    if (entries.length >= 4096 || !inside(file, ctx.root)) throw fail("AGY_DELETE_LIMIT");
    let s; try { s = await fs.lstat(file); } catch (error) { if (error.code === "ENOENT") { entries.push({ file, missing: true }); return; } throw error; }
    if (s.isSymbolicLink() || !s.isFile() && !s.isDirectory()) throw fail("AGY_DELETE_PATH_CHANGED");
    if (await fs.realpath(file) !== file) throw fail("AGY_DELETE_PATH_CHANGED");
    const entry = { file, directory: s.isDirectory(), dev: s.dev, ino: s.ino, mode: s.mode, size: s.size, mtime: s.mtimeMs, ctime: s.ctimeMs }; entries.push(entry);
    if (s.isDirectory()) { for (const name of (await fs.readdir(file)).sort()) await walk(path.join(file, name)); }
    else {
      total += s.size; if (s.size > 64 * 1024 * 1024 || total > 128 * 1024 * 1024) throw fail("AGY_DELETE_LIMIT");
      const bytes = await durable.read(file, s.size); entry.digest = hash(bytes);
      const after = await fs.lstat(file); if (after.ino !== s.ino || after.size !== s.size || after.mtimeMs !== s.mtimeMs || after.ctimeMs !== s.ctimeMs) throw fail("AGY_DELETE_CHANGED");
    }
  }
  // Whole selected brain tree and every shared index companion affect consent.
  for (const file of [ctx.root, path.join(ctx.root, "brain"), path.join(ctx.root, "conversations"), path.join(ctx.root, "annotations"), path.dirname(ctx.presence)]) {
    let s; try { s = await fs.lstat(file); } catch (error) { if (error.code === "ENOENT") { entries.push({ file, missing: true }); continue; } throw error; }
    if (!s.isDirectory() || s.isSymbolicLink() || await fs.realpath(file) !== file) throw fail("AGY_DELETE_PATH_CHANGED");
    entries.push({ file, directory: true, dev: s.dev, ino: s.ino, mode: s.mode });
  }
  for (const file of [...candidates(ctx), ctx.indexFile, ...["", "-wal", "-shm", "-journal"].map(suffix => ctx.summaryFile + suffix), ctx.presence]) await walk(file);
  if (!(await fs.stat(ctx.source)).isFile()) throw fail("AGY_DELETE_IDENTITY");
  return { revision: hash(JSON.stringify([ctx.root, ctx.scopeRevision, ctx.id, entries])), entries, bytes: total };
}
function schema(db) {
  const table = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='conversation_summaries'").get();
  const columns = db.prepare("PRAGMA table_info(conversation_summaries)").all();
  if (!table || columns.length > 64 || columns.filter(row => row.pk).length !== 1 || !columns.some(row => row.name === "conversation_id" && row.pk === 1) || columns.some(row => !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(row.name))) throw fail("AGY_DELETE_UNKNOWN_SCHEMA");
  const triggers = db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND tbl_name='conversation_summaries' LIMIT 1").get();
  if (triggers || db.prepare("PRAGMA foreign_key_list(conversation_summaries)").all().length) throw fail("AGY_DELETE_UNKNOWN_SCHEMA");
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
  if (tables.length > 64) throw fail("AGY_DELETE_UNKNOWN_SCHEMA");
  for (const { name } of tables) if (db.prepare(`PRAGMA foreign_key_list(${ident(name)})`).all().some(row => row.table === "conversation_summaries")) throw fail("AGY_DELETE_UNKNOWN_SCHEMA");
  return { sql: table.sql, columns: columns.map(row => row.name) };
}
async function inspect(ctx) {
  const before = await snapshot(ctx);
  const nativeIndex = await readIndex(ctx.indexFile), removed = nativeIndex === null ? { removed: 0 } : index.remove(nativeIndex, ctx.id);
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-agy-summary-"));
  const copy = path.join(temporary, "summary.db");
  let db;
  try {
    // Schema/identity checks must not write read marks into the native SHM.
    await fs.copyFile(ctx.summaryFile, copy);
    if (before.entries.some(row => row.file === ctx.summaryFile + "-wal" && !row.missing)) await fs.copyFile(ctx.summaryFile + "-wal", copy + "-wal");
    db = new (require("node:sqlite").DatabaseSync)(copy, { readOnly: true });
    schema(db);
    const row = db.prepare("SELECT * FROM conversation_summaries WHERE conversation_id=?").get(ctx.id);
    if (!row) throw fail("AGY_DELETE_IDENTITY");
    // Current CLI stores the native summary BLOB in SQLite and may have no
    // legacy protobuf file. The SQL primary key supplies the identity; all
    // nested native trajectory/root/parent values remain references.
    if (nativeIndex === null) requireRawSummary(row);
  } finally { db?.close(); await fs.rm(temporary, { recursive: true, force: true }); }
  if ((await snapshot(ctx)).revision !== before.revision) throw fail("AGY_DELETE_CHANGED");
  return { ...before, removedIndexEntries: removed.removed };
}
async function saveJournal(dir, manifest) { await durable.write(path.join(dir, "manifest.json"), JSON.stringify(manifest) + "\n"); }
async function privateJournal(directory) {
  const s = await fs.lstat(directory);
  if (!s.isDirectory() || s.isSymbolicLink() || (s.mode & 0o077) || process.getuid && s.uid !== process.getuid() || await fs.realpath(directory) !== directory) throw fail("AGY_DELETE_RECOVERY_INVALID");
}
async function readManifest(dir) {
  await privateJournal(path.dirname(dir)); await privateJournal(dir);
  const bytes = await durable.read(path.join(dir, "manifest.json"), 4 * 1024 * 1024, { private: true });
  let manifest; try { manifest = JSON.parse(bytes); } catch { throw fail("AGY_DELETE_RECOVERY_INVALID"); }
  return { bytes, manifest };
}
function validateHeader(row, root, name) {
  if (row?.version !== 1 || row.recoveryId !== name || row.root !== root || !index.uuid.test(row.id) || typeof row.source !== "string" || row.source !== path.join(root, "brain", row.id, ".system_generated", "logs", path.basename(row.source)) || !/^transcript(?:_full)?\.jsonl$/.test(path.basename(row.source)) || !["prepared", "index", "committed", "complete", "restored"].includes(row.phase)) throw fail("AGY_DELETE_RECOVERY_INVALID");
}
async function discardCompleted(dir) {
  // Cleanup is outside the transaction. A partial removal cannot turn a
  // committed deletion/restoration into an attempted rollback.
  try {
    const garbage = path.join(path.dirname(dir), ".completed-" + path.basename(dir));
    await fs.rename(dir, garbage); await durable.syncDirectory(path.dirname(dir));
    await fs.rm(garbage, { recursive: true });
  } catch { /* Durable complete/restored intent remains authoritative. */ }
}
const encodeRow = row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value instanceof Uint8Array ? { blob: Buffer.from(value).toString("base64") } : typeof value === "bigint" ? { integer: value.toString() } : value]));
const decodeRow = row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value && typeof value === "object" ? value.blob !== undefined ? Buffer.from(value.blob, "base64") : BigInt(value.integer) : value]));
async function pending(ctx) {
  try { const names = await fs.readdir(ctx.journalRoot); if (names.length > 128) throw fail("AGY_DELETE_LIMIT"); for (const name of names) {
    if (!index.uuid.test(name)) continue;
    const { bytes, manifest: row } = await readManifest(path.join(ctx.journalRoot, name));
    validateHeader(row, ctx.root, name);
    if (row.root === ctx.root && row.phase !== "complete" && row.phase !== "restored") {
      const error = fail("AGY_DELETE_RECOVERY_REQUIRED"); error.recovery = { id: name, revision: hash(bytes), sourcePath: row.source, sessionId: row.id }; throw error;
    }
  } } catch (error) { if (error.code !== "ENOENT") throw error; }
}
async function execute(ctx, revision, { fault } = {}) {
  await privateDirectory(ctx.journalRoot, ctx.journalRoot);
  await pending(ctx);
  const before = await inspect(ctx); if (before.revision !== revision) throw fail("AGY_DELETE_CHANGED");
  const stableDuringWrite = snapshot => hash(JSON.stringify(snapshot.entries.map(row => {
    // SQLite's own connection changes volatile read marks without changing
    // file timestamps. Consent still includes the complete native SHM hash;
    // while BEGIN IMMEDIATE is held, DB/WAL hashes plus SHM physical identity
    // establish the data version independently of our own read-mark writes.
    const original = before.entries.find(entry => entry.file === row.file);
    if (original?.missing && row.file === ctx.summaryFile + "-wal" && !row.missing && !row.directory && [0,32].includes(row.size)) return original;
    if (row.file !== ctx.summaryFile + "-shm") return row;
    if (original?.missing && !row.missing && !row.directory && row.size > 0 && row.size % 32768 === 0 && row.size <= 1024 * 1024) return original;
    const { digest, mtime, ctime, ...stamp } = row; return stamp;
  })));
  const authority = before.entries.filter(row => row.directory && !row.missing && !inside(row.file, ctx.brain) || row.file === ctx.presence || row.file === ctx.summaryFile);
  const assertAuthority = async () => {
    if ((await context({ home: ctx.home, env: ctx.env, sessionId: ctx.id, sourcePath: ctx.source })).scopeRevision !== ctx.scopeRevision) throw fail("AGY_DELETE_PATH_CHANGED");
    for (const row of authority) {
      const s = await fs.lstat(row.file);
      if (s.isSymbolicLink() || s.dev !== row.dev || s.ino !== row.ino || await fs.realpath(row.file) !== row.file) throw fail("AGY_DELETE_PATH_CHANGED");
    }
  };
  const { DatabaseSync } = require("node:sqlite"), db = new DatabaseSync(ctx.summaryFile);
  let dir, manifest, committed = false;
  try {
    db.exec("PRAGMA busy_timeout=2000; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE");
    // A native writer between preview and the SQLite lock cannot be overwritten.
    if (stableDuringWrite(await snapshot(ctx)) !== stableDuringWrite(before)) throw fail("AGY_DELETE_CHANGED");
    const format = schema(db), row = db.prepare("SELECT * FROM conversation_summaries WHERE conversation_id=?").get(ctx.id);
    if (!row) throw fail("AGY_DELETE_IDENTITY");
    const originalIndex = await readIndex(ctx.indexFile), replacement = originalIndex === null ? null : index.remove(originalIndex, ctx.id).bytes;
    if (originalIndex === null) requireRawSummary(row);
    const recoveryId = crypto.randomUUID(); dir = path.join(ctx.journalRoot, recoveryId);
    await privateDirectory(ctx.journalRoot, ctx.journalRoot); await privateDirectory(dir, ctx.journalRoot);
    await durable.syncDirectory(ctx.root); await durable.syncDirectory(ctx.journalRoot);
    const backups = candidates(ctx).filter(file => before.entries.some(entry => entry.file === file && !entry.missing));
    for (const [i, file] of backups.entries()) {
      const destination = path.join(dir, "item-" + i); await fs.cp(file, destination, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
      for (const entry of before.entries.filter(entry => !entry.directory && !entry.missing && (entry.file === file || inside(entry.file, file)))) {
        const saved = path.join(destination, path.relative(file, entry.file));
        if (await fs.realpath(saved) !== saved) throw fail("AGY_DELETE_PATH_CHANGED");
        const handle = await fs.open(saved, require("node:fs").constants.O_RDONLY | require("node:fs").constants.O_NOFOLLOW); try { await handle.sync(); } finally { await handle.close(); }
        if (hash(await durable.read(saved, entry.size)) !== entry.digest) throw fail("AGY_DELETE_CHANGED");
      }
      for (const entry of before.entries.filter(entry => entry.directory && !entry.missing && (entry.file === file || inside(entry.file, file))).sort((a, b) => b.file.length - a.file.length)) {
        const saved = path.join(destination, path.relative(file, entry.file));
        if (await fs.realpath(saved) !== saved) throw fail("AGY_DELETE_PATH_CHANGED");
        await durable.syncDirectory(saved);
      }
    }
    await durable.write(path.join(dir, "index-before.pb"), originalIndex || Buffer.alloc(0));
    manifest = { version: 1, recoveryId, root: ctx.root, home: ctx.home, scopeRevision: ctx.scopeRevision, authority, id: ctx.id, source: ctx.source, phase: "prepared", format, row: encodeRow(row), indexPresent: originalIndex !== null, indexBefore: hash(originalIndex || Buffer.alloc(0)), indexAfter: hash(replacement || Buffer.alloc(0)), items: backups.map((file, i) => ({ file, backup: "item-" + i, moved: "original-" + i, removed: false, entries: before.entries.filter(entry => !entry.missing && (entry.file === file || inside(entry.file, file))) })), revision };
    if (Buffer.byteLength(JSON.stringify(manifest)) > 4 * 1024 * 1024) { manifest = null; throw fail("AGY_DELETE_LIMIT"); }
    await saveJournal(dir, manifest); await fault?.("prepared");
    if (stableDuringWrite(await snapshot(ctx)) !== stableDuringWrite(before)) throw fail("AGY_DELETE_CHANGED");
    for (const item of manifest.items) {
      // Persist each deletion's intent before removing its owned tree.
      await assertAuthority(); await require("./agy-session-occupancy").assertClosed(ctx); item.removed = true; await saveJournal(dir, manifest);
      await fs.rename(item.file, path.join(dir, item.moved)); await durable.syncDirectory(path.dirname(item.file)); await saveJournal(dir, manifest); await fault?.("file");
    }
    await assertAuthority();
    if (!indexMatches(await readIndex(ctx.indexFile), manifest)) throw fail("AGY_DELETE_CHANGED");
    if (replacement !== null) await durable.write(ctx.indexFile, replacement); manifest.phase = "index"; await saveJournal(dir, manifest); await fault?.("index");
    await assertAuthority();
    db.prepare("DELETE FROM conversation_summaries WHERE conversation_id=?").run(ctx.id); await fault?.("sql");
    await assertAuthority(); if (!indexMatches(await readIndex(ctx.indexFile), manifest, true)) throw fail("AGY_DELETE_CHANGED");
    db.exec("COMMIT"); committed = true; manifest.phase = "committed"; await saveJournal(dir, manifest); await fault?.("committed");
    manifest.phase = "complete"; await saveJournal(dir, manifest);
  } catch (error) {
    if (!committed) { try { db.exec("ROLLBACK"); } catch {} }
    if (manifest) {
      try { await assertAuthority(); await restore(ctx, dir, manifest, { db: committed ? null : db }); }
      catch {
        const bytes = (await readManifest(dir)).bytes;
        error.recovery = { id: manifest.recoveryId, revision: hash(bytes), sourcePath: ctx.source, sessionId: ctx.id };
        error.message = "AGY_DELETE_RECOVERY_REQUIRED";
      }
    } else if (dir) await fs.rm(dir, { recursive: true, force: true });
    throw error;
  } finally { db.close(); }
  await discardCompleted(dir); return { deleted: true };
}
async function restore(ctx, dir, manifest, { db: existing } = {}) {
  await privateJournal(ctx.journalRoot); await privateJournal(dir);
  validateHeader(manifest, ctx.root, path.basename(dir));
  if (manifest.version !== 1 || typeof manifest.indexPresent !== "boolean" || manifest.root !== ctx.root || manifest.id !== ctx.id || manifest.source !== ctx.source || path.basename(dir) !== manifest.recoveryId || !index.uuid.test(manifest.recoveryId) || !Array.isArray(manifest.items) || manifest.items.length > 6) throw fail("AGY_DELETE_RECOVERY_INVALID");
  if (![manifest.indexBefore, manifest.indexAfter, manifest.scopeRevision].every(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)) || !Array.isArray(manifest.authority) || manifest.authority.length > 7 || ![ctx.root, path.join(ctx.root, "brain"), path.dirname(ctx.presence), ctx.presence, ctx.summaryFile].every(file => manifest.authority.some(row => row.file === file))) throw fail("AGY_DELETE_RECOVERY_INVALID");
  const assertAuthority = async () => {
    const current = await context({ home: ctx.home, env: ctx.env, sessionId: ctx.id, sourcePath: ctx.source });
    if (current.scopeRevision !== manifest.scopeRevision) throw fail("AGY_DELETE_PATH_CHANGED");
    const allowed = [ctx.root, path.join(ctx.root, "brain"), path.join(ctx.root, "conversations"), path.join(ctx.root, "annotations"), path.dirname(ctx.presence), ctx.presence, ctx.summaryFile];
    for (const row of manifest.authority) {
      if (!allowed.includes(row.file) || row.missing) throw fail("AGY_DELETE_RECOVERY_INVALID");
      const s = await fs.lstat(row.file);
      if (s.isSymbolicLink() || s.dev !== row.dev || s.ino !== row.ino || await fs.realpath(row.file) !== row.file) throw fail("AGY_DELETE_PATH_CHANGED");
    }
    await require("./agy-session-occupancy").assertClosed(ctx);
  };
  await assertAuthority();
  const allowed = candidates(ctx);
  if (new Set(manifest.items.map(item => item.file)).size !== manifest.items.length) throw fail("AGY_DELETE_RECOVERY_INVALID");
  let total = 0, count = 0;
  for (const [i, item] of manifest.items.entries()) {
    if (!allowed.includes(item.file) || item.backup !== "item-" + i || item.moved !== "original-" + i || typeof item.removed !== "boolean" || !Array.isArray(item.entries) || !item.entries.length || !item.entries.some(row => row.file === item.file)) throw fail("AGY_DELETE_RECOVERY_INVALID");
    for (const entry of item.entries) {
      if (typeof entry.file !== "string" || !inside(entry.file, item.file) || typeof entry.directory !== "boolean" || !Number.isSafeInteger(entry.size) || entry.size < 0 || ++count > 4096) throw fail("AGY_DELETE_RECOVERY_INVALID");
      if (!entry.directory && (entry.size > 64 * 1024 * 1024 || (total += entry.size) > 128 * 1024 * 1024 || !/^[a-f0-9]{64}$/.test(entry.digest))) throw fail("AGY_DELETE_RECOVERY_INVALID");
    }
  }
  const beforeIndex = await durable.read(path.join(dir, "index-before.pb"), 64 * 1024 * 1024); if (hash(beforeIndex) !== manifest.indexBefore) throw fail("AGY_DELETE_RECOVERY_INVALID");
  const currentIndex = await readIndex(ctx.indexFile);
  if (manifest.phase !== "prepared" && !indexMatches(currentIndex, manifest) && !indexMatches(currentIndex, manifest, true)) throw fail("AGY_DELETE_RECOVERY_CONFLICT");
  const moved = [];
  async function matches(item, location) {
    if (!Array.isArray(item.entries) || item.entries.length > 4096 || !item.entries.length) throw fail("AGY_DELETE_RECOVERY_INVALID");
    for (const entry of item.entries) {
      if (!inside(entry.file, item.file)) throw fail("AGY_DELETE_RECOVERY_INVALID");
      const target = path.join(location, path.relative(item.file, entry.file)), s = await fs.lstat(target);
      if (s.isSymbolicLink() || !s.isFile() && !s.isDirectory() || s.isDirectory() !== entry.directory || await fs.realpath(target) !== target || !entry.directory && (s.size !== entry.size || hash(await durable.read(target, entry.size)) !== entry.digest)) throw fail("AGY_DELETE_RECOVERY_CONFLICT");
      if (s.isDirectory()) {
        const names = item.entries.filter(row => row.file !== entry.file && path.dirname(row.file) === entry.file).map(row => path.basename(row.file)).sort();
        if (JSON.stringify((await fs.readdir(target)).sort()) !== JSON.stringify(names)) throw fail("AGY_DELETE_RECOVERY_CONFLICT");
      }
    }
  }
  for (const item of manifest.items.filter(item => item.removed)) {
    await matches(item, path.join(dir, item.backup));
    try { await fs.lstat(path.join(dir, item.moved)); } catch (error) { if (error.code === "ENOENT") { await matches(item, item.file); continue; } throw error; }
    await matches(item, path.join(dir, item.moved));
    try { await fs.lstat(item.file); throw fail("AGY_DELETE_RECOVERY_CONFLICT"); } catch (error) { if (error.code !== "ENOENT") throw error; }
    // Parent symlinks or replacements never grant recovery write authority.
    if (await fs.realpath(path.dirname(item.file)) !== path.dirname(item.file)) throw fail("AGY_DELETE_PATH_CHANGED");
    moved.push(item);
  }
  const { DatabaseSync } = require("node:sqlite"), db = existing || new DatabaseSync(ctx.summaryFile);
  try {
    db.exec("PRAGMA busy_timeout=2000; PRAGMA synchronous=FULL; BEGIN IMMEDIATE");
    const format = schema(db); if (JSON.stringify(format) !== JSON.stringify(manifest.format)) throw fail("AGY_DELETE_RECOVERY_CONFLICT");
    if (!manifest.row || typeof manifest.row !== "object" || manifest.row.conversation_id !== ctx.id || JSON.stringify(Object.keys(manifest.row).sort()) !== JSON.stringify([...format.columns].sort())) throw fail("AGY_DELETE_RECOVERY_INVALID");
    for (const value of Object.values(manifest.row)) if (value !== null && !["string", "number"].includes(typeof value) && !(typeof value === "object" && (Object.keys(value).length === 1 && (typeof value.blob === "string" && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.blob) || typeof value.integer === "string" && /^-?\d{1,20}$/.test(value.integer))))) throw fail("AGY_DELETE_RECOVERY_INVALID");
    const old = db.prepare("SELECT * FROM conversation_summaries WHERE conversation_id=?").get(ctx.id), row = decodeRow(manifest.row);
    if (old && JSON.stringify(encodeRow(old)) !== JSON.stringify(manifest.row)) throw fail("AGY_DELETE_RECOVERY_CONFLICT");
    if (!old) db.prepare(`INSERT INTO conversation_summaries (${format.columns.map(ident).join(",")}) VALUES (${format.columns.map(() => "?").join(",")})`).run(...format.columns.map(key => row[key]));
    for (const item of moved) { await assertAuthority(); await fs.rename(path.join(dir, item.moved), item.file); await durable.syncDirectory(path.dirname(item.file)); }
    await assertAuthority();
    if (!indexMatches(await readIndex(ctx.indexFile), manifest) && !indexMatches(await readIndex(ctx.indexFile), manifest, true)) throw fail("AGY_DELETE_RECOVERY_CONFLICT");
    if (manifest.indexPresent && indexMatches(currentIndex, manifest, true) && !indexMatches(currentIndex, manifest)) await durable.write(ctx.indexFile, beforeIndex);
    db.exec("COMMIT");
    manifest.phase = "restored"; await saveJournal(dir, manifest);
  } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
  finally { if (!existing) db.close(); }
  await discardCompleted(dir);
}
async function recoveryList(options = {}) {
  const home = require("./sessions").resolveHome(options), discovery = await require("./antigravity-discovery").discoverRoots({ home, env: options.env });
  const records = [];
  for (const root of discovery.roots.filter(row => row.readable && !row.readOnly && ["native-cli", "managed-cli"].includes(row.kind))) {
    const directory = path.join(root.realpath, ".aitool-delete-recovery");
    let s; try { s = await fs.lstat(directory); } catch (error) { if (error.code === "ENOENT") continue; throw error; }
    await privateJournal(directory);
    const names = await fs.readdir(directory); if (names.length > 128) throw fail("AGY_DELETE_LIMIT");
    for (const name of names) {
      if (!index.uuid.test(name)) continue;
      const dir = path.join(directory, name), { bytes, manifest: row } = await readManifest(dir);
      validateHeader(row, root.realpath, name);
      if (["complete", "restored"].includes(row.phase)) continue;
      records.push({ app: "agy", sessionId: row.id, sourcePath: row.source, recoveryId: name, recoveryRevision: hash(bytes) });
      if (records.length > 128) throw fail("AGY_DELETE_LIMIT");
    }
  }
  return { records };
}
module.exports = { context, candidates, snapshot, inspect, execute, restore, recoveryList, readManifest, hash };
