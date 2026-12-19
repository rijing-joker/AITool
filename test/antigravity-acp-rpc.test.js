"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const rpc = require("../src/lib/proxy/extensions/acp/rpc"), { createStore } = require("../src/lib/proxy/extensions/acp/state");
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"aitool-acp-rpc-")), store = createStore({ root });
  const profile = await store.profile("a".repeat(32));
  const client = rpc.createClient({ profile, testCommand: { binary: process.execPath, args: [path.join(__dirname,"fixtures/acp-native-fixture.cjs")] } });
  t.after(async () => { await client.close(); await fs.rm(root,{ recursive:true,force:true }); });
  return { root, store, profile, client };
}
test("ACP native environment strips inherited inference credentials/routes and retains network proxy", () => {
  const env = rpc.environment("/isolated/profile", { GEMINI_API_KEY:"private",GOOGLE_GEMINI_BASE_URL:"loopback",GCLOUD_PROJECT:"private",VERTEX_KEY:"private",CLIPROXYAPI_URL:"loopback",HTTPS_PROXY:"http://user-proxy",PATH:"/native/bin" });
  assert.deepEqual(env,{ HTTPS_PROXY:"http://user-proxy",PATH:"/native/bin",GEMINI_CLI_HOME:"/isolated/profile",...(process.platform === "linux" ? { XDG_CONFIG_HOME:"/isolated/profile/.config" } : {}) });
});
test("ACP account metadata is private, bounded and revision protected without native login copies", async t => {
  const f = await fixture(t), initial = await f.store.load(); assert.equal(initial.state.enabled,false); assert.deepEqual(initial.state.accounts,[]);
  const updated = await f.store.update(initial.revision, state => { state.accounts.push({id:"a".repeat(32),label:"Work",email:null,models:[]});state.active="a".repeat(32);return state; });
  assert.equal((await fs.stat(f.store.file)).mode & 0o777,0o600);
  await assert.rejects(f.store.update(initial.revision,state=>state),{code:"ACP_STATE_CHANGED"});
  assert.equal(f.store.publicState(updated).token,undefined); assert.deepEqual(await fs.readdir(path.join(f.profile,".gemini")),[]);
  await fs.rename(f.store.file,f.store.file+".original");await fs.symlink(f.store.file+".original",f.store.file);
  await assert.rejects(f.store.load(),{code:"AGY_ACCOUNT_PRIVATE_PATH"});
});
test("official RPC sends system instructions separately, disables builtins and selects advertised model", async t => {
  const {client}=await fixture(t);await client.initialize();
  const session=await client.session("Exact system instructions");
  assert.equal(session.fixtureParams._meta.antigravity.systemPrompt.append,"Exact system instructions");assert.deepEqual(session.fixtureParams._meta.agy.disabledTools,rpc.BUILTINS);
  await client.setModel(session,"native-b");await assert.rejects(client.setModel(session,"invented"),{code:"ACP_MODEL_CHANGED"});await client.logout();
});
test("native progress cannot extend an RPC deadline; cancellation kills its actual PID before returning", async t => {
  const {client}=await fixture(t);await client.initialize();await client.session("");
  await assert.rejects(client.call("hang",{}, {budget:80}),{code:"ACP_TIMEOUT"});
  await client.closed;assert.throws(()=>process.kill(client.pid,0),{code:"ESRCH"});
});
test("ACP permissions approve lazy Antigravity call_mcp_tool for declared api_client tools", async t => {
  assert.equal(rpc.permittedToolCall({ name: "call_mcp_tool", rawInput: { ServerName: "api_client", ToolName: "echo" } }, ["echo"]), true);
  assert.equal(rpc.permittedToolCall({ name: "call_mcp_tool", rawInput: { serverName: "api_client", toolName: "echo" } }, ["echo"]), true);
  assert.equal(rpc.permittedToolCall({ name: "call_mcp_tool", rawInput: { server_name: "api_client", tool_name: "echo" } }, ["echo"]), true);
  assert.equal(rpc.permittedToolCall({ name: "call_mcp_tool", rawInput: { ServerName: "other", ToolName: "echo" } }, ["echo"]), false);
  assert.equal(rpc.permittedToolCall({ name: "call_mcp_tool", rawInput: { ServerName: "api_client", ToolName: "hidden" } }, ["echo"]), false);
  assert.equal(rpc.permittedToolCall({ name: "call_mcp_tool" }, ["echo"]), false);
  assert.equal(rpc.permittedToolCall({ name: "mcp__api_client__echo", title: "Run echo" }, ["echo"]), true);
  assert.equal(rpc.permittedToolCall({ title: "Run mcp_api_client_echo" }, ["echo"]), true);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-acp-lazy-")), script = path.join(root, "fixture.cjs");
  await fs.mkdir(path.join(root, "profile", "workspace"), { recursive: true });
  await fs.writeFile(script, `
"use strict";
const readline = require("node:readline");
const waiting = new Map();
let nextId = 500;
const send = value => process.stdout.write(JSON.stringify(value) + "\\n");
readline.createInterface({ input: process.stdin }).on("line", async line => {
  const message = JSON.parse(line);
  if (message.method === undefined) { const resolve = waiting.get(message.id); waiting.delete(message.id); if (resolve) resolve(message.result); return; }
  if (message.method === "initialize") return send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } });
  if (message.method === "session/new") return send({ jsonrpc: "2.0", id: message.id, result: { sessionId: "lazy-1", models: { currentModelId: "native-a", availableModels: [{ modelId: "native-a" }] } } });
  if (message.method === "session/prompt") {
    const allowed = message.params.prompt[0].text === "allowed";
    const id = nextId++;
    const reply = await new Promise(resolve => {
      waiting.set(id, resolve);
      send({ jsonrpc: "2.0", id, method: "session/request_permission", params: {
        toolCall: { name: "call_mcp_tool", rawInput: allowed ? { ServerName: "api_client", ToolName: "echo" } : { ServerName: "other", ToolName: "echo" } },
        options: [{ kind: "allow_once", optionId: "once" }],
      } });
    });
    send({ jsonrpc: "2.0", id: message.id, result: { stopReason: "end_turn", outcome: reply.outcome } });
  }
});
`);
  const client = rpc.createClient({ profile: path.join(root, "profile"), testCommand: { binary: process.execPath, args: [script] } });
  t.after(async () => { await client.close(); await fs.rm(root, { recursive: true, force: true }); });
  client.tools = ["echo"];
  const events = [];
  client.on("permission", event => events.push(event));
  await client.initialize();
  const session = await client.session("");
  const allowed = await client.call("session/prompt", { sessionId: session.sessionId, prompt: [{ type: "text", text: "allowed" }] });
  assert.deepEqual(allowed.outcome, { outcome: "selected", optionId: "once" });
  const denied = await client.call("session/prompt", { sessionId: session.sessionId, prompt: [{ type: "text", text: "denied" }] });
  assert.deepEqual(denied.outcome, { outcome: "cancelled" });
  assert.deepEqual(events.map(event => event.permitted), [true, false]);
});
