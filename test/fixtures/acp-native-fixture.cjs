"use strict";
// An actual stdio child, never a real account or billable endpoint.
const readline = require("node:readline");
const {spawn}=require("node:child_process");
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
let session = 0, sessionParams, model="native-a";
const nativePending=new Map();let nativeId=9000;
function permission(name){const id=++nativeId;return new Promise(resolve=>{nativePending.set(id,resolve);process.stdout.write(JSON.stringify({jsonrpc:"2.0",id,method:"session/request_permission",params:{toolCall:{name:"mcp__api_client__"+name},options:[{kind:"allow_once",optionId:"once"}]}})+"\n");});}
async function tools(config){
 const env={...process.env,...Object.fromEntries(config.env.map(row=>[row.name,row.value]))};const child=spawn(config.command,config.args,{env,stdio:["pipe","pipe","ignore"]});
 process.stdout.write(JSON.stringify({jsonrpc:"2.0",method:"session/update",params:{sessionId:"fixture-"+session,update:{sessionUpdate:"fixture_helper_pid",pid:child.pid}}})+"\n");
 const pending=new Map();let id=0;
 readline.createInterface({input:child.stdout}).on("line",line=>{const value=JSON.parse(line),row=pending.get(value.id);pending.delete(value.id);value.error?row.reject(new Error("fixture tool error")):row.resolve(value.result);});
 const call=(method,params)=>new Promise((resolve,reject)=>{const seq=++id;pending.set(seq,{resolve,reject});child.stdin.write(JSON.stringify({jsonrpc:"2.0",id:seq,method,params})+"\n");});
 await call("initialize",{});const list=await call("tools/list",{});
 const results=await Promise.all(list.tools.map(async tool=>{const allowed=await permission(tool.name);if(allowed.outcome.outcome!=="selected")throw new Error("fixture permission refused");return call("tools/call",{name:tool.name,arguments:{key:"alpha",toolSummary:"native presentation"}});}));
 child.stdin.end();return results;
}
readline.createInterface({ input: process.stdin }).on("line", async line => {
  const request = JSON.parse(line), method = request.method;
  if(!method){nativePending.get(request.id)?.(request.result);nativePending.delete(request.id);return;}
  if (method === "initialize") reply(request.id, { protocolVersion: 1, agentInfo: { version: "fixture-1" }, agentCapabilities: { auth: { logout: {} }, sessionCapabilities: { close: {} }, _meta: { antigravity: { systemPrompt: { append: true } } } }, authMethods: [{ id: "oauth-personal" }] });
  else if (method === "session/new") {if(process.env.ACP_FIXTURE_SESSION_DELAY)await new Promise(resolve=>setTimeout(resolve,4500));sessionParams=request.params;reply(request.id, { sessionId: "fixture-" + ++session, models: { currentModelId: "native-a", availableModels: [{ modelId: "native-a", name: "Fixture A" }, { modelId: "native-b", name: "Fixture B" }] }, fixtureParams: request.params });}
  else if(method==="session/prompt"){
   if(/hang forever/i.test(request.params.prompt[0].text)){process.on("SIGTERM",()=>{});setInterval(()=>process.stdout.write(JSON.stringify({jsonrpc:"2.0",method:"session/update",params:{sessionId:request.params.sessionId,update:{sessionUpdate:"fixture_progress"}}})+"\n"),10);return;}
   try{const usesTools=/client tools/.test(request.params.prompt[0].text),results=usesTools?await tools(sessionParams.mcpServers[0]):null;
    const text=results?"Fixture tool results: "+JSON.stringify(results):"Fixture text answer "+model;
    process.stdout.write(JSON.stringify({jsonrpc:"2.0",method:"session/update",params:{sessionId:request.params.sessionId,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text}}}})+"\n");
    reply(request.id,{stopReason:"end_turn",...(process.env.ACP_FIXTURE_NO_USAGE?{}:{usage:{inputTokens:16,outputTokens:5,cachedReadTokens:4,cachedWriteTokens:0,thoughtTokens:2,totalTokens:25}})});
   }catch{process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:request.id,error:{code:-32001,message:"Fixture tools failed"}})+"\n");}
  }
  else if (method === "hang") { process.on("SIGTERM", () => {}); setInterval(() => process.stdout.write(JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{sessionId:"fixture-1",update:{sessionUpdate:"fixture_progress"}} })+"\n"), 5); }
  else if (method === "session/set_model") {model=request.params.modelId;reply(request.id,{});}
  else if (method === "session/close" || method === "logout" || method === "authenticate") {if(method==="authenticate"&&process.env.ACP_FIXTURE_AUTH_DELAY)await new Promise(resolve=>setTimeout(resolve,4500));reply(request.id, {});}
  else reply(request.id, { fixture: true });
});
