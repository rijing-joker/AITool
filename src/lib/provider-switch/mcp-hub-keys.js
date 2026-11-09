"use strict";
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const { withFileLock, writeFileAtomic } = require("../fs");
const paths = require("./paths"), native = require("./agy-fs");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const file = () => path.join(paths.providerSwitchRoot(), "mcp-hub-keys.json");
const pools = new Map();
function clean(input) {
  const list = (value, max) => {
    if (!Array.isArray(value) || value.length > max || value.some(item => typeof item !== "string" || !/^[\w.:-]{1,128}$/.test(item))) throw new Error("Invalid MCP key scope");
    return [...new Set(value)];
  };
  const apps = list(input.apps || [], 32);
  if (apps.some(app => !require("./mcp").MCP_APPS.includes(app))) throw new Error("Unsupported MCP key client");
  const servers = list(input.servers || [], 128), tools = Object.create(null);
  if (input.tools != null && (typeof input.tools !== "object" || Array.isArray(input.tools))) throw new Error("Invalid MCP key tools");
  for (const [id, values] of Object.entries(input.tools || {})) { if (!servers.includes(id)) throw new Error("MCP tools must belong to an allowed server"); tools[id] = list(values, 512); }
  const maxConcurrent = input.maxConcurrent ?? 4;
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 32 || typeof input.name !== "string" || !input.name.trim() || input.name.length > 128 || /[\x00-\x1f]/.test(input.name)) throw new Error("Invalid MCP key settings");
  return { name: input.name.trim(), apps, servers, tools, maxConcurrent };
}
async function read() {
  await native.privateFile(file());
  const raw = await fs.readFile(file(), "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; });
  if (raw == null) return { version: 1, keys: [], revision: hash("") };
  if (Buffer.byteLength(raw) > 256 * 1024) throw new Error("MCP key store is too large");
  const doc = JSON.parse(raw);
  if (doc.version !== 1 || !Array.isArray(doc.keys) || doc.keys.length > 128) throw new Error("Invalid MCP key store");
  if (new Set(doc.keys.map(row => row.id)).size !== doc.keys.length || new Set(doc.keys.map(row => row.hash)).size !== doc.keys.length) throw new Error("Duplicate MCP key identity");
  for (const row of doc.keys) { clean(row); if (Object.keys(row).some(key => !["id", "hash", "name", "apps", "servers", "tools", "maxConcurrent"].includes(key)) || !/^[\w-]{1,128}$/.test(row.id) || !/^[a-f0-9]{64}$/.test(row.hash)) throw new Error("Invalid MCP key store"); }
  return { ...doc, revision: hash(raw) };
}
async function list() { const data = await read(); return { keys: data.keys.map(({ hash: _hash, ...row }) => row), revision: data.revision }; }
function revoke(id) {
  const key = `${file()}\0${id}`, pool = pools.get(key);
  if (!pool) return;
  for (const controller of pool.running) controller.abort();
  for (const waiter of pool.queue) waiter.reject(new Error("MCP key changed"));
  pool.queue = []; pools.delete(key);
}
async function mutate(input) {
  await native.privateDirectory(paths.providerSwitchRoot(), path.parse(paths.providerSwitchRoot()).root);
  return withFileLock(file(), async () => {
    const before = await read();
    if (input.revision !== before.revision) throw Object.assign(new Error("MCP keys changed; reload before saving"), { statusCode: 409 });
    let token, keys = before.keys.slice(), id = input.id;
    if (input.action === "create") {
      if (keys.length >= 128) throw new Error("MCP key limit reached");
      token = `aitool-mcp-${crypto.randomBytes(32).toString("base64url")}`; id = crypto.randomUUID();
      keys.push({ ...clean(input), id, hash: hash(token) });
    } else {
      const index = keys.findIndex(row => row.id === id);
      if (index < 0) throw new Error("MCP key not found");
      if (input.action === "delete") keys.splice(index, 1);
      else if (input.action === "update") keys[index] = { ...keys[index], ...clean(input) };
      else throw new Error("Unknown MCP key action");
    }
    const raw = JSON.stringify({ version: 1, keys }, null, 2) + "\n";
    if (Buffer.byteLength(raw) > 256 * 1024) throw new Error("MCP key store is too large");
    await writeFileAtomic(file(), raw, { mode: 0o600 });
    if (input.action !== "create") revoke(id);
    return { ...await list(), ...(token ? { token, id } : {}) };
  });
}
async function authenticate(token) {
  const data = await read(), digest = hash(token);
  const row = data.keys.find(row => crypto.timingSafeEqual(Buffer.from(row.hash), Buffer.from(digest)));
  return row ? { ...row, root: file() } : null;
}
async function using(caller, signal, action) {
  const key = `${caller.root}\0${caller.id}`;
  let pool = pools.get(key);
  if (!pool) { pool = { running: new Set(), queue: [] }; pools.set(key, pool); }
  const controller = new AbortController();
  const abort = () => controller.abort(); signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) controller.abort();
  let waiter;
  try {
    controller.signal.throwIfAborted();
    if (pool.running.size >= caller.maxConcurrent) {
      if (pool.queue.length >= 32 || [...pools.values()].reduce((total, item) => total + item.queue.length, 0) >= 32) throw new Error("MCP key queue is full");
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => waiter.reject(new Error("MCP key queue timed out")), 60000);
        const canceled = () => waiter.reject(new Error("MCP request canceled"));
        waiter = { resolve: () => { if (controller.signal.aborted) { waiter.reject(new Error("MCP request canceled")); return; } clearTimeout(timer); controller.signal.removeEventListener("abort", canceled); pool.running.add(controller); resolve(); }, reject: error => { clearTimeout(timer); controller.signal.removeEventListener("abort", canceled); reject(error); } };
        controller.signal.addEventListener("abort", canceled, { once: true }); pool.queue.push(waiter);
      });
    } else pool.running.add(controller);
    controller.signal.throwIfAborted();
    const current = await authenticateTokenHash(caller.hash);
    if (!current || JSON.stringify(clean(current)) !== JSON.stringify(clean(caller))) throw new Error("MCP key changed");
    const result = await action(controller.signal); controller.signal.throwIfAborted(); return result;
  } finally {
    signal?.removeEventListener("abort", abort);
    pool.running.delete(controller); pool.queue = pool.queue.filter(row => row !== waiter);
    if (pools.get(key) === pool) while (pool.running.size < caller.maxConcurrent && pool.queue.length) pool.queue.shift().resolve();
    if (pools.get(key) === pool && !pool.running.size && !pool.queue.length) pools.delete(key);
  }
}
async function authenticateTokenHash(digest) { return (await read()).keys.find(row => row.hash === digest); }
module.exports = { clean, read, list, mutate, authenticate, using };
