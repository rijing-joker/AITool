"use strict";
// Read-only activity facts from native logs. No prompts, arguments or results
// enter this response or any analytics queue. A stale log is not proof of exit.
const sessions = require("./sessions");
const time = value => typeof value === "number" ? value : Date.parse(value) || 0;
function phaseFromRows(rows) {
  let phase = "unknown", tool = null;
  for (const row of rows) {
    const payload = row.payload || row.message || row;
    const type = row.type === "event_msg" ? payload.type : row.type;
    if (["task_started", "turn_started"].includes(type) || row.type === "user") { phase = "working"; tool = null; }
    if (["task_complete", "turn_complete", "turn_completed"].includes(type) || payload.stop_reason === "end_turn") { phase = "completed"; tool = null; }
    if (["turn_aborted", "task_aborted", "interrupted"].includes(type)) { phase = "stopped"; tool = null; }
    if (["error", "task_failed", "turn_failed"].includes(type)) { phase = "failed"; tool = null; }
    if (type === "response_item" && ["function_call", "custom_tool_call"].includes(payload.type)) {
      tool = typeof payload.name === "string" ? payload.name.slice(0, 128) : null;
      phase = /ask.*user|request_user_input|exit_plan_mode/i.test(tool || "") ? "approval" : "tool";
    }
    if (type === "response_item" && ["function_call_output", "custom_tool_call_output"].includes(payload.type)) { phase = "working"; tool = null; }
    if (Array.isArray(payload.content)) for (const block of payload.content) {
      if (block?.type === "tool_use") { tool = typeof block.name === "string" ? block.name.slice(0, 128) : null; phase = /ask.*user|exitplanmode/i.test(tool || "") ? "approval" : "tool"; }
      if (block?.type === "tool_result") { phase = block.is_error ? "failed" : "working"; tool = null; }
    }
    if (row.role === "model" || row.role === "assistant") { if (payload.finishReason === "STOP" || payload.finish_reason === "stop") phase = "completed"; }
  }
  return { phase, tool };
}
async function scan({ home, env, nowMs = Date.now(), limit = 120 } = {}) {
  const errors = [], found = [];
  for (let index = 0; index < sessions.SESSION_APPS.length; index += 3) {
    await Promise.all(sessions.SESSION_APPS.slice(index, index + 3).map(async app => {
      try { found.push(...(await sessions.listSessions({ app, home, env })).slice(0, 40)); }
      catch { errors.push({ app, error: "Activity source unavailable" }); }
    }));
  }
  found.sort((a, b) => (time(b.lastActiveAt || b.updatedAt || b.createdAt)) - (time(a.lastActiveAt || a.updatedAt || a.createdAt)));
  const picked = found.slice(0, Math.max(1, Math.min(200, limit))), results = [];
  for (let index = 0; index < picked.length; index += 4) await Promise.all(picked.slice(index, index + 4).map(async row => {
    try {
      const app = row.appId, facts = await sessions.readSessionActivity({ app, sourcePath: row.sourcePath, home, env });
      const state = phaseFromRows(facts.rows);
      results.push({ app, sessionId: row.sessionId, sourcePath: row.sourcePath, project: row.projectDir || row.cwd || null, ...state, lastSeenAt: facts.lastSeenAt, stale: ["working", "tool", "approval"].includes(state.phase) && nowMs - Date.parse(facts.lastSeenAt) > 300000 });
    } catch { results.push({ app: row.appId, sessionId: row.sessionId, sourcePath: row.sourcePath, project: row.projectDir || row.cwd || null, phase: "unknown", tool: null, lastSeenAt: row.lastActiveAt || row.updatedAt || row.createdAt || null, stale: false }); }
  }));
  results.sort((a, b) => (Date.parse(b.lastSeenAt) || 0) - (Date.parse(a.lastSeenAt) || 0));
  return { fetchedAt: new Date(nowMs).toISOString(), sessions: results, errors, truncated: found.length > picked.length };
}
module.exports = { scan, phaseFromRows };
