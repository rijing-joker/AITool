"use strict";
const path = require("node:path"), fs = require("node:fs/promises"), { fork } = require("node:child_process"), { EventEmitter } = require("node:events");
const { fail } = require("./state");
const LIMIT = 1024 * 1024;
const BUILTINS = ["list_directory","search_directory","find_file","view_file","create_file","edit_file","run_command","ask_question","start_subagent","invoke_subagent","generate_image","search_web","read_url_content"];
const errorKinds = {
  UNAUTHENTICATED: ["ACP_AUTH_REQUIRED",401], PERMISSION_DENIED: ["ACP_NATIVE_PERMISSION",403],
  RESOURCE_EXHAUSTED: ["ACP_NATIVE_LIMIT",429], UNAVAILABLE: ["ACP_NATIVE_UNAVAILABLE",503], DEADLINE_EXCEEDED: ["ACP_TIMEOUT",504],
};
// Antigravity may expose client tools directly or, when lazily loaded, only
// through its built-in call_mcp_tool wrapper for the api_client MCP server.
function permittedToolCall(toolCall, tools) {
  const label = value => typeof value === "string" ? value.replace(/^Run /, "") : "";
  const labels = [label(toolCall?.name), label(toolCall?.title)].filter(Boolean);
  if ((tools || []).some(name => [name,`api_client/${name}`,`api_client__${name}`,`mcp_api_client_${name}`,`mcp__api_client__${name}`].some(prefix => labels.includes(prefix)))) return true;
  if (toolCall?.name !== "call_mcp_tool") return false;
  const raw = toolCall.rawInput || {};
  const server = raw.ServerName ?? raw.serverName ?? raw.server_name;
  const tool = raw.ToolName ?? raw.toolName ?? raw.tool_name;
  return server === "api_client" && typeof tool === "string" && (tools || []).includes(tool);
}
function nativeError(error) {
  const kind=error?.data?.status ?? error?.data?.reason;
  const mapped=typeof kind==="string" && Object.hasOwn(errorKinds,kind) ? errorKinds[kind] : null;
  return mapped ? fail(...mapped) : error?.code===-32000 ? fail("ACP_AUTH_REQUIRED",401) : fail("ACP_NATIVE_FAILED",502);
}
function environment(profile, input = process.env) {
  const env = Object.fromEntries(Object.entries(input).filter(([key]) => !/^(GEMINI_|GOOGLE_|GCLOUD_|VERTEX_|CLIPROXYAPI_|AGY_LLM_GATEWAY_|AGY_ADC_AUTH$|AGY_ACCOUNT$|NODE_CHANNEL_)/i.test(key)));
  env.GEMINI_CLI_HOME = profile;
  // Linux 1.5.14 also reads credential-user-scope through UserConfigDir.
  // Give each account its own scope without changing the user's home.
  if (process.platform === "linux") env.XDG_CONFIG_HOME = path.join(profile, ".config");
  return env;
}
async function executable(saved) {
  const found = saved || await require("../../../command-runner").resolveBinaryPath("agy") || await require("../../../command-runner").resolveBinaryPath("antigravity");
  if (!found || !path.isAbsolute(found)) throw fail("ACP_CLI_UNAVAILABLE", 503);
  const binary = await fs.realpath(found).catch(() => null);
  if (!binary || !(await fs.stat(binary)).isFile()) throw fail("ACP_CLI_UNAVAILABLE", 503);
  return binary;
}
function createClient({ binary, profile, timeoutMs = 120000, forkImpl = fork, testCommand, testEnvironment, persistenceGraceMs = testCommand?.binary === process.execPath ? 0 : 1500 } = {}) {
  const client = new EventEmitter(), pending = new Map(); let sequence = 0, stopped = false, failure, sessionId, closingPromise;
  const worker = forkImpl(path.join(__dirname, "worker.cjs"), [], { stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true });
  let resolveClosed;
  const closed = new Promise(resolve => { resolveClosed = resolve; });
  const send = message => { if (!worker.connected || stopped && message.type !== "stop") throw failure || fail("ACP_CLOSED", 503); worker.send(message, error => { if (error) stop(fail("ACP_CLOSED", 503)); }); };
  function stop(error = fail("ACP_CANCELED", 499)) {
    if (!stopped) { failure = error; stopped = true; try { send({ type: "stop" }); } catch { worker.disconnect?.(); } }
    return closed;
  }
  function finish() {
    stopped = true; for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(failure || fail("ACP_CLOSED", 502)); } pending.clear(); resolveClosed(); client.emit("closed");
  }
  worker.once("error", () => { failure = fail("ACP_CLI_UNAVAILABLE", 503); }); worker.once("close", finish);
  worker.on("message", message => {
    if (message.type === "started") { client.pid = message.pid; return; }
    if (message.type === "failure") { void stop(fail(message.code, 502)); return; }
    if (message.type !== "frame" || stopped) return;
    let value; try { value = JSON.parse(message.line); } catch { void stop(fail("ACP_PROTOCOL_INVALID", 502)); return; }
    if (value.jsonrpc !== "2.0") { void stop(fail("ACP_PROTOCOL_INVALID", 502)); return; }
    if (value.method) {
      if (value.id !== undefined) {
        let result;
        if (value.method === "session/request_permission") {
          const call = value.params?.toolCall, labels = [call?.name,call?.title];
          const permitted = permittedToolCall(call, client.tools || []);
          const option = permitted && value.params?.options?.find(option => option.kind === "allow_once");
          client.emit("permission", { labels, permitted: Boolean(option) });
          result = { outcome: option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" } };
        }
        send({ type: "write", line: JSON.stringify({ jsonrpc: "2.0", id: value.id, ...(result ? { result } : { error: { code: -32601, message: "Client capability unavailable" } }) }) });
      } else if (value.method === "session/update" && value.params?.sessionId === sessionId) client.emit("update", value.params.update);
      return;
    }
    const entry = pending.get(value.id); if (!entry) return; pending.delete(value.id); clearTimeout(entry.timer);
    value.error ? entry.reject(nativeError(value.error)) : entry.resolve(value.result);
  });
  client.call = (method, params, { signal, budget = timeoutMs } = {}) => {
    if (signal?.aborted) return Promise.reject(fail("ACP_CANCELED", 499));
    const id = ++sequence, line = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    if (Buffer.byteLength(line) > LIMIT) return Promise.reject(fail("ACP_REQUEST_LIMIT", 413));
    return new Promise((resolve, reject) => {
      const abort = () => { void stop(fail("ACP_CANCELED", 499)); };
      signal?.addEventListener("abort", abort, { once: true });
      const done = action => value => { signal?.removeEventListener("abort", abort); action(value); };
      const timer = setTimeout(() => { void stop(fail("ACP_TIMEOUT", 504)); }, budget);
      pending.set(id, { resolve: done(resolve), reject: done(reject), timer, method, deadline: Date.now()+budget });
      try { send({ type: "write", line }); } catch (error) { pending.delete(id); clearTimeout(timer); done(reject)(error); }
    });
  };
  client.pausePrompt = () => { for (const row of pending.values()) if (row.method === "session/prompt" && !row.paused) { row.remaining = Math.max(1,row.deadline-Date.now()); clearTimeout(row.timer); row.paused=true; } };
  client.resumePrompt = () => { for (const row of pending.values()) if (row.method === "session/prompt" && row.paused) { row.deadline=Date.now()+row.remaining; row.timer=setTimeout(()=>{void stop(fail("ACP_TIMEOUT",504));},row.remaining);row.paused=false; } };
  client.initialize = async signal => {
    const result = await client.call("initialize", { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "AiTool", version: "1" } }, { signal, budget: 10000 });
    client.capabilities = result?.agentCapabilities || {}; client.authMethods = result?.authMethods || []; client.version = result?.agentInfo?.version || null;
    return result;
  };
  client.session = async (system, servers = [], signal) => {
    const capability = client.capabilities || {}, params = { cwd: path.join(profile,"workspace"), mcpServers: servers, _meta: { agy: { disabledTools: BUILTINS } } };
    if (system) {
      if (capability.sessionCapabilities?.systemPrompt && typeof capability.sessionCapabilities.systemPrompt === "object") params.systemPrompt = { mode: "append", content: [{ type: "text", text: system }] };
      else if (capability._meta?.antigravity?.systemPrompt?.append === true) params._meta.antigravity = { systemPrompt: { append: system } };
      else throw fail("ACP_UPDATE_REQUIRED", 503);
    }
    if (servers.length) params._meta.antigravity = { ...params._meta.antigravity, eagerMcpServers: true };
    const session = await client.call("session/new", params, { signal, budget: 30000 });
    if (typeof session?.sessionId !== "string" || !session.sessionId || session.sessionId.length>256 || /[\x00-\x1f\x7f]/.test(session.sessionId)) throw fail("ACP_PROTOCOL_INVALID", 502);
    sessionId = session.sessionId; client.sessionId = sessionId; return session;
  };
  client.setModel = async (session, id, signal) => {
    if (!session.models?.availableModels?.some(model => model.modelId === id)) throw fail("ACP_MODEL_CHANGED", 409);
    if (session.models.currentModelId !== id) await client.call("session/set_model", { sessionId, modelId: id }, { signal, budget: 10000 });
  };
  client.logout = async signal => { if (!client.capabilities?.auth || client.capabilities.auth.logout == null) throw fail("ACP_UPDATE_REQUIRED", 503); return client.call("logout", {}, { signal, budget: 10000 }); };
  client.cancel = () => { if (sessionId && !stopped) { try { send({ type: "write", line: JSON.stringify({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId } }) }); } catch {} } return stop(); };
  client.close = () => closingPromise ||= (async () => {
    if (!stopped && sessionId && client.capabilities?.sessionCapabilities?.close) { try { await client.call("session/close", { sessionId }, { budget: 1000 }); } catch {} }
    if (!stopped) {
      await Promise.race([closed, new Promise(resolve=>setTimeout(resolve,persistenceGraceMs))]);
      if (!stopped) { try { send({type:"end"}); } catch {} }
      await Promise.race([closed,new Promise(resolve=>setTimeout(resolve,2000))]);
    }
    await stop();
  })();
  client.stop = stop; client.closed = closed;
  const env = environment(profile); if (testEnvironment) Object.assign(env,testEnvironment);
  send({ type: "start", binary: testCommand?.binary || binary, args: testCommand?.args || ["acp","--gemini-dir",path.join(profile,".gemini"),"--app-data-dir","antigravity-cli","--disable-telemetry","--include-default-customizations=false"], cwd: path.join(profile,"workspace"), env });
  return client;
}
module.exports = { createClient, executable, environment, BUILTINS, LIMIT, permittedToolCall };
