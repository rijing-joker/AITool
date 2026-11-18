"use strict";
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const { withFileLock, writeFileAtomic } = require("../fs");
const file = () => path.join(require("./paths").proxyRoot, "manual-balances.json");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const scope = row => `${row.provider}\0${row.source_hash}`;
function clean(input, now = Date.now()) {
  if (typeof input.provider !== "string" || !input.provider || input.provider.length > 128 || !/^[a-f0-9]{64}$/.test(input.sourceHash) || typeof input.name !== "string" || !input.name.trim() || input.name.length > 128 || /[\x00-\x1f]/.test(input.name)) throw new Error("Invalid manual balance identity");
  if (!["USD", "CNY"].includes(input.currency) || !Number.isFinite(input.usdPerUnit) || input.usdPerUnit <= 0 || input.usdPerUnit > 1000 || input.currency === "USD" && input.usdPerUnit !== 1) throw new Error("A positive manual exchange rate is required");
  if (!Array.isArray(input.credits) || !input.credits.length || input.credits.length > 32) throw new Error("Enter one to 32 credit amounts");
  const credits = input.credits.map(row => {
    const expiresAt = row.expiresAt == null || row.expiresAt === "" ? null : Date.parse(row.expiresAt);
    if (!Number.isFinite(row.amount) || row.amount <= 0 || row.amount > 1e9 || expiresAt != null && (!Number.isFinite(expiresAt) || expiresAt <= now)) throw new Error("Credit amount or expiration is invalid");
    return { amount: row.amount, expiresAt };
  });
  return { provider: input.provider, sourceHash: input.sourceHash, name: input.name.trim(), currency: input.currency, usdPerUnit: input.usdPerUnit, credits, capturedAt: now };
}
async function read() {
  await require("../provider-switch/agy-fs").privateFile(file());
  const raw = await fs.readFile(file(), "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; });
  if (raw == null) return { entries: [], revision: hash("") };
  if (Buffer.byteLength(raw) > 256 * 1024) throw new Error("Manual balances are too large");
  const doc = JSON.parse(raw);
  if (doc.version !== 1 || !Array.isArray(doc.entries) || doc.entries.length > 128) throw new Error("Invalid manual balance store");
  if (new Set(doc.entries.map(row => row.id)).size !== doc.entries.length || new Set(doc.entries.map(row => `${row.provider}:${row.sourceHash}`)).size !== doc.entries.length) throw new Error("Duplicate manual balance identity");
  for (const row of doc.entries) {
    const copy = { ...row, credits: row.credits.map(credit => ({ amount: credit.amount, expiresAt: credit.expiresAt == null ? null : new Date(credit.expiresAt).toISOString() })) };
    clean(copy, row.capturedAt - 1);
    if (!Number.isSafeInteger(row.capturedAt) || row.capturedAt <= 0 || !/^[\w-]{1,128}$/.test(row.id)) throw new Error("Invalid manual balance snapshot");
  }
  return { ...doc, revision: hash(raw) };
}
async function save(input, rows) {
  if (!["save", "delete"].includes(input.action)) throw new Error("Unknown manual balance action");
  await require("../provider-switch/agy-fs").privateDirectory(require("./paths").proxyRoot, path.parse(require("./paths").proxyRoot).root);
  return withFileLock(file(), async () => {
    const before = await read();
    if (input.revision !== before.revision) throw Object.assign(new Error("Manual balances changed; reload before saving"), { statusCode: 409 });
    let entries = before.entries.slice();
    if (input.action === "delete") entries = entries.filter(row => row.id !== input.id);
    else {
      const row = clean(input);
      if (!rows.some(record => record.provider === row.provider && record.source_hash === row.sourceHash)) throw new Error("Select an observed upstream credential");
      if (input.id && !entries.some(entry => entry.id === input.id)) throw new Error("Manual balance not found");
      if (input.id && entries.some(entry => entry.id !== input.id && entry.provider === row.provider && entry.sourceHash === row.sourceHash)) throw new Error("This upstream key already has a balance snapshot");
      row.id = input.id || entries.find(entry => entry.provider === row.provider && entry.sourceHash === row.sourceHash)?.id || crypto.randomUUID(); entries = entries.filter(entry => entry.id !== row.id); entries.push(row);
    }
    if (entries.length > 128) throw new Error("Manual balance limit reached");
    const raw = JSON.stringify({ version: 1, entries }, null, 2) + "\n";
    if (Buffer.byteLength(raw) > 256 * 1024) throw new Error("Manual balance store is too large");
    await writeFileAtomic(file(), raw, { mode: 0o600 }); return read();
  });
}
function summarize(entries, rows, costOf, now = Date.now(), { coveredSince = null } = {}) {
  const grouped = new Map(), seen = new Set();
  for (const row of rows) {
    if (row.failed || row.canceled || !row.source_hash) continue;
    // Native request_id identifies the client connection, so WS turns and
    // retries share it. Prefer the core's per-execution identity; old rows use
    // their event timestamp and upstream scope without rewriting ledger IDs.
    const native = row.execution_id || row.executionId;
    const legacy = row.id || row.request_id;
    const identity = native ? JSON.stringify([scope(row), "execution", native])
      : legacy ? JSON.stringify([scope(row), "legacy", legacy, row.timestamp]) : null;
    if (identity && seen.has(identity)) continue; if (identity) seen.add(identity);
    const key = scope(row), list = grouped.get(key) || []; list.push(row); grouped.set(key, list);
  }
  return entries.map(entry => {
    const credits = entry.credits.map(row => ({ ...row, remaining: row.amount })).sort((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity));
    let spent = 0, unpriced = 0;
    const records = (grouped.get(`${entry.provider}\0${entry.sourceHash}`) || []).filter(row => { const at = Date.parse(row.timestamp); return at >= entry.capturedAt && at <= now; }).sort((a,b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    for (const row of records) {
      const usd = costOf(row); if (usd == null || !Number.isFinite(usd) || usd < 0) { unpriced++; continue; }
      let charge = usd / entry.usdPerUnit; spent += charge;
      for (const credit of credits) { if (credit.expiresAt != null && credit.expiresAt <= Date.parse(row.timestamp)) continue; const paid = Math.min(charge, credit.remaining); credit.remaining -= paid; charge -= paid; if (charge <= 0) break; }
    }
    const remaining = credits.filter(row => row.expiresAt == null || row.expiresAt > now).reduce((sum,row) => sum + row.remaining, 0);
    const historyIncomplete = credits.some(row => row.expiresAt == null || row.expiresAt > now) &&
      (!Number.isFinite(coveredSince) || coveredSince > entry.capturedAt);
    const incomplete = unpriced > 0 || historyIncomplete;
    return { ...entry, source: "local-estimate", incomplete, historyIncomplete, remaining: incomplete ? null : remaining,
      spent: incomplete ? null : spent, unpriced, credits: incomplete ? credits.map(row => ({ ...row, remaining: null })) : credits };
  });
}
module.exports = { clean, read, save, summarize };
