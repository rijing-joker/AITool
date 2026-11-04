"use strict";
const { computeRowCost } = require("./pricing");
const fields = ["input_tokens", "output_tokens", "cached_input_tokens", "cache_creation_input_tokens", "reasoning_output_tokens", "total_tokens", "conversation_count"];
function speedBreakdown(row) {
  const totalCost = computeRowCost(row);
  const subsets = ["priority", "ultrafast"].map(tier => {
    const part = { source: row.source, model: row.model, hour_start: row.hour_start };
    for (const field of fields) part[field] = Math.min(Number(row[field]) || 0, Math.max(0, Number(row[`${tier}_${field}`]) || 0));
    for (const field of fields) part[`${tier}_${field}`] = part[field];
    for (const field of fields.slice(0, 5)) {
      const intersection = Number(row[`${tier}_long_context_${field}`]) || 0;
      part[`long_context_${field}`] = Math.min(part[field], intersection);
      part[`${tier}_long_context_${field}`] = part[`long_context_${field}`];
    }
    const cache1h = Math.min(part.cache_creation_input_tokens, Number(row[`${tier}_cache_creation_1h_input_tokens`]) || 0);
    part.cache_creation_1h_input_tokens = cache1h;
    part[`${tier}_cache_creation_1h_input_tokens`] = cache1h;
    if (!part.total_tokens) part.total_tokens = fields.slice(0, 5).reduce((sum, field) => sum + part[field], 0) - (["codex", "acode", "every-code", "omo", "cline", "muse"].includes(row.source) ? part.reasoning_output_tokens : 0);
    return { tier, tokens: part.total_tokens, requests: row[`${tier}_conversation_count`] == null && part.total_tokens > 0 ? null : part.conversation_count, cost: computeRowCost(part) };
  });
  return [{ tier: "standard", tokens: Math.max(0, (Number(row.total_tokens) || 0) - subsets.reduce((sum, tier) => sum + tier.tokens, 0)),
    requests: row.conversation_count == null || subsets.some(tier => tier.requests == null) ? null : Math.max(0, (Number(row.conversation_count) || 0) - subsets.reduce((sum, tier) => sum + tier.requests, 0)),
    cost: Math.max(0, totalCost - subsets.reduce((sum, tier) => sum + tier.cost, 0)) }, ...subsets];
}
function addSpeedBreakdown(target, row) {
  const incoming = speedBreakdown(row);
  target.speed_breakdown ||= incoming.map(({ tier }) => ({ tier, tokens: 0, requests: 0, cost: 0 }));
  for (let i = 0; i < incoming.length; i++) {
    target.speed_breakdown[i].tokens += incoming[i].tokens;
    target.speed_breakdown[i].cost += incoming[i].cost;
    target.speed_breakdown[i].requests = incoming[i].requests == null || target.speed_breakdown[i].requests == null ? null : target.speed_breakdown[i].requests + incoming[i].requests;
  }
}
module.exports = { speedBreakdown, addSpeedBreakdown };
