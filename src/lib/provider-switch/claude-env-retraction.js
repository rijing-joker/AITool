"use strict";
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const { AsyncLocalStorage } = require("node:async_hooks");
const { withFileLock, writeFileAtomic } = require("../fs");
const paths = require("./paths"), environments = require("./config-environments");
const projectionLock = new AsyncLocalStorage(), nativeLock = new AsyncLocalStorage();
const timers = new Map(), retries = new Map(), activeRoots = new Set();
// A failed cleanup is retried after these delays (cc-switch f22d739b): Windows
// may refuse to replace settings.json for a while (os error 1175). Retries
// keep the original ownership evidence, including the native file revision.
const TTL_MS = 10000, RETRY_DELAYS_MS = [2000, 10000, 60000, 300000];
let timings = { ttlMs: TTL_MS, retryDelays: RETRY_DELAYS_MS };
const hash = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value ?? null)).digest("hex");
const text = value => JSON.stringify(value, null, 2) + "\n";
const journalFile = root => path.join(root, "claude-env-retractions.json");
const fileId = file => hash(path.resolve(file));

function context() {
  const roots = Object.fromEntries(environments.apps.flatMap(app => environments.directory(app) ? [[app, environments.directory(app)]] : []));
  return { root: paths.providerSwitchRoot(), roots, file: paths.targetFiles("claude").find(file => file.id === "settings").path };
}
async function locked(action, ctx = context()) {
  if (projectionLock.getStore() === ctx.root) return action();
  return withFileLock(path.join(ctx.root, "claude.projection"), () => projectionLock.run(ctx.root, async () => {
    activeRoots.add(ctx.root);
    try { return await action(); } finally { activeRoots.delete(ctx.root); }
  }));
}
async function nativeLocked(file, action) {
  file = path.resolve(file);
  if (nativeLock.getStore() === file) return action();
  await fs.mkdir(path.dirname(file), { recursive: true });
  return require("./native-save-lock").withNativeSaveLock("claude", file, () => nativeLock.run(file, action));
}
async function snapshot(file) {
  const real = await fs.realpath(file).catch(error => { if (error.code === "ENOENT") return null; throw error; });
  if (!real) return { content: null, revision: null };
  const handle = await fs.open(file, "r");
  const revision = stat => [real, stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
  try {
    const before = await handle.stat({ bigint: true });
    if (before.size > 4n * 1024n * 1024n) throw new Error("Claude settings exceed the retraction limit");
    const content = await handle.readFile("utf8"), after = await handle.stat({ bigint: true });
    if (revision(before) !== revision(after) || revision(await fs.stat(file, { bigint: true })) !== revision(after) || await fs.realpath(file) !== real) throw new Error("Claude settings changed while reading");
    return { content, revision: revision(after) };
  } finally { await handle.close(); }
}
async function readJournal(ctx) {
  const file = journalFile(ctx.root);
  await require("./agy-fs").privateFile(file);
  const stat = await fs.lstat(file).catch(error => { if (error.code === "ENOENT") return null; throw error; });
  if (!stat) return { version: 1, entries: {} };
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256 * 1024) throw new Error("Invalid Claude retraction journal");
  const doc = JSON.parse(await fs.readFile(file, "utf8"));
  if (doc.version !== 1 || !doc.entries || typeof doc.entries !== "object" || Array.isArray(doc.entries) || Object.keys(doc.entries).length > 32) throw new Error("Invalid Claude retraction journal");
  return doc;
}
async function saveJournal(ctx, doc) {
  const raw = text(doc);
  if (Buffer.byteLength(raw) > 256 * 1024) throw new Error("Claude retraction journal is too large");
  await writeFileAtomic(journalFile(ctx.root), raw, { mode: 0o600 });
}
async function readReceipt(ctx) {
  const file = path.join(ctx.root, "projection-receipts.json");
  const raw = await fs.readFile(file, "utf8").catch(error => {
    if (error.code === "ENOENT") return "{}";
    throw error;
  });
  return JSON.parse(raw)?.claude ?? null;
}
function validEntry(entry, ctx) {
  return entry && entry.file === ctx.file && entry.root === ctx.root && hash(entry.roots) === hash(ctx.roots)
    && typeof entry.generation === "string" && /^[a-f0-9-]{36}$/.test(entry.generation)
    && Array.isArray(entry.keys) && entry.keys.length <= HOT_FIELDS.size && new Set(entry.keys).size === entry.keys.length && entry.keys.every(key => HOT_FIELDS.has(key))
    && [entry.blankHash, entry.settledHash].every(value => /^[a-f0-9]{64}$/.test(value))
    && Number.isSafeInteger(entry.writtenAt) && entry.writtenAt > 0 && entry.writtenAt <= Date.now() + 60000;
}
function stopTimer(ctx) {
  const key = ctx.root + "\0" + ctx.file;
  clearTimeout(timers.get(key)); timers.delete(key);
}
async function cancel(file, reason = "new-write") {
  const ctx = context(); if (file !== ctx.file) return;
  return locked(async () => {
    stopTimer(ctx); const doc = await readJournal(ctx), entry = doc.entries[fileId(file)];
    if (!entry || !["prepared", "fileApplied", "committed", "failed"].includes(entry.phase)) return;
    retries.delete(entry.generation);
    entry.phase = "canceled"; entry.reason = reason; await saveJournal(ctx, doc);
  }, ctx);
}

// Prepare before an account-switch journal captures the exact projected bytes.
// The durable intent contains hashes and field names, never token values.
async function preparePlan(plan) {
  const spec = plan.claudeTransition; if (!spec) return;
  const ctx = context(), write = plan.writes.find(write => write.file.id === "settings");
  return locked(() => nativeLocked(ctx.file, async () => {
    const current = await snapshot(ctx.file);
    if (current.content !== write.before) throw new Error("Claude settings changed; reload before switching");
    const doc = await readJournal(ctx), id = fileId(ctx.file), prior = doc.entries[id];
    stopTimer(ctx); retries.delete(prior?.generation);
    const settled = JSON.parse(write.content), live = JSON.parse(current.content || "{}");
    let priorOwned = validEntry(prior, ctx) && prior.phase === "committed" && current.revision === prior.revision && hash(current.content || "") === prior.blankHash;
    if (priorOwned) {
      const state = await require("./store").listProviders("claude"), provider = state.providers.find(row => row.id === state.current) || null;
      const receipt = await readReceipt(ctx);
      priorOwned = (state.current || null) === prior.targetId && hash(provider) === prior.providerHash && hash(receipt) === prior.receiptHash;
    }
    const inherited = priorOwned
      ? prior.keys.filter(key => !hasOwn(spec.targetEnv, key) && settled.env?.[key] === "") : [];
    for (const key of inherited) delete settled.env[key];
    if (settled.env && !Object.keys(settled.env).length) delete settled.env;
    const stage = stageOwnedRetractions({ ...spec, liveEnv: live.env || {}, nextEnv: settled.env || {} });
    const keys = [...new Set([...stage.keys, ...inherited])];
    const immediate = { ...settled };
    if (Object.keys(stage.immediate).length || keys.length) immediate.env = { ...stage.immediate, ...Object.fromEntries(inherited.map(key => [key, ""])) };
    write.content = text(immediate); spec.restartKeys = stage.restartKeys; spec.keys = keys;
    if (!keys.length) {
      if (prior) { prior.phase = "canceled"; prior.reason = "superseded"; await saveJournal(ctx, doc); }
      return;
    }
    const entry = { root: ctx.root, roots: ctx.roots, file: ctx.file, generation: crypto.randomUUID(), phase: "prepared", keys,
      writtenAt: Date.now(), beforeHash: hash(current.content || ""), blankHash: hash(write.content), settledHash: hash(text(settled)),
      targetId: spec.targetId, targetConfigHash: spec.targetConfigHash };
    if (!doc.entries[id] && Object.keys(doc.entries).length === 32) throw new Error("Claude retraction journal limit reached");
    doc.entries[id] = entry; await saveJournal(ctx, doc); write.claudeIntent = entry.generation;
  }), ctx);
}
async function wrote(file, generation) {
  if (!generation) return;
  const ctx = context(), doc = await readJournal(ctx), entry = doc.entries[fileId(file)];
  if (!validEntry(entry, ctx) || entry.generation !== generation) throw new Error("Claude retraction intent changed");
  const current = await snapshot(file);
  if (hash(current.content || "") !== entry.blankHash) throw new Error("Claude settings changed after projection");
  entry.phase = "fileApplied"; entry.writtenAt = Date.now(); entry.revision = current.revision; await saveJournal(ctx, doc);
}
async function commit(provider) {
  const ctx = context();
  return locked(async () => {
    const doc = await readJournal(ctx), entry = doc.entries[fileId(ctx.file)];
    if (!entry || !["prepared", "fileApplied"].includes(entry.phase)) return;
    if (!validEntry(entry, ctx)) throw new Error("Invalid Claude retraction intent");
    const state = await require("./store").listProviders("claude");
    if ((state.current || null) !== entry.targetId || (provider?.id || null) !== entry.targetId || hash(provider?.settingsConfig || {}) !== entry.targetConfigHash) return;
    const current = await snapshot(ctx.file);
    if (hash(current.content || "") !== entry.blankHash) return;
    const receipt = await readReceipt(ctx);
    if (provider && receipt?.providerId !== entry.targetId) return;
    entry.phase = "committed"; entry.revision = current.revision; entry.providerHash = hash(provider || null); entry.receiptHash = hash(receipt);
    await saveJournal(ctx, doc); schedule(ctx, entry);
  }, ctx);
}
// Timers outlive the operation that scheduled them. Its async-local lock
// markers cannot authorize a later cleanup to skip taking the locks again.
function schedule(ctx, entry, delay) {
  stopTimer(ctx); const key = ctx.root + "\0" + ctx.file;
  const retry = delay !== undefined;
  const timer = setTimeout(() => {
    timers.delete(key);
    const run = projectionLock.exit(() => nativeLock.exit(() =>
      retry ? resume({ generation: entry.generation }) : cleanup(ctx, entry.generation)));
    // An expired TTL can fire again while resume() is releasing its lock.
    // The timer map alone cannot tell whether this generation is finished.
    run.then(result => { if (result?.state !== "waiting") retries.delete(entry.generation); }, () => {
      if (retry && !timers.has(key)) retryLater(ctx, entry);
    });
  }, retry ? delay : Math.max(0, Math.min(timings.ttlMs, entry.writtenAt + timings.ttlMs - Date.now())));
  timer.unref?.(); timers.set(key, timer);
}
function retryLater(ctx, entry) {
  const attempts = retries.get(entry.generation) || 0;
  if (attempts >= timings.retryDelays.length) { retries.delete(entry.generation); return; }
  retries.set(entry.generation, attempts + 1);
  schedule(ctx, entry, timings.retryDelays[attempts]);
}
function ownershipConflict(entry, state, provider, receipt, current) {
  if ((state.current || null) !== entry.targetId || hash(provider) !== entry.providerHash) return "provider-changed";
  if (hash(receipt) !== entry.receiptHash) return "receipt-changed";
  if (current.revision !== entry.revision || hash(current.content || "") !== entry.blankHash) return "file-changed";
  return null;
}
async function cleanup(ctx, generation, now = Date.now()) {
  // A revoked directory selection must not recreate or lock its old native
  // directory. Selection also invalidates the durable intent below.
  if (hash(await environments.read()) !== hash(ctx.roots)) return { state: "scope-changed" };
  const active = environments.run(ctx.roots, context);
  if (active.root !== ctx.root || active.file !== ctx.file) return { state: "scope-changed" };
  const parent = await fs.stat(path.dirname(ctx.file)).catch(error => { if (error.code === "ENOENT") return null; throw error; });
  if (!parent?.isDirectory()) return { state: "file-changed" };
  return environments.run(ctx.roots, () => locked(async () => {
    try { return await nativeLocked(ctx.file, async () => {
    const doc = await readJournal(ctx), entry = doc.entries[fileId(ctx.file)];
    if (!validEntry(entry, ctx) || entry.generation !== generation || entry.phase !== "committed") return { state: "superseded" };
    if (now < entry.writtenAt + timings.ttlMs) { schedule(ctx, entry); return { state: "waiting" }; }
    const scopeChanged = hash(await environments.read()) !== hash(ctx.roots);
    const state = await require("./store").listProviders("claude"), provider = state.providers.find(row => row.id === state.current) || null;
    const receipt = await readReceipt(ctx);
    const current = await snapshot(ctx.file);
    const reason = scopeChanged ? "scope-changed" : ownershipConflict(entry, state, provider, receipt, current);
    if (reason) { entry.phase = "canceled"; entry.reason = reason; await saveJournal(ctx, doc); return { state: "canceled", reason }; }
    const next = JSON.parse(current.content);
    for (const key of entry.keys) { if (next.env?.[key] !== "") throw new Error("Claude retraction value changed"); delete next.env[key]; }
    if (next.env && !Object.keys(next.env).length) delete next.env;
    const content = text(next);
    if (hash(content) !== entry.settledHash) throw new Error("Claude retraction no longer matches its projection");
    try {
      await require("./claude-account-runtime").assertLocks();
      await writeFileAtomic(ctx.file, content, { followSymlinks: true, expectedContent: current.content, mode: 0o600 });
      if (provider) await require("./diagnostics").record("claude", provider, [{ file: { id: "settings", path: ctx.file }, content }]);
      entry.phase = "settled"; await saveJournal(ctx, doc); return { state: "settled" };
    } catch (error) { entry.phase = "failed"; entry.reason = "cleanup-failed"; await saveJournal(ctx, doc); throw error; }
    }); } catch (error) {
      // Lock acquisition and validation can fail before the atomic write.
      // Keep the current generation reviewable instead of silently leaving
      // its status at "updating", and retry later in case the file was busy.
      const doc = await readJournal(ctx), entry = doc.entries[fileId(ctx.file)];
      if (validEntry(entry, ctx) && entry.generation === generation) {
        if (entry.phase === "committed") { entry.phase = "failed"; entry.reason = "cleanup-failed"; await saveJournal(ctx, doc); }
        // Blank values are harmless but stay visible until the next write or startup.
        if (entry.phase === "failed") retryLater(ctx, entry);
      }
      throw error;
    }
  }, ctx));
}
async function resume({ generation } = {}) {
  return environments.withSelected(() => locked(async () => {
    const ctx = context(), doc = await readJournal(ctx), entry = doc.entries[fileId(ctx.file)];
    if (!entry || !validEntry(entry, ctx) || !["prepared", "fileApplied", "committed", "failed"].includes(entry.phase)) return;
    // A scheduled retry only revisits its own failed intent.
    if (generation !== undefined && (entry.generation !== generation || entry.phase !== "failed")) return;
    const state = await require("./store").listProviders("claude");
    const provider = state.providers.find(row => row.id === state.current) || null;
    const current = await snapshot(ctx.file);
    // A crash may follow the atomic cleanup write but precede its receipt or
    // journal update. Repair only our bookkeeping for the exact settled bytes.
    if (hash(current.content || "") === entry.settledHash && (state.current || null) === entry.targetId && hash(provider?.settingsConfig || {}) === entry.targetConfigHash) {
      if (provider) await require("./diagnostics").record("claude", provider, [{ file: { id: "settings", path: ctx.file }, content: current.content }]);
      entry.phase = "settled"; await saveJournal(ctx, doc); return;
    }
    if (entry.phase === "failed") {
      // commit() captures new revisions. A retry may only reuse the ones
      // recorded at the successful switch, even after a byte-identical save.
      const reason = ownershipConflict(entry, state, provider, await readReceipt(ctx), current);
      if (reason) {
        entry.phase = "canceled"; entry.reason = reason;
        await saveJournal(ctx, doc); return;
      }
      entry.phase = "committed"; delete entry.reason;
      await saveJournal(ctx, doc);
    }
    if (entry.phase === "committed") { schedule(ctx, entry); return { state: "waiting" }; }
    if (entry.phase === "prepared" && hash(current.content || "") === entry.beforeHash) {
      entry.phase = "canceled"; entry.reason = "not-applied"; await saveJournal(ctx, doc); return;
    }
    await commit(provider);
  }));
}
async function status() {
  const ctx = context(), doc = await readJournal(ctx), entry = doc.entries[fileId(ctx.file)];
  if (!entry) return null;
  if (!validEntry(entry, ctx)) return { state: "needsReview" };
  if (["prepared", "fileApplied"].includes(entry.phase) && activeRoots.has(ctx.root)) return { state: "updating" };
  if (["prepared", "fileApplied", "failed"].includes(entry.phase) || entry.phase === "canceled" && ["file-changed", "provider-changed", "receipt-changed", "scope-changed"].includes(entry.reason)) return { state: "needsReview" };
  return entry.phase === "committed" ? { state: "updating" } : null;
}
process.once("exit", () => { for (const timer of timers.values()) clearTimeout(timer); timers.clear(); });

// Native reload evidence: scripts/acceptance/claude-env-hot-reload.cjs,
// Claude Code 2.1.302/2.1.318 user settings and 2.1.318 interactive mode.
// ANTHROPIC_MODEL is selected at startup, so blanking it cannot switch an
// already selected explicit model. Only these observed hot fields may retract.
const HOT_FIELDS = new Set([
  "ANTHROPIC_BASE_URL", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_CUSTOM_HEADERS",
  "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_DEFAULT_HAIKU_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL",
]);
const hasOwn = (value, key) => Object.hasOwn(value || {}, key);

function stageOwnedRetractions({ prevEnv = {}, targetEnv = {}, liveEnv = {}, nextEnv = {} }) {
  const settled = { ...nextEnv }, immediate = { ...nextEnv }, keys = [];
  for (const key of HOT_FIELDS) {
    if (!hasOwn(prevEnv, key) || hasOwn(targetEnv, key)) continue;
    const previous = prevEnv[key];
    // An explicit pre-existing empty/blank value is user data, never one of
    // our temporary tombstones. Outside edits revoke previous ownership.
    if (typeof previous !== "string" || !previous.trim() || liveEnv[key] !== previous || hasOwn(settled, key)) continue;
    immediate[key] = ""; keys.push(key);
  }
  const restartKeys = ["ANTHROPIC_MODEL"].filter(key => liveEnv[key] !== settled[key] &&
    (hasOwn(targetEnv, key) || hasOwn(prevEnv, key) && liveEnv[key] === prevEnv[key]));
  return { immediate, settled, keys, restartKeys };
}

module.exports = { HOT_FIELDS: Object.freeze([...HOT_FIELDS]), stageOwnedRetractions, hash, locked, nativeLocked, preparePlan, wrote, commit, cancel, resume, status,
  transition: plan => plan.claudeTransition ? { keys: plan.claudeTransition.keys || [], restartKeys: plan.claudeTransition.restartKeys || [] } : undefined,
  __test: { context, readJournal, cleanup, stopTimer, timings: value => { const previous = timings; timings = { ...timings, ...value }; return previous; } } };
