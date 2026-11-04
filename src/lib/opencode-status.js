"use strict";
const indicators = { operational: "none", degraded: "minor", degraded_performance: "minor", maintenance: "minor", under_maintenance: "minor", partial_outage: "major", major_outage: "critical", full_outage: "critical", outage: "critical" };
const ranks = { none: 0, minor: 1, major: 2, critical: 3 };
function parseOpenCodeStatusPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.status !== "string" || !body.status.trim()
    || (body.components !== undefined && (!Array.isArray(body.components) || body.components.length > 1000))) throw new Error("Unrecognized OpenCode status feed");
  let worst = indicators[body.status.toLowerCase()] || "minor";
  const affected = [];
  for (const row of body.components || []) {
    if (!row || typeof row.service !== "string" || typeof row.status !== "string" || !row.status) throw new Error("Malformed OpenCode status component");
    const indicator = indicators[row.status.toLowerCase()] || "minor";
    if (ranks[indicator] > ranks[worst]) worst = indicator;
    if (indicator !== "none") affected.push(row.service.slice(0, 128));
  }
  const timestamp = Number(body.updatedAt);
  return { status: { indicator: worst, description: affected.join("; ").slice(0, 2000) },
    page: { updated_at: Number.isFinite(timestamp) && timestamp > 0 && timestamp < 8.64e15 ? new Date(timestamp).toISOString() : undefined } };
}
module.exports = { parseOpenCodeStatusPayload };
