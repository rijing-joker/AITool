"use strict";

// CLIProxyAPI v8.0.48 structured usage, numeric metadata only.
const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};
function numbers(value, fields) {
  const result = {};
  for (const field of fields) {
    const raw = value?.[field];
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) result[field] = raw;
  }
  return result;
}
const TOOLS = ["web_search_calls", "web_search_queries", "web_fetch_calls", "num_search_results", "num_sources_used", "num_server_side_tools_used", "tool_calls_requested", "tool_calls_executed", "x_search_calls", "x_posts_fetched", "x_users_fetched", "code_execution_calls", "file_search_calls", "mcp_calls", "document_search_calls", "image_generation_calls"];
const COST = ["cost", "cost_in_usd_ticks", "upstream_inference_cost", "upstream_inference_prompt_cost", "upstream_inference_completions_cost"];
const CACHE = ["ephemeral_5m_input_tokens", "ephemeral_30m_input_tokens", "ephemeral_1h_input_tokens", "ephemeral_12h_input_tokens"];
const ITERATION = ["input_tokens", "output_tokens", "thinking_tokens", "reasoning_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "cache_creation_5m_tokens", "cache_creation_1h_tokens"];
function textFields(value, fields) {
  const out = {};
  for (const field of fields) if (typeof value?.[field] === "string" && value[field].length <= 128 && !/[\r\n\0]/.test(value[field])) out[field] = value[field];
  return out;
}
function cache(value) {
  const out = { ...numbers(value, CACHE), ...textFields(value, ["mode", "ttl", "retention"]) };
  const ttl = numbers(object(value?.by_ttl), ["5m", "30m", "1h", "12h"]);
  if (Object.keys(ttl).length) out.by_ttl = ttl;
  return out;
}
function normalizeDetails(record) {
  const old = object(record.usageDetails), out = {};
  const add = (key, value) => { if (Object.keys(value).length) out[key] = value; };
  add("modalities", numbers({ ...old.modalities, ...record.tokens }, ["text_input_tokens", "image_input_tokens", "audio_input_tokens", "video_input_tokens", "file_input_tokens", "cached_text_tokens", "cached_image_tokens", "cached_audio_tokens", "text_output_tokens", "image_output_tokens", "audio_output_tokens", "accepted_prediction_tokens", "rejected_prediction_tokens"]));
  add("cache", cache(record.cache_details ?? old.cache));
  add("tools", numbers(record.tool_usage_details ?? old.tools, TOOLS));
  add("media", numbers(record.media_counts ?? old.media, ["prompt_media", "completion_media", "prompt_audio", "audio_seconds"]));
  const imageFields = ["size", "resolution", "image_size", "aspect_ratio", "quality", "background", "output_format", "response_format", "mime_type", "input_fidelity"];
  add("image", textFields(record.image_details ?? old.image, imageFields));
  add("requestedImage", textFields(record.requested_image_details ?? old.requestedImage, imageFields));
  const costs = record.cost_details ?? old.cost;
  const cost = numbers(costs, COST);
  if (typeof costs?.is_byok === "boolean") cost.is_byok = costs.is_byok;
  add("cost", cost);
  const iterations = record.iterations ?? old.iterations;
  if (Array.isArray(iterations)) out.iterations = iterations.slice(0, 256).map(value => ({ ...numbers(value, ITERATION), ...textFields(value, ["type", "model"]) })).filter(value => Object.keys(value).length);
  for (const [raw, key] of [["response_service_tier", "responseServiceTier"], ["upstream_service_tier", "upstreamServiceTier"], ["speed", "speed"], ["inference_geo", "inferenceGeo"]]) {
    const value = record[raw] ?? old[key];
    if (typeof value === "string" && value.length <= 128 && !/[\r\n\0]/.test(value)) out[key] = value;
  }
  return Object.keys(out).length ? out : null;
}
function oneHourTokens(record, total) {
  const tokens = object(record.tokens);
  const value = tokens.cacheCreation1hTokens ?? tokens.cache_creation_1h_tokens ?? tokens.cache_creation_1h_input_tokens
    ?? record.usageDetails?.cache?.ephemeral_1h_input_tokens ?? record.cache_details?.ephemeral_1h_input_tokens ?? record.cache_details?.by_ttl?.["1h"];
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? Math.min(total, value) : null;
}
module.exports = { normalizeDetails, oneHourTokens };
