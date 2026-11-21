"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { constants } = require("node:fs");
const { withFileLock, writeFileAtomic } = require("../fs");
const paths = require("./paths");
const environments = require("./config-environments");
const ollama = require("../ollama-cloud-quota");
const qianwen = require("../qianwen-plan");
const qianfan = require("../qianfan-plan");
const { createLogin } = require("./qianwen-login");
const fail = code => Object.assign(new Error(code), { code });
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const blank = () => ({ version: 1, accounts: [] });

function createService(options = {}) {
  const root = () => typeof options.root === "function" ? options.root() : options.root || paths.providerSwitchRoot();
  const file = () => path.join(root(), "cloud-plan-accounts.json");
  const scope = () => hash(root());
  const active = new Map(), cache = new Map();
  let connecting = 0;
  async function current(expected) {
    const selected = options.root ? root() : environments.run(await environments.read(), paths.providerSwitchRoot);
    if (selected !== expected) throw fail("CLOUD_PLAN_SCOPE_CHANGED");
  }
  async function boundary(target) {
    let parent = path.parse(target).root;
    for (const part of path.relative(parent, target).split(path.sep)) {
      parent = path.join(parent, part);
      const stat = await fs.lstat(parent).catch(error => { if (error.code === "ENOENT") return null; throw error; });
      if (stat?.isSymbolicLink() || stat && (parent === target ? !stat.isFile() : !stat.isDirectory())) throw fail("CLOUD_PLAN_PRIVATE_PATH");
    }
  }
  function validate(value) {
    if (!value || value.version !== 1 || !Array.isArray(value.accounts) || value.accounts.length > 32) throw fail("CLOUD_PLAN_STORE");
    const ids = new Set();
    for (const row of value.accounts) {
      if (!uuid.test(row.id) || ids.has(row.id) || !["ollama", "qianwen", "qianfan"].includes(row.kind) || typeof row.label !== "string" || !row.label.trim() || row.label.length > 120 || /[\x00-\x1f\x7f]/.test(row.label)) throw fail("CLOUD_PLAN_STORE");
      if (row.kind === "qianfan") {
        qianfan.cookie(row.credential);
        if (row.endedAt != null && (typeof row.endedAt !== "string" || !Number.isFinite(Date.parse(row.endedAt)))) throw fail("CLOUD_PLAN_STORE");
      } else if (typeof row.credential !== "string" || !row.credential || row.credential.length > 4096 || /[\s\x00-\x1f\x7f]/.test(row.credential)) throw fail("CLOUD_PLAN_CREDENTIAL");
      if (row.kind === "qianwen" && (row.expiresAt != null && (typeof row.expiresAt !== "string" || !Number.isFinite(Date.parse(row.expiresAt))) || ["email", "userId"].some(key => row[key] != null && (typeof row[key] !== "string" || row[key].length > 320 || /[\x00-\x1f\x7f]/.test(row[key]))))) throw fail("CLOUD_PLAN_STORE");
      ids.add(row.id);
    }
    return value;
  }
  async function load() {
    const target = file(), selectedRoot = root(); await boundary(target);
    const handle = await fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0)).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    let raw = null, identity = null;
    if (handle) try {
      const before = await handle.stat({ bigint: true });
      if (!before.isFile() || before.size > 512n * 1024n) throw fail("CLOUD_PLAN_STORE");
      const bytes = await handle.readFile();
      const after = await handle.stat({ bigint: true }); await boundary(target);
      const live = await fs.lstat(target, { bigint: true });
      if (bytes.length > 512 * 1024 || ["dev", "ino", "size", "mtimeNs", "ctimeNs"].some(key => before[key] !== after[key] || after[key] !== live[key])) throw fail("CLOUD_PLAN_STORE_CHANGED");
      raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      identity = [after.dev, after.ino, after.size, after.mtimeNs, after.ctimeNs].map(String);
    } finally { await handle.close(); }
    const state = raw === null ? blank() : validate(JSON.parse(raw));
    return { state, raw, root: selectedRoot, revision: hash(JSON.stringify([selectedRoot, identity, raw])), scope: hash(selectedRoot) };
  }
  const fingerprint = row => hash(JSON.stringify(row));
  function metadata(row) {
    const previous = cache.get(root() + "/" + row.id);
    const expired = row.kind === "qianwen" && Boolean(row.expiresAt && Date.parse(row.expiresAt) <= Date.now()) || row.kind === "qianfan" && Boolean(row.endedAt);
    return { id: row.id, kind: row.kind, label: row.label, revision: fingerprint(row), configured: true, ...(row.kind === "qianwen" ? { expiresAt: row.expiresAt || null, email: row.email || "", userId: row.userId || "", expired } : row.kind === "qianfan" ? { expired, endedAt: row.endedAt || null } : {}), ...(previous?.fingerprint === fingerprint(row) ? { lastResult: previous.result || undefined, queriedAt: previous.at, ...(previous.error || expired ? { lastError: expired ? "AUTH_EXPIRED" : previous.error, stale: true } : {}) } : expired ? { lastError: "AUTH_EXPIRED" } : {}) };
  }
  async function list() { const loaded = await load(); return { revision: loaded.revision, scope: loaded.scope, accounts: loaded.state.accounts.map(metadata) }; }
  async function locked(expected, expectedScope, action) {
    const selectedRoot = root(), target = file();
    if (expectedScope !== scope()) throw fail("CLOUD_PLAN_SCOPE_CHANGED");
    await current(selectedRoot);
    await boundary(target);
    await fs.mkdir(selectedRoot, { recursive: true, mode: 0o700 });
    await boundary(target);
    await fs.chmod(selectedRoot, 0o700);
    return withFileLock(target, async () => {
      await current(selectedRoot); const loaded = await load();
      if (expected !== loaded.revision) throw fail("CLOUD_PLAN_STORE_CHANGED");
      return action(loaded);
    });
  }
  async function write(loaded) {
    validate(loaded.state); await boundary(file()); await current(loaded.root);
    const text = JSON.stringify(loaded.state, null, 2) + "\n";
    if (Buffer.byteLength(text) > 512 * 1024) throw fail("CLOUD_PLAN_LIMIT");
    await writeFileAtomic(file(), text, { mode: 0o600, expectedContent: loaded.raw });
    await fs.chmod(file(), 0o600);
  }
  function cancel(id) { const key = root() + "/" + id; active.get(key)?.controller.abort(); cache.delete(key); login.cancelAccount(root(), id); }
  function queryRow(row, signal) {
    if (row.kind === "qianfan") return (options.qianfanQuery || qianfan.query)({ consoleCookie: row.credential, signal });
    return row.kind === "qianwen" ? (options.qianwenQuery || qianwen.query)({ accessToken: row.credential, expiresAt: row.expiresAt, signal }) : (options.query || ollama.query)({ apiKey: row.credential, signal });
  }
  async function saveRow(row, revision, expectedScope, signal) {
    return locked(revision, expectedScope, async loaded => {
      signal?.throwIfAborted();
      if (!loaded.state.accounts.some(value => value.id === row.id) && loaded.state.accounts.length >= 32) throw fail("CLOUD_PLAN_LIMIT");
      loaded.state.accounts = [...loaded.state.accounts.filter(value => value.id !== row.id), row];
      await write(loaded); cancel(row.id); return list();
    });
  }
  const login = createLogin({ load, current, start: options.loginStart, poll: options.loginPoll, save: async (input, result, initial, signal) => {
    const row = { id: input.id || crypto.randomUUID(), kind: "qianwen", label: input.label, credential: result.credential, expiresAt: result.expiresAt, email: result.email, userId: result.userId };
    validate({ version: 1, accounts: [row] });
    // Approval is the native credential grant; quota remains an explicit action.
    return saveRow(row, initial.revision, initial.scope, signal);
  } });
  async function connect(input, revision, expectedScope, signal) {
    if (connecting >= 2) throw fail("CLOUD_PLAN_LIMIT");
    connecting++;
    try {
    if (input.kind !== undefined && !["ollama", "qianwen", "qianfan"].includes(input.kind)) throw fail("CLOUD_PLAN_KIND");
    if (typeof input.label !== "string") throw fail("CLOUD_PLAN_LABEL");
    const initial = await load();
    if (revision !== initial.revision || expectedScope !== initial.scope) throw fail("CLOUD_PLAN_STORE_CHANGED");
    const old = input.id ? initial.state.accounts.find(row => row.id === input.id) : null;
    if (input.id && !old) throw fail("CLOUD_PLAN_NOT_FOUND");
    const kind = input.kind || old?.kind || "ollama";
    if (old && kind !== old.kind) throw fail("CLOUD_PLAN_KIND");
    const row = { ...(old || {}), id: old?.id || crypto.randomUUID(), kind, label: input.label?.trim(), credential: input.credential || old?.credential };
    if (kind === "qianwen" && input.credential) { row.expiresAt = null; row.email = ""; row.userId = ""; }
    if (kind === "qianfan") { row.credential = qianfan.cookie(row.credential); delete row.endedAt; }
    validate({ version: 1, accounts: [row] });
    const validation = await queryRow(row, signal);
    if (kind === "qianfan") row.credential = qianfan.cookie(validation.credential);
    signal?.throwIfAborted();
    return await saveRow(row, revision, expectedScope, signal);
    } finally { connecting--; }
  }
  async function remove(id, revision, expectedScope) {
    return locked(revision, expectedScope, async loaded => {
      if (!loaded.state.accounts.some(row => row.id === id)) throw fail("CLOUD_PLAN_NOT_FOUND");
      loaded.state.accounts = loaded.state.accounts.filter(row => row.id !== id);
      await write(loaded); cancel(id); return list();
    });
  }
  async function query(id, { bypassCache = false, signal, revision, expectedScope } = {}) {
    const loaded = await load(), row = loaded.state.accounts.find(row => row.id === id);
    if (revision !== undefined && revision !== loaded.revision) throw fail("CLOUD_PLAN_STORE_CHANGED");
    if (expectedScope !== undefined && expectedScope !== loaded.scope) throw fail("CLOUD_PLAN_SCOPE_CHANGED");
    if (!row) throw fail("CLOUD_PLAN_NOT_FOUND");
    const key = loaded.root + "/" + id, previous = cache.get(key);
    let identity = fingerprint(row), updatedInventory = false;
    async function updateQianfan(fields) {
      await locked(loaded.revision, loaded.scope, async fresh => {
        requestSignal.throwIfAborted();
        const changed = { ...row, ...fields };
        if (fields.endedAt === null) delete changed.endedAt;
        fresh.state.accounts = fresh.state.accounts.map(value => value.id === id ? changed : value);
        await write(fresh); identity = fingerprint(changed); updatedInventory = true;
      });
    }
    await current(loaded.root);
    if (!bypassCache && previous?.fingerprint === identity && previous.result && !previous.error && Date.now() - previous.at < 60000) return { ok: true, quota: previous.result, queriedAt: previous.at, cached: true };
    if (active.has(key)) throw fail("CLOUD_PLAN_BUSY");
    if (active.size >= 2) throw fail("CLOUD_PLAN_LIMIT");
    const controller = new AbortController(), requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    active.set(key, { controller });
    try {
      const nativeResult = await queryRow(row, requestSignal), result = row.kind === "qianfan" ? nativeResult.quota : nativeResult;
      requestSignal.throwIfAborted(); await current(loaded.root);
      const fresh = await load();
      if (fresh.revision !== loaded.revision) throw fail("CLOUD_PLAN_STORE_CHANGED");
      if (row.kind === "qianfan") {
        const credential = qianfan.cookie(nativeResult.credential);
        if (credential !== row.credential || row.endedAt) await updateQianfan({ credential, endedAt: null });
      }
      const at = Date.now(); cache.set(key, { result, at, fingerprint: identity });
      while (cache.size > 64) cache.delete(cache.keys().next().value);
      return { ok: true, quota: result, queriedAt: at, cached: false, ...(updatedInventory ? { inventory: await list() } : {}) };
    } catch (error) {
      await current(loaded.root);
      if ((await load()).revision !== loaded.revision) throw fail("CLOUD_PLAN_STORE_CHANGED");
      const code = /^(?:AUTH_|OLLAMA_QUOTA_|CLOUD_PLAN_)[A-Z_]+$/.test(error.code || "") ? error.code : requestSignal.aborted ? "CLOUD_PLAN_CANCELED" : "CLOUD_PLAN_NETWORK";
      const last = previous?.fingerprint === identity && previous.result ? previous : null;
      if (row.kind === "qianfan" && code === "AUTH_EXPIRED" && !row.endedAt) await updateQianfan({ endedAt: new Date().toISOString() });
      cache.set(key, { result: last?.result || null, at: last?.at || Date.now(), fingerprint: identity, error: code });
      while (cache.size > 64) cache.delete(cache.keys().next().value);
      return { ok: false, error: code, ...(last ? { lastGood: last.result, queriedAt: last.at, stale: true } : {}), ...(updatedInventory ? { inventory: await list() } : {}) };
    } finally { active.delete(key); }
  }
  async function close() { for (const value of active.values()) value.controller.abort(); cache.clear(); await login.close(); }
  return { list, connect, remove, query, scope, load, login, close };
}
let service;
module.exports = { createService, getService: () => service ||= createService(), currentService: () => service };
