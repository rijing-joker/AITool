"use strict";
// Official Linux CLI; synthetic API key and loopback Gemini responses only.
// Native directories are explicitly isolated. No first-run terms are accepted.
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os"), http = require("node:http"), assert = require("node:assert/strict");
const { spawn } = require("node:child_process"), { DatabaseSync } = require("node:sqlite");
const operations = require("../../src/lib/session-operations");
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const binary = process.argv[2], output = process.argv[3];
if (process.platform !== "linux" || !path.isAbsolute(binary || "")) throw new Error("Pass an absolute official Linux antigravity CLI path");
const children = new Set(), requests = [];
function client(directory, endpoint) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(GEMINI_|GOOGLE_|GCLOUD_|VERTEX_|CLIPROXYAPI_)/.test(key)) delete env[key];
  env.GEMINI_API_KEY = "fixture-not-a-real-key"; env.GOOGLE_GEMINI_BASE_URL = endpoint;
  const child = spawn(binary, ["acp", "--gemini-dir", path.join(directory, ".gemini"), "--app-data-dir", "antigravity-cli", "--disable-telemetry", "--include-default-customizations=false", "--cloud_code_endpoint=" + endpoint], { env, cwd: path.join(directory, "workspace"), detached: true, stdio: ["pipe", "pipe", "ignore"] });
  children.add(child); let sequence = 0, tail = "";
  const pending = new Map();
  const call = (method, params) => new Promise((resolve, reject) => {
    const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(new Error("Native RPC timeout: " + method)); kill(); }, 30000);
    pending.set(id, { resolve, reject, timer }); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  const kill = () => { try { process.kill(-child.pid, "SIGKILL"); } catch {} };
  const closed = new Promise(resolve => child.once("close", resolve));
  child.on("error", error => { for (const item of pending.values()) { clearTimeout(item.timer); item.reject(error); } pending.clear(); });
  child.stdout.on("data", bytes => {
    tail += bytes;
    if (Buffer.byteLength(tail) > 1024 * 1024) return kill();
    while (tail.includes("\n")) {
      const cut = tail.indexOf("\n"), line = tail.slice(0, cut); tail = tail.slice(cut + 1);
      let row; try { row = JSON.parse(line); } catch { continue; }
      if (row.method && row.id !== undefined) child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: row.id, result: { outcome: { outcome: "cancelled" } } }) + "\n");
      else if (!row.method) {
        const item = pending.get(row.id); if (!item) continue;
        clearTimeout(item.timer); pending.delete(row.id); row.error ? item.reject(new Error(row.error.message)) : item.resolve(row.result);
      }
    }
  });
  child.once("close", () => { children.delete(child); for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error("Native client exited")); } pending.clear(); });
  return { call, close: async () => { child.stdin.end(); await Promise.race([closed, pause(3000)]); kill(); await closed; } };
}
async function rows(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare("SELECT * FROM conversation_summaries ORDER BY conversation_id").all(); } finally { db.close(); }
}
(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-agy-official-delete-"));
  const server = http.createServer(async (req, res) => {
    let size = 0; for await (const bytes of req) { size += bytes.length; assert.ok(size <= 1024 * 1024); }
    requests.push({ method: req.method, path: req.url, bytes: size });
    const response = { candidates: [{ content: { role: "model", parts: [{ text: "Fixture answer 5" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 5, totalTokenCount: 25 } };
    if (req.url.includes("streamGenerateContent")) { res.writeHead(200, { "content-type": "text/event-stream" }); res.end("data: " + JSON.stringify(response) + "\n\n"); }
    else { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(response)); }
  });
  const timer = setTimeout(() => { for (const child of children) try { process.kill(-child.pid, "SIGKILL"); } catch {} }, 120000);
  try {
    await fs.mkdir(path.join(directory, "workspace"));
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const endpoint = "http://127.0.0.1:" + server.address().port, nativeRoot = path.join(directory, ".gemini", "antigravity-cli");
    const cli = client(directory, endpoint), init = await cli.call("initialize", { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "AiTool isolated acceptance", version: "0" } });
    assert.equal(init.agentCapabilities?._meta?.antigravity?.systemPrompt?.append, true);
    await cli.call("authenticate", { methodId: "gemini-api-key" });
    const ids = [];
    for (let i = 0; i < 2; i++) {
      const session = await cli.call("session/new", { cwd: path.join(directory, "workspace"), mcpServers: [], _meta: { antigravity: { systemPrompt: { append: "Return a fixture answer." } } } });
      ids.push(session.sessionId);
      const result = await cli.call("session/prompt", { sessionId: session.sessionId, prompt: [{ type: "text", text: "What is 2+3?" }] });
      assert.equal(result.usage.totalTokens, 25);
      await pause(1500); await cli.call("session/close", { sessionId: session.sessionId }); await pause(1500);
    }
    const options = { app: "agy", home: directory, env: {}, sessionId: ids[0], sourcePath: path.join(nativeRoot, "brain", ids[0], ".system_generated", "logs", "transcript_full.jsonl") };
    await assert.rejects(operations.previewDelete(options), { code: "AGY_DELETE_BUSY" });
    await cli.close();
    const summary = path.join(nativeRoot, "conversation_summaries.db"), before = await rows(summary);
    assert.ok(before.find(row => row.conversation_id === ids[1]));
    const preview = await operations.previewDelete(options); await operations.deleteSession({ ...options, revision: preview.revision });
    assert.deepEqual(await rows(summary), before.filter(row => row.conversation_id !== ids[0]));
    await assert.rejects(fs.stat(options.sourcePath), { code: "ENOENT" });
    const reopened = client(directory, endpoint); await reopened.call("initialize", { protocolVersion: 1, clientCapabilities: {} }); await reopened.call("authenticate", { methodId: "gemini-api-key" });
    const listed = await reopened.call("session/list", { cwd: path.join(directory, "workspace") });
    assert.ok(!listed.sessions.some(row => row.sessionId === ids[0])); assert.ok(listed.sessions.some(row => row.sessionId === ids[1])); await reopened.close();
    const report = { officialVersion: init.agentInfo.version, platform: process.platform, syntheticKey: true, explicitNativeDirectories: true, requests, deletedId: ids[0], retainedId: ids[1], activeClientRefused: true, reopenedWithoutResurrection: true, otherNativeRowsUnchanged: true };
    if (output) { assert.ok(path.isAbsolute(output)); await fs.writeFile(output, JSON.stringify(report, null, 2) + "\n", { mode: 0o600 }); }
    console.log(JSON.stringify(report, null, 2));
  } finally {
    clearTimeout(timer); for (const child of children) try { process.kill(-child.pid, "SIGKILL"); } catch {}
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(directory, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
