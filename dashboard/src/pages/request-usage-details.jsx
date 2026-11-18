import React from "react";
import { copy } from "../lib/copy";
const labels = {
  "ephemeral_5m_input_tokens": () => copy("proxy.requests.usage.ephemeral_5m_input_tokens"),
  "ephemeral_30m_input_tokens": () => copy("proxy.requests.usage.ephemeral_30m_input_tokens"),
  "ephemeral_1h_input_tokens": () => copy("proxy.requests.usage.ephemeral_1h_input_tokens"),
  "ephemeral_12h_input_tokens": () => copy("proxy.requests.usage.ephemeral_12h_input_tokens"),
  "mode": () => copy("proxy.requests.usage.mode"),
  "ttl": () => copy("proxy.requests.usage.ttl"),
  "retention": () => copy("proxy.requests.usage.retention"),
  "cost": () => copy("proxy.requests.usage.cost"),
  "cost_in_usd_ticks": () => copy("proxy.requests.usage.cost_in_usd_ticks"),
  "upstream_inference_cost": () => copy("proxy.requests.usage.upstream_inference_cost"),
  "upstream_inference_prompt_cost": () => copy("proxy.requests.usage.upstream_inference_prompt_cost"),
  "upstream_inference_completions_cost": () => copy("proxy.requests.usage.upstream_inference_completions_cost"),
  "is_byok": () => copy("proxy.requests.usage.is_byok"),
  "upstreamServiceTier": () => copy("proxy.requests.usage.upstreamServiceTier"),
  "speed": () => copy("proxy.requests.usage.speed"),
  "inferenceGeo": () => copy("proxy.requests.usage.inferenceGeo"),
  "web_search_calls": () => copy("proxy.requests.usage.web_search_calls"),
  "web_search_queries": () => copy("proxy.requests.usage.web_search_queries"),
  "web_fetch_calls": () => copy("proxy.requests.usage.web_fetch_calls"),
  "num_search_results": () => copy("proxy.requests.usage.num_search_results"),
  "num_sources_used": () => copy("proxy.requests.usage.num_sources_used"),
  "num_server_side_tools_used": () => copy("proxy.requests.usage.num_server_side_tools_used"),
  "tool_calls_requested": () => copy("proxy.requests.usage.tool_calls_requested"),
  "tool_calls_executed": () => copy("proxy.requests.usage.tool_calls_executed"),
  "x_search_calls": () => copy("proxy.requests.usage.x_search_calls"),
  "x_posts_fetched": () => copy("proxy.requests.usage.x_posts_fetched"),
  "x_users_fetched": () => copy("proxy.requests.usage.x_users_fetched"),
  "code_execution_calls": () => copy("proxy.requests.usage.code_execution_calls"),
  "file_search_calls": () => copy("proxy.requests.usage.file_search_calls"),
  "mcp_calls": () => copy("proxy.requests.usage.mcp_calls"),
  "document_search_calls": () => copy("proxy.requests.usage.document_search_calls"),
  "image_generation_calls": () => copy("proxy.requests.usage.image_generation_calls"),
  "prompt_media": () => copy("proxy.requests.usage.prompt_media"),
  "completion_media": () => copy("proxy.requests.usage.completion_media"),
  "prompt_audio": () => copy("proxy.requests.usage.prompt_audio"),
  "audio_seconds": () => copy("proxy.requests.usage.audio_seconds"),
  "size": () => copy("proxy.requests.usage.size"),
  "resolution": () => copy("proxy.requests.usage.resolution"),
  "image_size": () => copy("proxy.requests.usage.image_size"),
  "aspect_ratio": () => copy("proxy.requests.usage.aspect_ratio"),
  "quality": () => copy("proxy.requests.usage.quality"),
  "background": () => copy("proxy.requests.usage.background"),
  "output_format": () => copy("proxy.requests.usage.output_format"),
  "response_format": () => copy("proxy.requests.usage.response_format"),
  "mime_type": () => copy("proxy.requests.usage.mime_type"),
  "input_fidelity": () => copy("proxy.requests.usage.input_fidelity"),
  "input_tokens": () => copy("proxy.requests.usage.input_tokens"),
  "output_tokens": () => copy("proxy.requests.usage.output_tokens"),
  "thinking_tokens": () => copy("proxy.requests.usage.thinking_tokens"),
  "reasoning_tokens": () => copy("proxy.requests.usage.reasoning_tokens"),
  "cache_read_input_tokens": () => copy("proxy.requests.usage.cache_read_input_tokens"),
  "cache_creation_input_tokens": () => copy("proxy.requests.usage.cache_creation_input_tokens"),
  "cache_creation_5m_tokens": () => copy("proxy.requests.usage.cache_creation_5m_tokens"),
  "cache_creation_1h_tokens": () => copy("proxy.requests.usage.cache_creation_1h_tokens"),
  "type": () => copy("proxy.requests.usage.type"),
  "model": () => copy("proxy.requests.usage.model"),
};
const valueText = value => typeof value === "number" ? value.toLocaleString(undefined, { maximumFractionDigits: 8 }) : typeof value === "boolean" ? copy(value ? "proxy.requests.usage.yes" : "proxy.requests.usage.no") : String(value);
function Fields({ value }) {
  const rows = Object.entries(value || {}).flatMap(([key, entry]) => key === "by_ttl" ? Object.entries(entry).map(([ttl, count]) => [`ephemeral_${ttl}_input_tokens`, count]) : [[key, entry]]).filter(([key, entry]) => { return labels[key] && entry != null && typeof entry !== "object"; });
  return rows.length ? <dl className="grid grid-cols-2 gap-x-6 gap-y-3 lg:grid-cols-4">{rows.map(([key, entry], index) => <div key={`${key}-${index}`} className="min-w-0"><dt className="text-xs text-oai-gray-600 dark:text-oai-gray-400">{labels[key]()}</dt><dd className="mt-1 break-words text-sm tabular-nums [overflow-wrap:anywhere]">{valueText(entry)}</dd></div>)}</dl> : null;
}
export function RequestUsageDetails({ details, cache1h }) {
  if (!details && cache1h == null) return null;
  const info = details || {};
  return <section className="mt-4 space-y-4 border-t border-oai-gray-200 pt-4 dark:border-oai-gray-700" aria-label={copy("proxy.requests.usage.title")}>
    <div><h3 className="text-sm font-medium">{copy("proxy.requests.usage.title")}</h3><p className="mt-1 max-w-[72ch] text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy("proxy.requests.usage.hint")}</p></div>
    {cache1h != null ? <p className="text-sm tabular-nums">{copy("proxy.requests.usage.cache1h")}: {valueText(cache1h)}</p> : null}
    <Fields value={{ ...info.cache, ...info.tools, ...info.media, ...info.image, ...info.cost, upstreamServiceTier: info.responseServiceTier || info.upstreamServiceTier, speed: info.speed, inferenceGeo: info.inferenceGeo }} />
    {info.requestedImage ? <div className="space-y-2"><h4 className="text-sm font-medium">{copy("proxy.requests.usage.requested")}</h4><Fields value={info.requestedImage} /></div> : null}
    {info.iterations?.length ? <details><summary className="min-h-10 cursor-pointer text-sm font-medium">{copy("proxy.requests.usage.iterations")} ({info.iterations.length})</summary><ol className="max-h-80 divide-y divide-oai-gray-200 overflow-y-auto dark:divide-oai-gray-700">{info.iterations.map((iteration, index) => <li key={index} className="py-3"><Fields value={iteration} /></li>)}</ol></details> : null}
  </section>;
}
