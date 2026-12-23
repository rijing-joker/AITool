// Bounded streaming text probe. Health has no analytics side effects.
const { jsonHasText, hasError, createDecoder, createBudgetEvidence } = require("./health-stream");
const session = require("../commandcode-session");
const MAX_STREAM_BYTES = 256 * 1024;
const MAX_PROBE_CONCURRENCY = 4;
const SUPPORTED_PROTOCOLS = new Set(["openai-chat", "openai-responses", "claude", "gemini", "interactions"]);
let activeProbes = 0;
const waiters = [];

function acquireSlot(signal) {
  signal.throwIfAborted();
  if (activeProbes < MAX_PROBE_CONCURRENCY) { activeProbes++; return Promise.resolve(); }
  return new Promise((resolve, reject) => {
    const waiter = { resolve: () => { signal.removeEventListener("abort", abort); resolve(); } };
    const abort = () => {
      const index = waiters.indexOf(waiter);
      if (index >= 0) waiters.splice(index, 1);
      reject(signal.reason);
    };
    waiters.push(waiter);
    signal.addEventListener("abort", abort, { once: true });
  });
}
function releaseSlot() {
  const next = waiters.shift();
  if (next) next.resolve(); // Transfer the reserved slot, without a race.
  else activeProbes--;
}
function isStreamingContentType(type) {
  return /text\/event-stream|application\/x-ndjson|application\/json-seq/i.test(type);
}
async function probe(request, { signal } = {}) {
  let parsed;
  try { parsed = new URL(String(request?.url || "").trim()); }
  catch { throw new Error("Invalid health check URL"); }
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Health checks support only HTTP or HTTPS URLs");
  const protocol = String(request?.protocol || "");
  if (!SUPPORTED_PROTOCOLS.has(protocol)) throw new Error("Unsupported health check protocol");
  const data = String(request?.data || "");
  if (Buffer.byteLength(data, "utf8") > 64 * 1024) throw new Error("Health check request body is too large");
  const timeoutMs = Math.min(120_000, Math.max(1_000, Number(request?.timeoutMs) || 15_000));
  const proxyUrl = String(request?.proxyUrl || "").trim();
  const direct = /^(direct|none)$/i.test(proxyUrl);
  if (proxyUrl && !direct && !/^https?:/i.test(proxyUrl)) throw new Error("Health checks support only http(s) proxy URLs");
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("Health check timed out")), timeoutMs);
  let acquired = false, dispatcher, reader;
  try {
    await acquireSlot(controller.signal);
    acquired = true;
    controller.signal.throwIfAborted();
    let doFetch = fetch;
    if (proxyUrl) {
      // npm-undici dispatchers must use the matching fetch, including direct.
      const { Agent, ProxyAgent, fetch: undiciFetch } = require("undici");
      dispatcher = direct ? new Agent() : new ProxyAgent(proxyUrl);
      doFetch = undiciFetch;
    }
    const startedAt = process.hrtime.bigint();
    const elapsed = () => Math.max(1, Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6));
    let response;
    // Probes reach the provider directly, so the core's session rule cannot
    // cover Command Code; a fresh conversation id is sent unless one is set.
    let header = { ...(request?.header || {}) };
    if (session.isCommandCodeUrl(parsed)) {
      const configured = session.headerValue(header);
      // The dashboard passes saved headers through. Only the core expands
      // its placeholder, so resolve it here for this direct request.
      if (configured == null || configured.trim().toUpperCase() === session.CORE_RULE) {
        header = session.withSessionHeader(header);
      }
    }
    try {
      response = await doFetch(parsed, {
        method: "POST", headers: header, body: data,
        signal: controller.signal, redirect: "manual", ...(dispatcher ? { dispatcher } : {}),
      });
    } catch (error) {
      controller.signal.throwIfAborted();
      throw new Error(`Health check request failed: ${error?.cause?.code || error?.message || error}`);
    }
    // Do not echo an upstream body: it can contain credentials or prompts.
    if (!response.ok) {
      const status = response.status;
      let refused = "";
      if (status === 400 && response.body) {
        const refusalReader = response.body.getReader();
        try { const chunk = await refusalReader.read(); if (!chunk.done) refused = new TextDecoder().decode(chunk.value); }
        catch { refused = ""; }
        finally { await refusalReader.cancel().catch(() => {}); }
      } else await response.body?.cancel();
      if (session.isSessionRequired(status, refused)) throw new Error("Upstream requires a Command Code session id (session_id_required)");
      throw new Error(`Upstream returned HTTP ${status}`);
    }
    const contentType = response.headers.get("content-type") || "";
    if (!isStreamingContentType(contentType)) { await response.body?.cancel(); throw new Error("Upstream did not return a streaming response; time to first token cannot be measured"); }
    reader = response.body.getReader();
    const decoder = createDecoder(contentType), budget = createBudgetEvidence(protocol);
    let receivedBytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      controller.signal.throwIfAborted();
      receivedBytes += value?.byteLength ?? 0;
      if (receivedBytes > MAX_STREAM_BYTES) throw new Error("Health check did not receive the model's first token within the limit");
      const events = decoder.push(value, done);
      if (events.some(hasError)) throw Object.assign(new Error("Upstream returned a health check error"), { code: "upstream-error" });
      for (const event of events) budget.observe(event);
      if (events.some(event => jsonHasText(protocol, event))) {
        const latency = elapsed();
        return { firstTokenLatencyMs: latency, responseLatencyMs: latency, budgetExhausted: false };
      }
      if (done) {
        if (budget.exhausted) return { responseLatencyMs: elapsed(), budgetExhausted: true };
        throw Object.assign(new Error("Health check did not receive the model's first text token"), { code: "no-text-output" });
      }
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    controller.abort();
    if (reader) await reader.cancel().catch(() => {});
    if (dispatcher) await dispatcher.close().catch(() => {});
    if (acquired) releaseSlot();
  }
}
module.exports = { probe };
