"use strict";
// Kimi Desktop's Daimon runtime uses Kimi Code's usage.record protocol.
// Directory/model discovery adapted from Magpie 18b46f5 (MIT).
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
function homes({ home = require("node:os").homedir(), env = process.env, platform = process.platform } = {}) {
  const data = platform === "darwin" ? path.join(home, "Library/Application Support")
    : platform === "win32" ? env.APPDATA || path.join(home, "AppData/Roaming") : env.XDG_CONFIG_HOME || path.join(home, ".config");
  const app = path.join(data, "kimi-desktop"), shares = [path.join(app, "daimon-share"), path.join(home, ".kimi")];
  try {
    const file = path.join(app, "daimon-storage.json");
    if (fs.statSync(file).size <= 32768) {
      const share = JSON.parse(fs.readFileSync(file, "utf8")).shareDir;
      if (typeof share === "string" && path.isAbsolute(share) && share !== path.parse(share).root) shares.unshift(share);
    }
  } catch {}
  if (typeof env.KIMI_SHARE_DIR === "string" && path.isAbsolute(env.KIMI_SHARE_DIR) && env.KIMI_SHARE_DIR !== path.parse(env.KIMI_SHARE_DIR).root) shares.unshift(env.KIMI_SHARE_DIR);
  return [...new Set(shares.map(share => path.join(share, "daimon/runtime/kimi-code/home")))];
}
function runtime(file) {
  let sessions = file;
  for (let i = 0; i < 5; i++) sessions = path.dirname(sessions);
  if (path.basename(sessions) !== "sessions" || path.basename(path.dirname(sessions)) !== "home") return null;
  const root = path.dirname(path.dirname(sessions));
  return path.basename(root) === "kimi-code" && path.basename(path.dirname(root)) === "runtime" && path.basename(path.dirname(path.dirname(root))) === "daimon" ? root : null;
}
function models(root) {
  if (!root) return {};
  try {
    const file = path.join(root, "config.toml");
    if (fs.statSync(file).size > 1024 * 1024) return {};
    const doc = require("smol-toml").parse(fs.readFileSync(file, "utf8")), out = Object.create(null);
    for (const [alias, row] of Object.entries(doc.models || {})) {
      if (typeof row?.model === "string" && row.model.trim()) out[alias] = row.model.trim();
    }
    return out;
  } catch { return {}; }
}
function usageEvent(entry, file, aliases) {
  if (entry?.type !== "usage.record" || !entry.usage || typeof entry.model !== "string" || !entry.model.trim() || entry.model.length > 256) return null;
  const usage = entry.usage;
  if (![usage.inputOther, usage.inputCacheRead, usage.inputCacheCreation, usage.output].every(value => value == null || Number.isSafeInteger(value) && value >= 0)) return null;
  const time = entry.time;
  if (!Number.isSafeInteger(time) || time <= 0 || time > 8640000000000000) return null;
  const agent = typeof entry.agentId === "string" && entry.agentId ? entry.agentId : path.basename(path.dirname(file));
  const id = crypto.createHash("sha256").update(JSON.stringify([agent, time, entry.model, usage.inputOther || 0, usage.inputCacheRead || 0, usage.inputCacheCreation || 0, usage.output || 0])).digest("hex");
  return { type: "step.end", uuid: `kimi-work:${id}`, usage: { ...usage, inputOther: usage.inputOther || 0 }, time,
    model: Object.hasOwn(aliases, entry.model) ? aliases[entry.model] : entry.model };
}
module.exports = { homes, runtime, models, usageEvent };
