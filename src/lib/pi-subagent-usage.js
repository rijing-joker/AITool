"use strict";

// Official Pi example runs children with --no-session. Linked third-party
// projections belong to their session files and must never be counted here.
function piSubagentResults(record) {
  const message = record?.message;
  if (!message) return [];
  const details = message.details;
  if (!record.id || message.role !== "toolResult" || message.toolName !== "subagent" ||
      !["single", "parallel", "chain"].includes(details?.mode) || !Array.isArray(details.results)) return [];
  return details.results;
}

function piUsageRecords(record) {
  if (record?.message?.role === "assistant") return [record];
  const records = [];
  piSubagentResults(record).forEach((result, resultIndex) => {
    if (result?.sessionFile) return;
    let detailed = false;
    (Array.isArray(result?.messages) ? result.messages : []).forEach((child, messageIndex) => {
      if (child?.role !== "assistant" || !child.usage || typeof child.usage !== "object") return;
      detailed = true;
      records.push({ id: `${record.id}:subagent:${resultIndex}:${messageIndex}`, timestamp: child.timestamp || record.timestamp,
        message: { ...child, provider: child.provider || result.provider, model: child.model || result.model }, subagent: true });
    });
    if (!detailed && result?.usage && typeof result.usage === "object") {
      records.push({ id: `${record.id}:subagent:${resultIndex}:aggregate`, timestamp: result.timestamp || record.timestamp,
        message: { ...result, role: "assistant" }, subagent: true });
    }
  });
  return records;
}

module.exports = { piUsageRecords, piSubagentResults };
