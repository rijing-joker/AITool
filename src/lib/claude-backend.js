"use strict";
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
async function detectClaudeBackend({ home = os.homedir(), env = process.env } = {}) {
  let settings = {};
  try {
    const registryFile = path.join(home, ".aitool/provider-switch/config-environments.json");
    let selected;
    try { const stat = await fs.lstat(registryFile); if (stat.isFile() && !stat.isSymbolicLink() && stat.size < 32768) selected = JSON.parse(await fs.readFile(registryFile, "utf8")).claude; } catch {}
    const file = path.join(selected || env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), "settings.json");
    const stat = await fs.lstat(file);
    if (stat.isFile() && !stat.isSymbolicLink() && stat.size <= 1024 * 1024) settings = JSON.parse(await fs.readFile(file, "utf8"));
  } catch { /* Missing native configuration uses the official default. */ }
  const raw = env.ANTHROPIC_BASE_URL || settings.env?.ANTHROPIC_BASE_URL;
  if (!raw) return { kind: "official" };
  try {
    const url = new URL(raw);
    if (url.protocol === "https:" && url.hostname === "api.anthropic.com") return { kind: "official" };
    return { kind: "custom", label: url.hostname, source: "native-config" };
  } catch { return { kind: "custom", label: "", source: "native-config" }; }
}
module.exports = { detectClaudeBackend };
