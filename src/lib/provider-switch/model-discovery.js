"use strict";

const MAX_MODELS = 500;
const MAX_PAGES = 10;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const credentialError = message => Object.assign(new Error(message), { code: "MODEL_DISCOVERY_CREDENTIALS" });

function isGeminiNative(app, apiFormat) {
  return ["gemini_native", "google-generative-ai", "google_genai"].includes(apiFormat)
    || (app === "gemini" && !apiFormat);
}

// new-api style relays tag each listed model with supported_endpoint_types,
// primary type first. A model whose primary type is image, video, embeddings or
// rerank fails every message when chosen as a chat model (cc-switch 9f6bd577).
// A missing field, an unexpected shape, an empty list or an unknown primary
// type keeps the model, so providers without the field behave as before.
const NON_CHAT_ENDPOINT_TYPES = new Set(["image-generation", "openai-video", "embeddings", "jina-rerank"]);

function withoutNonChatModels(payload) {
  if (!Array.isArray(payload?.data)) return payload;
  return {
    ...payload,
    data: payload.data.filter(model => {
      const types = model?.supported_endpoint_types;
      return !(Array.isArray(types) && types.length && NON_CHAT_ENDPOINT_TYPES.has(types[0]));
    }),
  };
}

function geminiModelsUrl(base, explicit, isFullUrl) {
  let url;
  const hasExplicit = /^https?:\/\//.test(explicit);
  try { url = new URL(hasExplicit ? explicit : base); }
  catch { throw new Error("Gemini model list URL is invalid"); }
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Gemini model list URL must use HTTP or HTTPS");
  if (!hasExplicit && !isFullUrl) {
    url.pathname = url.pathname.replace(/\/+$/, "").replace(/\/v1(?:beta)?$/, "") + "/v1beta/models";
    if (!url.searchParams.has("pageSize")) url.searchParams.set("pageSize", "1000");
  }
  return url;
}

function displayUrl(value) {
  let url;
  try { url = new URL(value); } catch { return "invalid URL"; }
  url.username = ""; url.password = "";
  for (const key of [...url.searchParams.keys()]) if (/key|token|secret|auth/i.test(key)) url.searchParams.set(key, "[redacted]");
  return url.toString();
}

async function readJsonLimited(response, limit = MAX_RESPONSE_BYTES, label = "Gemini") {
  if (!response.body) return response.json(); // Small synthetic test transports.
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > limit) throw new Error(label + " model list response exceeds the byte limit");
    chunks.push(Buffer.from(chunk));
  }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new Error(label + " model list response is not valid JSON"); }
}

async function fetchGeminiModels({ url, keyFor, headers: overrides, extractModelIds, signal, fetchImpl = fetch }) {
  const initial = new URL(url), next = new URL(url);
  const models = new Set(), seenTokens = new Set();
  signal ||= AbortSignal.timeout(10000);
  for (let page = 0; page < MAX_PAGES; page++) {
    const headers = { Accept: "application/json", ...overrides };
    const key = keyFor(next);
    if (key && /[^\x20-\x7e]/.test(key)) throw credentialError("Gemini API key contains invalid characters");
    if (key) headers["x-goog-api-key"] = key;
    // Pagination changes only the query of this origin, never credential routing.
    const response = await fetchImpl(next.toString(), { headers, signal, redirect: "manual" });
    if (!response.ok) {
      const body = await readJsonLimited(response, 64 * 1024).catch(() => null);
      if (response.status === 400 && JSON.stringify(body).includes("API_KEY_INVALID")) {
        throw credentialError("Gemini API key is invalid (HTTP 400 API_KEY_INVALID)");
      }
      throw new Error(`Gemini model list failed (HTTP ${response.status})`);
    }
    const payload = await readJsonLimited(response);
    for (const model of extractModelIds(payload) || []) {
      models.add(model);
      if (models.size >= MAX_MODELS) return { url: displayUrl(initial), models: [...models] };
    }
    const token = payload?.nextPageToken;
    if (token == null || token === "") {
      if (!models.size) throw new Error("Gemini returned no available models");
      return { url: displayUrl(initial), models: [...models] };
    }
    if (typeof token !== "string" || token.length > 8192 || seenTokens.has(token)) {
      throw new Error("Gemini model list returned an invalid or repeated page token");
    }
    seenTokens.add(token);
    next.searchParams.set("pageToken", token);
  }
  throw new Error("Gemini model list exceeds the pagination limit");
}

// Anthropic-compatible gateways use has_more/last_id. The cursor is data,
// never a URL. Keep the original origin, headers, filters and abort budget.
async function fetchCompatibleModels({ url, headers, extractModelIds, signal, fetchImpl = fetch }) {
  const models = new Set(), cursors = new Set();
  const limits = ["1000", "100", null];
  const next = new URL(url);
  const result = partial => ({ url: displayUrl(url), models: [...models], ...(partial ? { partial: true } : {}) });
  let limit = 0, idBytes = 0;
  for (let page = 0; page <= 20; page++) {
    let payload;
    try {
      for (;;) {
        signal?.throwIfAborted();
        const response = await fetchImpl(next.toString(), { headers, signal, redirect: "manual" });
        if (response.ok) {
          payload = await readJsonLimited(response, MAX_RESPONSE_BYTES, "Provider");
          break;
        }
        await response.body?.cancel?.().catch(() => {});
        if (page && [400, 422].includes(response.status) && limit + 1 < limits.length) {
          limit++;
          if (limits[limit]) next.searchParams.set("limit", limits[limit]);
          else next.searchParams.delete("limit");
          continue;
        }
        throw new Error("Model list failed (HTTP " + response.status + ")");
      }
    } catch (error) {
      if ((signal?.aborted && signal.reason?.name !== "TimeoutError") || !models.size) throw error;
      return result(true);
    }
    const ids = extractModelIds(withoutNonChatModels(payload));
    if (!ids) {
      if (models.size) return result(true);
      throw new Error("Provider returned no model list");
    }
    const before = models.size;
    for (const id of ids) {
      if (typeof id !== "string" || !id.trim() || id.length > 8192 || models.has(id)) continue;
      idBytes += Buffer.byteLength(id);
      if (models.size >= 5000 || idBytes > MAX_RESPONSE_BYTES) return result(true);
      models.add(id);
    }
    if (payload.has_more !== true) return result(false);
    const cursor = payload.last_id;
    if (typeof cursor !== "string" || !cursor.trim() || cursor.length > 8192 || cursors.has(cursor)
        || (page && ids.length && before === models.size)) return result(true);
    cursors.add(cursor);
    next.searchParams.set("after_id", cursor);
    if (limits[limit]) next.searchParams.set("limit", limits[limit]);
    else next.searchParams.delete("limit");
  }
  return result(true);
}

module.exports = { displayUrl, fetchCompatibleModels, isGeminiNative, geminiModelsUrl, fetchGeminiModels, withoutNonChatModels };
