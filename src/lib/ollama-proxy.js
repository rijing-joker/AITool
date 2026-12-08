"use strict";

// TokenTracker d0ff085b (MIT). An opt-in additional listener observes token
// counts without changing the Ollama installation or its listening address.

const http = require("node:http");
const { randomUUID } = require("node:crypto");
const { StringDecoder } = require("node:string_decoder");
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_LISTEN_PORT = 11435;
const DEFAULT_UPSTREAM = "http://127.0.0.1:11434";
const LEDGER_FILE = "ollama-usage.jsonl";
// A non-streamed answer is one JSON line; past this we stop sniffing (relay continues).
const MAX_LINE_BYTES = 8 * 1024 * 1024;
// OpenAI-compatible request bodies are buffered only to add stream_options;
// larger bodies are relayed as-is (usage then depends on the client asking).
const MAX_INSPECTED_REQUEST_BYTES = 8 * 1024 * 1024;
const USAGE_PATHS = new Set([
  "/api/chat",
  "/api/generate",
  "/api/embed",
  "/api/embeddings",
  "/v1/chat/completions",
  "/v1/completions",
  "/v1/embeddings",
  "/v1/messages",
]);
// OpenAI-compatible streams only carry usage when the client asks for it.
const OPENAI_STREAM_PATHS = new Set(["/v1/chat/completions", "/v1/completions"]);

function resolveOllamaLedgerPath(trackerDir) {
  return path.join(trackerDir, LEDGER_FILE);
}

const CONFIG_FILE = "ollama-proxy.json";

function configValue(value = {}) {
  const port = Number(value.port ?? DEFAULT_LISTEN_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Choose an Ollama proxy port between 1 and 65535");
  let upstream;
  try { upstream = new URL(value.upstream ?? DEFAULT_UPSTREAM); } catch { throw new Error("Enter a valid Ollama upstream URL"); }
  if (upstream.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(upstream.hostname) ||
      upstream.username || upstream.password || upstream.pathname !== "/" || upstream.search || upstream.hash ||
      Number(upstream.port || 80) === port) throw new Error("Use a distinct local HTTP Ollama upstream port");
  if (upstream.hostname === "localhost") upstream.hostname = "127.0.0.1";
  return { enabled: value.enabled === true, port, upstream: upstream.origin };
}

function readOllamaProxyConfig(trackerDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(trackerDir, CONFIG_FILE), "utf8"));
    return configValue(raw);
  } catch (_e) {
    return configValue();
  }
}

async function writeOllamaProxyConfig(trackerDir, patch) {
  const file = path.join(trackerDir, CONFIG_FILE);
  const { withFileLock, writeFileAtomic, ensureDir } = require("./fs");
  await ensureDir(trackerDir);
  return withFileLock(file, async () => {
    const updated = configValue({ ...readOllamaProxyConfig(trackerDir), ...patch });
    await writeFileAtomic(file, JSON.stringify(updated, null, 2) + "\n", { mode: 0o600 });
    return updated;
  });
}

function toCount(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

// Folds one JSON object from an Ollama / OpenAI / Anthropic-compatible response
// into `usage` ({ model, input, output }). Returns nothing; mutates usage.
function absorbUsageObject(obj, usage) {
  if (!obj || typeof obj !== "object") return;
  if (obj.remote_host || obj.remote_model) usage.remote = true;
  if (typeof obj.model === "string" && obj.model) usage.model = obj.model;
  // Ollama native: the final object (done: true) carries the counts.
  if (obj.done === true || obj.prompt_eval_count != null || obj.eval_count != null) {
    if (obj.prompt_eval_count != null) usage.input = toCount(obj.prompt_eval_count);
    if (obj.eval_count != null) usage.output = toCount(obj.eval_count);
  }
  // Anthropic-compatible /v1/messages stream.
  if (obj.type === "message_start" && obj.message) {
    if (typeof obj.message.model === "string") usage.model = obj.message.model;
    if (obj.message.usage) {
      usage.input = toCount(obj.message.usage.input_tokens);
      usage.output = Math.max(usage.output, toCount(obj.message.usage.output_tokens));
    }
  }
  const u = obj.usage;
  if (u && typeof u === "object") {
    if (u.prompt_tokens != null || u.completion_tokens != null) {
      usage.input = toCount(u.prompt_tokens);
      usage.output = toCount(u.completion_tokens);
    } else {
      if (u.input_tokens != null) usage.input = toCount(u.input_tokens);
      if (u.output_tokens != null) usage.output = toCount(u.output_tokens);
    }
  }
}

// Incremental line splitter over NDJSON / SSE / plain JSON response bodies.
function createUsageSniffer() {
  const usage = { model: null, input: 0, output: 0 };
  let partial = "";
  let overflow = false;
  // Keeps multi-byte characters intact when they straddle two chunks.
  const decoder = new StringDecoder("utf8");
  const handleLine = (line) => {
    let text = line.trim();
    if (text.startsWith("data:")) text = text.slice(5).trim();
    if (!text || text[0] !== "{") return;
    try {
      absorbUsageObject(JSON.parse(text), usage);
    } catch (_e) {}
  };
  return {
    write(chunk) {
      if (overflow) return;
      partial += decoder.write(chunk);
      const lines = partial.split("\n");
      partial = lines.pop();
      for (const line of lines) handleLine(line);
      if (partial.length > MAX_LINE_BYTES) {
        overflow = true;
        partial = "";
      }
    },
    end() {
      if (!overflow) partial += decoder.end();
      if (!overflow && partial) handleLine(partial);
      partial = "";
      return usage;
    },
  };
}

// Model ids come from upstream responses: keep them a short, single printable line.
function cleanModelId(model) {
  return String(model || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200);
}

function appendUsage(ledgerPath, { model: rawModel, input, output, endpoint, remote, at = new Date() }) {
  const model = cleanModelId(rawModel);
  if (!model || remote || /[:-]cloud(?:$|[:-])/i.test(model) || input + output <= 0) return false;
  const line = JSON.stringify({
    id: randomUUID(),
    at: at.toISOString(),
    model,
    input_tokens: input,
    output_tokens: output,
    endpoint,
  });
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  const fd = fs.openSync(ledgerPath, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | (fs.constants.O_NOFOLLOW || 0), 0o600);
  try { if (fs.fstatSync(fd).isFile()) fs.writeFileSync(fd, line + "\n", "utf8"); }
  finally { fs.closeSync(fd); }
  return true;
}

// Asks OpenAI-compatible streams for their final usage chunk. Returns the
// original buffer when the body is not a JSON object or already decides.
function withStreamUsage(body) {
  try {
    const parsed = JSON.parse(body.toString("utf8"));
    if (!parsed || parsed.stream !== true || parsed.stream_options) return body;
    parsed.stream_options = { include_usage: true };
    return Buffer.from(JSON.stringify(parsed), "utf8");
  } catch (_e) {
    return body;
  }
}

function sendBadGateway(res, error) {
  if (res.headersSent) {
    res.destroy(error);
    return;
  }
  res.writeHead(502, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "AiTool could not reach the local Ollama upstream" }));
}

function createOllamaProxyHandler({ upstream = DEFAULT_UPSTREAM, ledgerPath, onError = () => {} } = {}) {
  const fixed = new URL(upstream);
  const localHost = value => {
    try { return ["127.0.0.1", "localhost", "[::1]"].includes(new URL(value).hostname); }
    catch { return false; }
  };
  return (req, res) => {
    if (!localHost(`http://${req.headers.host}`) || req.headers.origin && !localHost(req.headers.origin)) { req.resume(); res.writeHead(403); res.end(); return; }
    if (!req.url?.startsWith("/") || req.url.startsWith("//")) { req.resume(); res.writeHead(400); res.end(); return; }
    const pathname = (req.url || "/").split("?")[0];
    const sniff = USAGE_PATHS.has(pathname) && req.method === "POST";
    // body: a rewritten buffer to send as-is; prefix: chunks already read from
    // req before the rest is piped; neither: pipe req straight through.
    const forward = ({ body, prefix } = {}) => {
      const headers = { ...req.headers, host: fixed.host };
      if (sniff) headers["accept-encoding"] = "identity";
      if (body) {
        headers["content-length"] = String(body.length);
        delete headers["transfer-encoding"];
      }
      const upstreamReq = http.request(
        { hostname: fixed.hostname.replace(/^\[|\]$/g, ""), port: fixed.port, method: req.method, path: req.url, headers },
        (upstreamRes) => {
          res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
          const sniffer = sniff && upstreamRes.statusCode === 200 ? createUsageSniffer() : null;
          upstreamRes.on("data", (chunk) => {
            if (sniffer) sniffer.write(chunk);
            // Honor a slow client instead of buffering the whole answer in memory.
            if (!res.write(chunk)) {
              upstreamRes.pause();
              res.once("drain", () => upstreamRes.resume());
            }
          });
          upstreamRes.on("end", () => {
            res.end();
            if (!sniffer) return;
            try {
              appendUsage(ledgerPath, { ...sniffer.end(), endpoint: pathname });
            } catch (e) {
              onError(e);
            }
          });
          upstreamRes.on("error", (e) => res.destroy(e));
        },
      );
      upstreamReq.setTimeout(120000, () => upstreamReq.destroy());
      upstreamReq.on("error", (e) => sendBadGateway(res, e));
      res.on("close", () => {
        if (!res.writableFinished) upstreamReq.destroy();
      });
      if (body) {
        upstreamReq.end(body);
        return;
      }
      for (const chunk of prefix || []) upstreamReq.write(chunk);
      req.pipe(upstreamReq);
    };

    if (!OPENAI_STREAM_PATHS.has(pathname) || req.method !== "POST") {
      forward();
      return;
    }
    const chunks = [];
    let size = 0;
    const onData = (chunk) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size <= MAX_INSPECTED_REQUEST_BYTES) return;
      req.off("data", onData);
      req.off("end", onEnd);
      forward({ prefix: chunks });
    };
    const onEnd = () => forward({ body: withStreamUsage(Buffer.concat(chunks)) });
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", (e) => sendBadGateway(res, e));
  };
}

function createOllamaProxyServer(options) {
  const server = http.createServer(createOllamaProxyHandler(options));
  server.on("upgrade", (_, socket) => socket.destroy());
  return server;
}

function manageOllamaProxy(trackerDir, onError = () => {}) {
  let server, listeningConfig;
  const stop = () => {
    if (!server) return;
    server.close(); server.closeAllConnections(); server = null;
  };
  const update = () => {
    const config = readOllamaProxyConfig(trackerDir), identity = JSON.stringify(config);
    if (identity === listeningConfig) return;
    listeningConfig = identity;
    stop();
    if (!config.enabled) return;
    server = createOllamaProxyServer({ upstream: config.upstream, ledgerPath: resolveOllamaLedgerPath(trackerDir), onError });
    server.on("error", onError);
    server.listen(config.port, "127.0.0.1");
  };
  update();
  const interval = setInterval(update, 2000);
  interval.unref();
  return () => { clearInterval(interval); stop(); };
}

module.exports = { configValue, readOllamaProxyConfig, writeOllamaProxyConfig, createOllamaProxyServer,
  resolveOllamaLedgerPath, manageOllamaProxy };
