"use strict";
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const { withFileLock, writeFileAtomic } = require("../fs"), paths = require("./paths"), adapters = require("./command-adapters"), files = require("./command-files");
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const fail = files.fail, hash = adapters.hash;
const clean = value => {
  const row = { id: value.id, name: value.name, description: value.description, prompt: value.prompt, apps: value.apps || [] };
  if (!UUID.test(row.id)) throw fail("COMMAND_INVALID_ID");
  if (value.native) row.native = { app: value.native.app, raw: value.native.raw, semanticHash: value.native.semanticHash };
  adapters.validate(row); return row;
};
function importable(value) {
  if (!value || value.version !== 1 || !Array.isArray(value.commands) || value.commands.length > 128) throw fail("COMMAND_STORE_UNAVAILABLE");
  const commands = value.commands.map(row => clean({ ...row, apps: [] }));
  if (new Set(commands.map(row => row.id)).size !== commands.length || new Set(commands.map(row => row.name)).size !== commands.length) throw fail("COMMAND_DUPLICATE");
  return { version: 1, commands, owned: {}, pending: null };
}
function mergeImport(portable, current) {
  const fail = files.fail;
  const imported = importable(portable); if (!current) return imported;
  if (current.pending) throw fail("COMMAND_RECOVERY_REQUIRED");
  const owners = new Set(Object.values(current.owned || {}).map(row => row.owner));
  const retained = (current.commands || []).filter(row => owners.has(row.id) && !imported.commands.some(next => next.id === row.id)).map(row => ({ ...clean(row), ...(row.origin ? { origin: row.origin } : {}) }));
  const merged = [...imported.commands, ...retained];
  if (merged.length > 128 || new Set(merged.map(row => row.name)).size !== merged.length) throw fail("COMMAND_DUPLICATE");
  return { version: 1, commands: merged, owned: current.owned || {}, pending: null };
}
function createService(options = {}) {
  const root = () => typeof options.root === "function" ? options.root() : options.root || paths.providerSwitchRoot();
  const storeFile = () => path.join(root(), "commands.json");
  const scope = () => hash(JSON.stringify([root(), adapters.catalog()]));
  const nativePreviews = new Map(); let discovering = 0;
  const blank = () => ({ version: 1, commands: [], owned: {}, pending: null });
  const revision = value => '"' + hash(value) + '"';
  async function load() {
    const read = await files.read(storeFile(), root(), 4 * 1024 * 1024); const state = read.content === null ? blank() : JSON.parse(read.content);
    if (!state || state.version !== 1 || !Array.isArray(state.commands) || state.commands.length > 128 || !state.owned || typeof state.owned !== "object" || Array.isArray(state.owned)) throw fail("COMMAND_STORE_UNAVAILABLE");
    if (Object.keys(state.owned).length > 768) throw fail("COMMAND_STORE_UNAVAILABLE");
    const commands = state.commands.map(row => ({ ...clean(row), ...(row.origin ? { origin: row.origin } : {}) }));
    if (new Set(commands.map(row => row.id)).size !== commands.length || new Set(commands.map(row => row.name)).size !== commands.length) throw fail("COMMAND_DUPLICATE");
    return { state: { ...state, commands }, revision: revision(read.content ?? JSON.stringify(blank())), raw: read.content, hash: read.hash };
  }
  async function write(state) {
    await files.boundary(storeFile(), root()); await fs.mkdir(root(), { recursive: true, mode: 0o700 });
    const raw = JSON.stringify(state, null, 2) + "\n"; if (Buffer.byteLength(raw) > 4 * 1024 * 1024) throw fail("COMMAND_STORE_LIMIT");
    await writeFileAtomic(storeFile(), raw, { mode: 0o600 }); return raw;
  }
  async function locked(expected, action) {
    const initialScope = scope(), target = storeFile();
    await fs.mkdir(root(), { recursive: true, mode: 0o700 });
    return withFileLock(target, async () => {
      if (scope() !== initialScope || storeFile() !== target) throw fail("COMMAND_SCOPE_CHANGED");
      const loaded = await load(); if (!expected || expected !== loaded.revision) throw fail("COMMAND_STORE_CHANGED");
      if (loaded.state.pending) throw fail("COMMAND_RECOVERY_REQUIRED"); return action(loaded);
    });
  }
  async function list() {
    const loaded = await load(); return { revision: loaded.revision, scope: scope(), pending: loaded.state.pending || null, adapters: adapters.catalog(), commands: loaded.state.commands.map(({ prompt, native, origin, ...row }) => ({ ...row, size: Buffer.byteLength(prompt), imported: Boolean(native), distributed: Object.values(loaded.state.owned).some(receipt => receipt.owner === row.id) })) };
  }
  async function get(id) { const loaded = await load(), row = loaded.state.commands.find(row => row.id === id); if (!row) throw fail("COMMAND_NOT_FOUND"); const { origin, ...result } = row; return { row: result, revision: loaded.revision, scope: scope() }; }
  async function save(input, expected) {
    return locked(expected, async loaded => {
      const old = input.id ? loaded.state.commands.find(row => row.id === input.id) : null; if (input.id && !old) throw fail("COMMAND_NOT_FOUND");
      const row = clean({ ...input, id: old?.id || crypto.randomUUID(), apps: old?.apps || [], native: old?.native });
      if (loaded.state.commands.some(value => value.name === row.name && value.id !== row.id)) throw fail("COMMAND_DUPLICATE");
      if (!old && loaded.state.commands.length >= 128) throw fail("COMMAND_STORE_LIMIT");
      if (old?.origin) row.origin = old.origin;
      loaded.state.commands = [...loaded.state.commands.filter(value => value.id !== row.id), row]; await write(loaded.state); return get(row.id);
    });
  }
  async function remove(id, expected) {
    return locked(expected, async loaded => {
      if (!loaded.state.commands.some(row => row.id === id)) throw fail("COMMAND_NOT_FOUND");
      if (Object.values(loaded.state.owned).some(receipt => receipt.owner === id)) throw fail("COMMAND_DISTRIBUTED");
      loaded.state.commands = loaded.state.commands.filter(row => row.id !== id); await write(loaded.state); return list();
    });
  }
  function pruneNative() { for (const [id, entry] of nativePreviews) if (entry.expiresAt <= Date.now()) nativePreviews.delete(id); }
  async function discover(apps) {
    if (!Array.isArray(apps) || !apps.length || apps.length > 6 || new Set(apps).size !== apps.length) throw fail("COMMAND_INVALID_TARGETS");
    pruneNative(); if (nativePreviews.size >= 512 || discovering >= 2) throw fail("COMMAND_DISCOVERY_LIMIT");
    discovering++; try {
    const initialScope = scope(), entries = [], errors = []; let visited = 0;
    for (const app of apps) {
      const adapter = adapters.adapter(app);
      for (const nativeRoot of adapter.discoveryRoots) {
      const spec = { ...adapter, root: nativeRoot };
      async function walk(directory, depth) {
        if (depth > 8) throw fail("COMMAND_DISCOVERY_LIMIT");
        await files.boundary(path.join(directory, ".aitool-boundary"), spec.root);
        const handle = await fs.opendir(directory).catch(error => { if (error.code === "ENOENT") return null; throw error; });
        if (!handle) return;
        for await (const item of handle) {
          if (++visited > 2048 || entries.length >= 256 || nativePreviews.size >= 512) throw fail("COMMAND_DISCOVERY_LIMIT");
          const target = path.join(directory, item.name); if (item.isSymbolicLink()) { errors.push({ app, path: target, error: "COMMAND_SYMLINK" }); continue; }
          if (item.isDirectory()) { if (spec.nested) await walk(target, depth + 1); else errors.push({ app, path: target, error: "COMMAND_NAMESPACE_UNSUPPORTED" }); }
          else if (item.isFile() && item.name.endsWith(spec.extension)) {
            try {
              const source = await files.read(target, spec.root), parsed = adapters.parse(source.content, app), nativeName = path.relative(spec.root, target).split(path.sep).join("/").slice(0, -spec.extension.length);
              const suggestedName = nativeName.split("/").map(part => part.toLowerCase().replace(/[^a-z0-9_-]/g, "-").replace(/^[-_]+|[-_]+$/g, "").slice(0, 64) || "command").join("/");
              adapters.name(suggestedName); if (nativePreviews.size >= 512) throw fail("COMMAND_DISCOVERY_LIMIT"); const id = crypto.randomUUID(), expiresAt = Date.now() + 300000;
              nativePreviews.set(id, { app, path: target, root: spec.root, hash: source.hash, identity: source.identity, scope: initialScope, expiresAt }); entries.push({ id, app, nativeName, suggestedName, description: parsed.description, size: Buffer.byteLength(source.content), expiresAt });
            } catch (error) { errors.push({ app, path: target, error: error.code || "COMMAND_NATIVE_FORMAT" }); }
          }
        }
      }
      try { await walk(spec.root, 0); } catch (error) { errors.push({ app, error: error.code || "COMMAND_DISCOVERY_FAILED" }); }
      }
    }
    if (scope() !== initialScope) throw fail("COMMAND_SCOPE_CHANGED"); return { scope: initialScope, entries, errors };
    } finally { discovering--; }
  }
  async function native(id) {
    pruneNative(); const entry = nativePreviews.get(id); if (!entry) throw fail("COMMAND_PREVIEW_EXPIRED");
    if (entry.scope !== scope() || !adapters.adapter(entry.app).discoveryRoots.includes(entry.root)) throw fail("COMMAND_SCOPE_CHANGED");
    const current = await files.read(entry.path, entry.root); if (current.hash !== entry.hash || JSON.stringify(current.identity) !== JSON.stringify(entry.identity)) throw fail("COMMAND_SOURCE_CHANGED");
    return { entry, row: adapters.parse(current.content, entry.app) };
  }
  async function importNative(id, name, expected) {
    return locked(expected, async loaded => {
      const source = await native(id), row = clean({ ...source.row, id: crypto.randomUUID(), name, apps: [] });
      if (loaded.state.commands.some(value => value.name === row.name)) throw fail("COMMAND_DUPLICATE");
      if (loaded.state.commands.length >= 128) throw fail("COMMAND_STORE_LIMIT");
      row.origin = { app: source.entry.app, path: source.entry.path, hash: source.entry.hash, scope: scope() };
      loaded.state.commands.push(row); await write(loaded.state); nativePreviews.delete(id); return get(row.id);
    });
  }
  return { root, storeFile, scope, load, write, locked, list, get, save, remove, discover, async nativePreview(id) { const value = await native(id); return { row: value.row, source: { app: value.entry.app, hash: value.entry.hash }, expiresAt: value.entry.expiresAt }; }, importNative, options };
}
let service; const getService = () => service ||= createService();
module.exports = { createService, getService, importable, mergeImport, clean, UUID };
