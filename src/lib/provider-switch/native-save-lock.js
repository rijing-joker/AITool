"use strict";
const path = require("node:path");
const { withFileLock } = require("../fs");

// All AiTool MCP writers use the same order: AiTool lock, then Claude's
// proper-lockfile mkdir/heartbeat lock. Account operations use the native lock
// only and cannot invert this order.
function withNativeSaveLock(app, file, action) {
  return withFileLock(app === "claude" ? file + ".aitool" : file, () => app === "claude"
    ? require("./claude-account-runtime").withNativeLock(file + ".lock", 10000, action)
    : action());
}
function appForFile(file) { return path.basename(file) === ".claude.json" ? "claude" : ""; }
module.exports = { withNativeSaveLock, appForFile };
