"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs/promises"),path=require("node:path"),os=require("node:os"),{setTimeout:delay}=require("node:timers/promises");
const {createService}=require("../src/lib/proxy/extensions/acp"),rpc=require("../src/lib/proxy/extensions/acp/rpc");
const clientTools=["lookup","calculate"].map(name=>({type:"function",function:{name,parameters:{type:"object",properties:{key:{type:"string"}}}}}));
const messages=[{role:"user",content:"Use client tools."}];
async function fixture(t,extra={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"aitool-acp-service-")),clients=[];let groups=[],revision=0,requests=0;
 const request=async(method,route,options)=>{requests++;assert.equal(route,"/v8/management/config/api-keys/openai-compatibility");if(method==="GET")return{ok:true,data:structuredClone(groups),etag:`"${revision}"`};assert.equal(options.ifMatch,`"${revision}"`);groups=structuredClone(options.body);revision++;return{ok:true};};
 const create = () => createService({root,request,resolve:async()=>process.execPath,clientFactory:options=>{const client=rpc.createClient(options);clients.push(client);return client;},clientOptions:{testCommand:{binary:process.execPath,args:[path.join(__dirname,"fixtures/acp-native-fixture.cjs")]}},...extra});
 const service = create();
 t.after(async()=>{await service.close();await fs.rm(root,{recursive:true,force:true});});
 return{root,service,clients,create,groups:()=>groups,requests:()=>requests,add:async()=>{const data=await service.status();return service.configure({action:"add-account",label:"Fixture account",revision:data.revision});},enable:async()=>{await service.enable((await service.status()).revision);}};
}
function follow(first,calls=first.message.tool_calls){return{model:"acp/native-a",tools:clientTools,messages:[...messages,first.message,...calls.map(call=>({role:"tool",tool_call_id:call.id,content:"RESULT "+call.function.name}))]};}
test("ACP status is local, login/refresh cannot enable API and only explicit enable creates the group",async t=>{
 const f=await fixture(t);assert.equal((await f.service.status()).enabled,false);assert.equal(f.clients.length,0);assert.equal(f.requests(),0);
 await f.add();await f.service.connect("login",{revision:(await f.service.status()).revision});
 assert.equal((await f.service.status()).enabled,false);assert.equal(f.groups().length,0);
 await f.enable();assert.equal((await f.service.status()).running,true);assert.equal(f.groups()[0].name,"aitool-antigravity-acp");assert.equal(f.groups()[0].models[0].alias,"acp/native-a");
 const output=await f.service.forward({model:"native-a",messages:[{role:"system",content:"Exact instructions"},{role:"user",content:"Hello"}],max_tokens:1});
 assert.match(output.message.content,/Fixture text answer/);assert.deepEqual(output.ignored,["max_tokens"]);assert.equal(output.usage.total_tokens,25);assert.equal(output.usage.prompt_tokens,20);assert.equal(output.usage.completion_tokens,5);
 await f.service.disable();assert.equal((await f.service.status()).enabled,false);assert.deepEqual(f.groups(),[]);
});
test("declared client tools traverse an actual stdio MCP child, release the slot and resume the same execution",async t=>{
 const f=await fixture(t);await f.add();await f.enable();
 const first=await f.service.forward({model:"acp/native-a",tools:clientTools,messages});assert.equal(first.finish,"tool_calls");assert.equal(first.message.tool_calls.length,2);assert.equal(first.usage,null);
 assert.deepEqual(first.message.tool_calls.map(call=>JSON.parse(call.function.arguments)),[{key:"alpha"},{key:"alpha"}]);assert.equal((await f.service.status()).pendingCalls,2);
 const spawned=f.clients.length;
 const ordinary=await f.service.forward({model:"native-a",messages:[{role:"user",content:"Independent text"}]});assert.equal(ordinary.finish,"stop");
 const invalid=follow(first);invalid.messages[0]={role:"user",content:"Different history"};await assert.rejects(f.service.forward(invalid),{code:"ACP_CONTINUATION_CHANGED"});assert.equal((await f.service.status()).pendingCalls,2);
 const changedTools=follow(first);changedTools.tools=[];await assert.rejects(f.service.forward(changedTools),{code:"ACP_CONTINUATION_CHANGED"});
 const duplicated=follow(first,[first.message.tool_calls[0],first.message.tool_calls[0]]);await assert.rejects(f.service.forward(duplicated),{code:"ACP_TOOL_RESULT_INVALID"});
 const result=await f.service.forward(follow(first));assert.match(result.message.content,/RESULT lookup/);assert.match(result.message.content,/RESULT calculate/);assert.equal(result.usage.total_tokens,25);assert.equal(f.clients.length,spawned+1);assert.equal(result.sessionId,first.sessionId);
 await assert.rejects(f.service.forward(follow(first)),{code:"ACP_CONTINUATION_CHANGED"});assert.equal((await f.service.status()).pendingCalls,0);
});
test("native Responses isolates callers and continues text and tool results on the live ACP session", async t => {
 const f = await fixture(t);
 await f.add(); await f.enable();
 const relay = JSON.parse(await fs.readFile(path.join(f.root, "responses-relay.json"), "utf8"));
 const send = (body, scope = "a".repeat(64)) => fetch(`http://127.0.0.1:${relay.port}/v1/responses`, {
  method: "POST", headers: { authorization: `Bearer ${relay.key}`, "content-type": "application/json", "x-aitool-acp-caller-scope": scope },
  body: JSON.stringify({ model: "acp/native-a", ...body }),
 });
 const first = await send({ input: "First turn" });
 assert.equal(first.status, 200);
 const firstResult = await first.json();
 const after = f.clients.length;
 assert.match(firstResult.output[0].content[0].text, /Fixture text answer/);
 assert.equal(firstResult.usage.total_tokens, 25);
 assert.equal((await send({ previous_response_id: firstResult.id, input: "Other caller" }, "b".repeat(64))).status, 409);
 const continued = await send({ previous_response_id: firstResult.id, input: "Second turn", stream: true });
 assert.equal(continued.status, 200);
 assert.match(await continued.text(), /event: response.completed/);
 assert.equal(continued.headers.get("x-aitool-acp-session-id"), first.headers.get("x-aitool-acp-session-id"));
 assert.notEqual(continued.headers.get("x-aitool-acp-execution-id"), first.headers.get("x-aitool-acp-execution-id"));
 assert.equal(f.clients.length, after);

 const toolReply = await (await send({
  input: "Use client tools.",
  tools: clientTools.map(tool => ({ type: "function", ...tool.function })),
 })).json();
 const outputs = toolReply.output.filter(item => item.type === "function_call")
  .map(item => ({ type: "function_call_output", call_id: item.call_id, output: "RESULT " + item.name }));
 assert.equal(outputs.length, 2);
 assert.equal(toolReply.usage, null);
 const beforeToolResume = f.clients.length;
 const resumed = await (await send({ previous_response_id: toolReply.id, input: outputs })).json();
 assert.match(resumed.output[0].content[0].text, /RESULT lookup/);
 assert.equal(resumed.usage.total_tokens, 25);
 assert.equal(f.clients.length, beforeToolResume);
 await f.service.disable();
 await assert.rejects(fs.stat(path.join(f.root, "responses-relay.json")), { code: "ENOENT" });
});

test("disable persists off intent, cancels pending native calls and removes only the owned group",async t=>{
 const f=await fixture(t);await f.add();await f.enable();await f.service.forward({model:"native-a",tools:clientTools,messages});
 const live=f.clients.at(-1).pid;assert.doesNotThrow(()=>process.kill(live,0));await f.service.disable();
 assert.equal((await f.service.status()).enabled,false);assert.equal((await f.service.status()).pendingCalls,0);assert.deepEqual(f.groups(),[]);assert.throws(()=>process.kill(live,0),{code:"ESRCH"});
 await assert.rejects(f.service.forward({model:"native-a",messages:[{role:"user",content:"No new work"}]}),{code:"ACP_OFF"});
});
test("pending tool expiry ends the native execution and makes old IDs unusable",async t=>{
 const f=await fixture(t,{waitMs:250});await f.add();await f.enable();const first=await f.service.forward({model:"native-a",tools:clientTools,messages});
 await delay(400);assert.equal((await f.service.status()).pendingCalls,0);await assert.rejects(f.service.forward(follow(first)),{code:"ACP_CONTINUATION_CHANGED"});
});
test("a hanging ordinary operation returns 429 to concurrent work and cannot extend its timeout with progress",async t=>{
 const f=await fixture(t,{clientOptions:{timeoutMs:200,testCommand:{binary:process.execPath,args:[path.join(__dirname,"fixtures/acp-native-fixture.cjs")]}}});await f.add();await f.enable();
 const first=f.service.forward({model:"native-a",messages:[{role:"user",content:"Hang forever"}]});const rejected=assert.rejects(first,{code:"ACP_TIMEOUT"});await delay(50);
 await assert.rejects(f.service.forward({model:"native-a",messages:[{role:"user",content:"Concurrent"}]}),{code:"ACP_BUSY"});await rejected;
});
test("a newer disable defeats an in-flight startup and persists across metadata restoration",async t=>{
 const f=await fixture(t);await f.add();const saved=await fs.readFile(f.service.store.file);
 const starting=f.enable();const rejected=assert.rejects(starting,{code:"ACP_CANCELED"});
 while(!(await f.service.status()).busy)await delay(5);
 await f.service.disable();await rejected;assert.equal((await f.service.status()).running,false);assert.deepEqual(f.groups(),[]);
 const old=JSON.parse(saved);old.enabled=true;await fs.writeFile(f.service.store.file,JSON.stringify(old),{mode:0o600});
 await f.service.startEnabled();assert.equal((await f.service.status()).enabled,false);assert.equal((await f.service.status()).running,false);
 await fs.writeFile(f.service.store.file,"broken",{mode:0o600});await f.service.disable();assert.equal((await f.service.status()).enabled,false);assert.equal((await f.service.status()).reason,"ACP_STATE_INVALID");
 await fs.writeFile(f.service.store.file,JSON.stringify(old),{mode:0o600});await f.enable();assert.equal((await f.service.status()).running,true);
});
test("long tool names and equivalent history formatting resume one execution, and account changes revoke it",async t=>{
 const f=await fixture(t);await f.add();await f.enable();const name="lookup_"+"x".repeat(57),tools=[{type:"function",function:{name,parameters:{type:"object",properties:{key:{type:"string"}}}}}];
 const first=await f.service.forward({model:"native-a",tools,messages});assert.equal(first.message.tool_calls[0].function.name,name);
 const before=f.clients.length,call=first.message.tool_calls[0];const result=await f.service.forward({model:"acp/native-a",tools,messages:[{role:"user",content:[{type:"text",text:messages[0].content}]},{...first.message,content:"",tool_calls:[{...call,function:{...call.function,arguments:'{ "key" : "alpha" }'}}]},{role:"tool",tool_call_id:call.id,content:"RESULT long name"}]});
 assert.equal(result.executionId,first.executionId);assert.equal(f.clients.length,before);assert.match(result.message.content,/RESULT long name/);
 const held=await f.service.forward({model:"native-a",tools,messages});await f.add();assert.equal((await f.service.status()).pendingCalls,0);assert.equal((await f.service.status()).running,true);
 await assert.rejects(f.service.forward({model:"native-a",tools,messages:[...messages,held.message,{role:"tool",tool_call_id:held.message.tool_calls[0].id,content:"Old account"}]}),{code:"ACP_CONTINUATION_CHANGED"});
});
test("unknown native usage stays unknown and pause/restart cleans owned PIDs without changing opt-in",async t=>{
 const f=await fixture(t,{clientOptions:{testCommand:{binary:process.execPath,args:[path.join(__dirname,"fixtures/acp-native-fixture.cjs")]},testEnvironment:{ACP_FIXTURE_NO_USAGE:"1"}}});await f.add();await f.enable();
 const result=await f.service.forward({model:"native-a",messages:[{role:"user",content:"Text"}]});assert.equal(result.usage,null);
 await f.service.forward({model:"native-a",tools:clientTools,messages});const pid=f.clients.at(-1).pid;
 await f.service.pause();assert.throws(()=>process.kill(pid,0),{code:"ESRCH"});assert.equal((await f.service.status()).enabled,true);assert.equal((await f.service.status()).running,false);await f.service.startEnabled();assert.equal((await f.service.status()).running,true);
});
test("a second ACP runtime preserves the live group and its pending tool results", async t => {
  const f = await fixture(t);
  const contender = f.create();
  try {
    await f.add();
    await f.enable();
    const first = await f.service.forward({ model: "native-a", tools: clientTools, messages });
    const group = structuredClone(f.groups()[0]), requests = f.requests();

    await contender.startEnabled();
    await contender.close();
    assert.equal((await contender.status()).running, false);
    assert.equal(f.requests(), requests);
    assert.deepEqual(f.groups(), [group]);
    const resumed = await f.service.forward(follow(first));
    assert.equal(resumed.executionId, first.executionId);

    await f.service.pause();
    await contender.startEnabled();
    assert.equal((await contender.status()).running, true);
    assert.equal((await f.service.status()).running, false);
  } finally {
    await contender.close();
  }
});
test("new native controls clear prior errors and text-check usage requires its own verified response receipt",async t=>{
 let unavailable=false;const f=await fixture(t,{resolve:async()=>{if(unavailable)throw Object.assign(new Error("ACP_CLI_UNAVAILABLE"),{code:"ACP_CLI_UNAVAILABLE"});return process.execPath;},proxyTest:async()=>({model:"acp/native-b",choices:[{message:{content:"Previous fixture check"}}],usage:{total_tokens:0}})});await f.add();await f.enable();
 await f.service.test({revision:(await f.service.status()).revision,model:"native-a"});const checked=(await f.service.status()).lastTest;assert.equal(checked.model,"acp/native-b");assert.equal(checked.usageKnown,false);assert.ok(Number.isFinite(Date.parse(checked.at)));
 await f.service.forward({model:"native-a",messages:[{role:"user",content:"Independent inference"}]});assert.deepEqual((await f.service.status()).lastTest,checked);
 unavailable=true;await assert.rejects(f.service.connect("refresh",{revision:(await f.service.status()).revision}),{code:"ACP_CLI_UNAVAILABLE"});assert.equal((await f.service.status()).lastError,"ACP_CLI_UNAVAILABLE");
 unavailable=false;const login=f.service.connect("login",{revision:(await f.service.status()).revision});const rejected=assert.rejects(login,{code:"ACP_CANCELED"});let status;for(let i=0;i<100;i++){status=await f.service.status();if(status.busy)break;await delay(5);}assert.ok(status.busy);assert.equal(status.lastError,null);await f.service.cancel(status.operation.id);await rejected;
});
