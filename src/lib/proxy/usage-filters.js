"use strict";
const { upstreamIdentity } = require("./usage-labels");
function parseFilters(url, { strict = false } = {}) {
  const query = url.searchParams, sinceRaw = query.get("since") || "", untilRaw = query.get("until") || "";
  const filters = { model: (query.get("model") || "").trim().toLowerCase(), provider: (query.get("provider") || "").trim().toLowerCase(),
    failed: query.get("failed"), result: query.get("result") || "all", since: Date.parse(sinceRaw), until: Date.parse(untilRaw),
    keyHash: query.get("api_key_hash") || "", upstream: query.get("upstream") || "" };
  if (strict && (sinceRaw && !Number.isFinite(filters.since) || untilRaw && !Number.isFinite(filters.until)
    || Number.isFinite(filters.since) && Number.isFinite(filters.until) && filters.since >= filters.until)) throw new Error("Invalid usage date range");
  return filters;
}
function inRange(row, filters, timestamp = Date.parse(row.timestamp || "")) {
  return !(Number.isFinite(filters.since) && (!Number.isFinite(timestamp) || timestamp < filters.since))
    && !(Number.isFinite(filters.until) && (!Number.isFinite(timestamp) || timestamp > filters.until));
}
function matches(row, filters, timestamp) {
  if (!inRange(row, filters, timestamp)) return false;
  if (filters.keyHash && row.api_key_hash !== filters.keyHash) return false;
  if (filters.upstream && upstreamIdentity(row) !== filters.upstream) return false;
  if (filters.model && !String(row.response_model || row.model || "").toLowerCase().includes(filters.model)) return false;
  if (filters.provider && !String(row.provider || "").toLowerCase().includes(filters.provider)) return false;
  if (filters.failed === "true" && !row.failed || filters.failed === "false" && row.failed) return false;
  if (filters.result === "success" && (row.failed || row.canceled)) return false;
  if (filters.result === "failed" && (!row.failed || row.canceled)) return false;
  if (filters.result === "canceled" && !row.canceled) return false;
  return true;
}
module.exports = { parseFilters, inRange, matches };
