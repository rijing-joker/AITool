"use strict";
// WorkBuddy AI 0.2.6 measured window (plugins 622f950, MIT). Estimates are
// local-only; only a dated vendor refusal establishes an authoritative reset.
const path = require("node:path"), crypto = require("node:crypto");
const state = require("../managed-upstream"), { withFileLock } = require("../../fs");
const MODELS = ["deepseek-v4.1-flash", "deepseek-v4.1-flash-sg"], SPAN = 86400000, ESTIMATED_CAP = 1e8;
const CN_ESTIMATED_WINDOWS = [{ models: MODELS, cap: 2e8 }];
const specs = kind => kind === "workbuddy-ai" ? [{ models: MODELS, cap: ESTIMATED_CAP }] : kind === "workbuddy" ? CN_ESTIMATED_WINDOWS : [];
const identity = (kind, account) => crypto.createHash("sha256").update(JSON.stringify([kind, account?.uid, account?.enterpriseId || "", account?.source === "key" ? crypto.createHash("sha256").update(account.access || "").digest("hex") : ""])).digest("hex");
const file = (kind, account, options) => path.join(state.root(options), `free-window-${identity(kind, account)}.json`);
function resetFromRefusal(text) {
  const match = /(?:reset at|将在)\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})[^\r\n]*?\b(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?\b/i.exec(String(text));
  if (!match || Number(match[8]) > 14 || Number(match[9] || 0) >= 60 || Number(match[8]) === 14 && Number(match[9] || 0) !== 0) return null;
  const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +match[6]));
  if (date.getUTCFullYear() !== +match[1] || date.getUTCMonth() !== +match[2] - 1 || date.getUTCDate() !== +match[3] || +match[4] > 23 || +match[5] > 59 || +match[6] > 59) return null;
  return date.getTime() - (match[7] === "-" ? -1 : 1) * (+match[8] * 60 + +(match[9] || 0)) * 60000;
}
async function update(kind, account, model, { usage, refusedReset, refused = false, at = Date.now() }, options = {}) {
  if (!specs(kind).some(spec => spec.models.includes(model)) || !account?.uid) return;
  const target = file(kind, account, options);
  await withFileLock(target, async () => {
    let current = await state.read(target);
    if (!current || Number.isFinite(current.resetAt) && at >= current.resetAt) current = { startAt: at, resetAt: refused ? null : at + SPAN, tokens: 0, observations: 0, refused: false, authoritative: false };
    if (refused) {
      current.lastRefusedAt = at;
      current.refused = true;
      if (Number.isFinite(refusedReset) && refusedReset > at && refusedReset <= at + SPAN) { current.resetAt = refusedReset; current.refused = true; current.authoritative = true; }
      else if (!current.authoritative) current.resetAt = null;
    } else {
      const prompt = Number(usage?.prompt_tokens), output = Number(usage?.completion_tokens);
      if (![prompt, output].every(value => Number.isFinite(value) && value >= 0)) return;
      if (!Number.isFinite(current.resetAt)) { current.startAt = at; current.resetAt = at + SPAN; current.tokens = 0; current.observations = 0; current.authoritative = false; }
      current.refused = false;
      current.tokens += prompt + output; current.observations++;
    }
    await state.write(target, current);
  });
}
async function windows(kind, account, options = {}) {
  if (!specs(kind).length || !account?.uid) return [];
  const current = await state.read(file(kind, account, options)), now = options.nowMs ?? Date.now();
  if (!current) return [];
  if (!Number.isFinite(current.resetAt)) return current.lastRefusedAt && now - current.lastRefusedAt < SPAN ? [{ models: MODELS, source: "vendor-refusal-unknown", usedTokens: 0, estimatedCap: null, observations: 0, resetAt: null, refused: true, lastRefusedAt: new Date(current.lastRefusedAt).toISOString() }] : [];
  if (current.resetAt <= now) return [];
  return [{ models: MODELS, source: current.authoritative && current.refused ? "vendor-refusal" : "local-estimate", usedTokens: current.tokens, estimatedCap: specs(kind)[0].cap, displayOnly: true, estimateBasis: kind === "workbuddy" ? "two Free-plan account observations on 2026-11-02" : "local observations", observations: current.observations, resetAt: new Date(current.resetAt).toISOString(), refused: current.authoritative && current.refused, lastRefusedAt: current.lastRefusedAt ? new Date(current.lastRefusedAt).toISOString() : null }];
}
async function refusal(kind, account, model, response, options) {
  let text = "", bytes = 0;
  for await (const chunk of response) { bytes += chunk.length; if (bytes > 65536) { response.destroy(); break; } text += chunk.toString("utf8"); }
  const reset = resetFromRefusal(text);
  await update(kind, account, model, { refused: true, refusedReset: reset }, options).catch(() => {});
  return reset;
}
function usageTap(onUsage) {
  let pending = "", usage;
  return new (require("node:stream").Transform)({ transform(chunk, _encoding, callback) {
    pending += chunk.toString("utf8");
    const lines = pending.split(/\r?\n/); pending = lines.pop(); if (pending.length > 65536) pending = "";
    for (const line of lines) if (line.startsWith("data:")) { try { const value = JSON.parse(line.slice(5)); if (value.usage) usage = value.usage; } catch {} }
    callback(null, chunk);
  }, flush(callback) { Promise.resolve(onUsage(usage)).then(() => callback(), callback); } });
}
module.exports = { CN_ESTIMATED_WINDOWS, MODELS, SPAN, ESTIMATED_CAP, identity, resetFromRefusal, update, windows, refusal, usageTap };
