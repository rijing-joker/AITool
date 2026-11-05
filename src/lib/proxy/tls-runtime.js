"use strict";
const http = require("node:http"), https = require("node:https"), crypto = require("node:crypto"), path = require("node:path"), fs = require("node:fs/promises");
const { pipeline } = require("node:stream/promises"), { Transform } = require("node:stream");
const service = require("./tls-proxy");
function safePath(raw) {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//")) return null;
  let url, decoded; try { url = new URL(raw, "http://local"); decoded = decodeURIComponent(url.pathname); } catch { return null; }
  if (decoded.includes("\\") || decoded.split("/").some(part => part === ".." || part === ".") || /[\x00-\x1f]/.test(decoded) || !/^\/v(?:1|1beta)\//.test(decoded)) return null;
  return url.pathname + url.search;
}
function headers(raw) { const drop = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "host", ...String(raw.connection || "").split(",").map(name => name.trim().toLowerCase())]); return Object.fromEntries(Object.entries(raw).filter(([name]) => !drop.has(name.toLowerCase()))); }
function createProxy(config, certificates, corePort) {
  const active = new Set();
  const server = https.createServer({ ...certificates, minVersion: "TLSv1.2", handshakeTimeout: 10000, maxHeaderSize: 16384 }, (req, res) => {
    const route = safePath(req.url); if (!route) { req.resume(); res.writeHead(404); return res.end(); }
    if (!["GET", "POST", "DELETE"].includes(req.method)) { req.resume(); res.writeHead(405); return res.end(); }
    if (active.size >= 64) { req.resume(); res.writeHead(503); return res.end(); }
    const controller = new AbortController(); active.add(controller);
    const cancel = () => { if (!res.writableEnded) controller.abort(); }; res.on("close", cancel); req.on("aborted", cancel);
    let bytes = 0;
    const limiter = new Transform({ transform(chunk, _encoding, done) { bytes += chunk.length; done(bytes > 32 * 1024 * 1024 ? new Error("Request too large") : null, chunk); } });
    const upstream = http.request({ hostname: "127.0.0.1", port: corePort, path: route, method: req.method, headers: headers(req.headers), signal: controller.signal, agent: false }, response => {
      res.writeHead(response.statusCode, headers(response.headers)); pipeline(response, res, { signal: controller.signal }).catch(() => res.destroy());
    });
    const timer = setTimeout(() => controller.abort(), 120000);
    const finish = () => { clearTimeout(timer); active.delete(controller); };
    res.once("close", finish);
    upstream.on("error", () => { if (!res.headersSent) { res.writeHead(controller.signal.aborted ? 504 : 502); res.end(); } else res.destroy(); });
    pipeline(req, limiter, upstream, { signal: controller.signal }).catch(() => { controller.abort(); res.destroy(); });
  });
  server.on("upgrade", (_req, socket) => socket.end("HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"));
  server.requestTimeout = 120000; server.headersTimeout = 15000; server.keepAliveTimeout = 5000;
  server.stop = () => { for (const controller of active) controller.abort(); server.close(); server.closeAllConnections(); };
  return server;
}
async function main() {
  const options = { root: process.env.AITOOL_TLS_ROOT }, config = await service.settings(options), certificates = await service.certificate(config);
  const proxy = createProxy(config, certificates, Number(process.env.AITOOL_TLS_CORE_PORT));
  const metadata = { pid: process.pid, revision: service.revision(config), expiresAt: certificates.expiresAt };
  let stopping = false;
  const close = () => { if (stopping) return; stopping = true; proxy.stop(); control.close(); control.closeAllConnections(); };
  const control = http.createServer((req, res) => {
    const actual = Buffer.from(req.headers.authorization || ""), expected = Buffer.from(`Bearer ${config.token}`);
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) { req.resume(); res.writeHead(401); return res.end(); }
    res.setHeader("content-type", "application/json");
    if (req.url === "/health" && req.method === "GET") res.end(JSON.stringify(metadata));
    else if (req.url === "/shutdown" && req.method === "POST") { res.end(JSON.stringify(metadata)); setImmediate(close); }
    else { res.writeHead(404); res.end(); }
  });
  const listen = (server, port, host) => new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, host, resolve); });
  try { await listen(proxy, config.port, config.host); await listen(control, 0, "127.0.0.1"); await require("../fs").writeFileAtomic(path.join(service.root(options), "runtime.json"), JSON.stringify({ ...metadata, controlPort: control.address().port }), { mode: 0o600 }); }
  catch (error) { close(); throw error; }
  control.on("close", async () => { const file = path.join(service.root(options), "runtime.json"); const current = JSON.parse(await fs.readFile(file, "utf8").catch(() => "{}")); if (current.pid === process.pid) await fs.rm(file, { force: true }); });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, close);
}
if (require.main === module) main().catch(() => { process.exitCode = 1; });
module.exports = { safePath, headers, createProxy };
