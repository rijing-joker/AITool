"use strict";
const PROVIDERS = ["claude", "codex", "cursor", "gemini", "kimi", "kiro", "grok", "copilot", "antigravity", "zcode", "opencodeGo", "commandCode", "qoder", "qoderCn", "codingPlan", "agentPlan", "devin", "workbuddy", "workbuddyAi"];
function normalizeHiddenProviders(value) {
  const ids = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  return [...new Set(ids.filter(id => PROVIDERS.includes(id)))].sort();
}
module.exports = { PROVIDERS, normalizeHiddenProviders };
