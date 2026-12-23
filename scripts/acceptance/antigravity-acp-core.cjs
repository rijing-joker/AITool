"use strict";
// Isolated pinned-core verification; optional official CLI uses synthetic
// Gemini auth and loopback inference only. No installed core or login moves.
const assert=require("node:assert/strict"),fs=require("node:fs/promises"),path=require("node:path"),os=require("node:os"),http=require("node:http"),net=require("node:net"),crypto=require("node:crypto"),{spawn}=require("node:child_process"),YAML=require("yaml");
const {createService}=require("../../src/lib/proxy/extensions/acp"),rpc=require("../../src/lib/proxy/extensions/acp/rpc"),direct=require("../../src/lib/proxy/extensions/http");
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms)),listen=server=>new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const close=server=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections?.();});
function collector(port,key,records){
 const socket=net.connect(port,"127.0.0.1");let data=Buffer.alloc(0),ready=false;
 function parse(offset=0){const prefix=String.fromCharCode(data[offset]),end=data.indexOf("\r\n",offset);if(end<0)return;const value=data.subarray(offset+1,end).toString(),next=end+2;
  if(prefix==="+")return{value,next};if(prefix==="$" ){const size=Number(value);if(size<0)return{value:null,next};if(data.length<next+size+2)return;return{value:data.subarray(next,next+size).toString(),next:next+size+2};}
  if(prefix==="*"){let cursor=next,rows=[];for(let i=0;i<Number(value);i++){const parsed=parse(cursor);if(!parsed)return;rows.push(parsed.value);cursor=parsed.next;}return{value:rows,next:cursor};}if(prefix===":")return{value:Number(value),next};throw new Error("Unexpected RESP frame");
 }
 socket.on("connect",()=>socket.write(`*2\r\n$4\r\nAUTH\r\n$${key.length}\r\n${key}\r\n`));
 socket.on("data",chunk=>{data=Buffer.concat([data,chunk]);for(;;){const frame=parse();if(!frame)break;data=data.subarray(frame.next);if(frame.value==="OK"&&!ready){ready=true;socket.write("*2\r\n$9\r\nSUBSCRIBE\r\n$5\r\nusage\r\n");}else if(Array.isArray(frame.value)&&frame.value[0]==="message")records.push(JSON.parse(frame.value[2]));}});socket.on("error",()=>{});return socket;
}
(async()=>{
 const [, , core, mode, library] = process.argv;
 const relay = mode === "--responses-relay", native = relay ? null : mode;
 const version = relay ? "8.1.37" : "8.0.76";
 const releases = {
  "linux-x64": { arch: "amd64", suffix: "so", sha: "f0c217e75ac21ac3af9c2fe7273c5c8c9a4135f7b5dbc0bc9a1c93005b6c7e56" },
  "darwin-arm64": { arch: "arm64", suffix: "dylib", sha: "3ec6bd97ed9a2b388ae7364dc214232b301426ab0f8d9fb06c7868a1142f5421" },
 };
 const release = releases[`${process.platform}-${process.arch}`];
 if (relay) assert.ok(release, "Expected the official linux/amd64 or darwin/arm64 core");
 const sha = relay ? release.sha : "120fe02acee5e338b634057ea420088d17748b2461a23dd2ab77c7bc84ae17ea";
 assert.ok(path.isAbsolute(core||""));assert.equal(crypto.createHash("sha256").update(await fs.readFile(core)).digest("hex"),sha);
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"aitool-acp-core-")),clientKey=crypto.randomBytes(24).toString("hex"),managementKey=crypto.randomBytes(24).toString("hex"),records=[],clients=[],googleCalls=[];
 const protocol=require("../../src/lib/proxy/extensions/acp/protocol"),parse=protocol.parse;protocol.parse=(body,models)=>{try{return parse(body,models);}catch(error){require("node:fs").writeFileSync(path.join(root,"rejected-synthetic-request.json"),JSON.stringify(body,null,2));console.error("Rejected synthetic request evidence:",path.join(root,"rejected-synthetic-request.json"));throw error;}};
 const defaultFiles=[".config/antigravity/credential-user-scope",".gemini/antigravity-cli/antigravity-oauth-token",".gemini/antigravity-cli/settings.json",".gemini/config/mcp_config.json"].map(file=>path.join(os.homedir(),file));
 const fingerprints=async()=>Promise.all(defaultFiles.map(async file=>{try{const stat=await fs.stat(file);assert.ok(stat.size<=1024*1024);return crypto.createHash("sha256").update(await fs.readFile(file)).digest("hex");}catch(error){if(error.code==="ENOENT")return null;throw error;}})),defaultBefore=await fingerprints();
 let child,service,socket,google;const checks=[],nativeUsage=[],permissions=[];
 try{
  if(native){
   assert.ok(path.isAbsolute(native));google=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);let body;try{body=JSON.parse(Buffer.concat(chunks));}catch{body={};}
    googleCalls.push({path:req.url,bytes:Buffer.concat(chunks).length});
    if(req.url.includes("streamGenerateContent")){
      const serialized=JSON.stringify(body),returned=(body.contents||[]).some(content=>(content.parts||[]).some(part=>/lookup/.test(part.functionResponse?.name||""))),useTools=serialized.includes("client tools");
      const names=(body.tools||[]).flatMap(tool=>tool.functionDeclarations||tool.function_declarations||[]).map(tool=>tool.name).filter(name=>/lookup/.test(name));
      googleCalls.at(-1).clientSchemas=(body.tools||[]).flatMap(tool=>tool.functionDeclarations||tool.function_declarations||[]).filter(tool=>/lookup/.test(tool.name));
      googleCalls.at(-1).functionResponses=(body.contents||[]).flatMap(content=>content.parts||[]).filter(part=>/lookup/.test(part.functionResponse?.name||""));
      const parts=useTools&&!returned&&names.length?[{functionCall:{name:names[0],args:{key:"alpha",toolSummary:"Fixture client lookup"}}}]:[{text:returned?"Official fixture tool result accepted":"Official fixture text answer"}];
      const payload={candidates:[{content:{role:"model",parts},finishReason:"STOP"}],usageMetadata:{promptTokenCount:20,cachedContentTokenCount:4,candidatesTokenCount:3,thoughtsTokenCount:2,totalTokenCount:25}};
      res.writeHead(200,{"content-type":"text/event-stream"});res.end("data: "+JSON.stringify(payload)+"\n\n");
    }else{res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify(req.url.includes("generateContent")?{candidates:[{content:{role:"model",parts:[{text:"Fixture title"}]},finishReason:"STOP"}]}:{models:[{name:"models/gemini-2.5-flash",displayName:"Fixture",supportedGenerationMethods:["generateContent"]}]}));}
   });await listen(google);
  }
  const reservation=http.createServer();await listen(reservation);const port=reservation.address().port;await close(reservation);
  await fs.mkdir(path.join(root,"auths"));await fs.mkdir(path.join(root,"launch"));
  const config={"config-version":8,server:{host:"127.0.0.1",port},management:{"secret-key":managementKey,"allow-remote":false,"disable-control-panel":true},access:{"api-keys":[clientKey]},oauth:{"auth-dir":path.join(root,"auths")},observability:{logs:{"request-log":false,"error-logs-max-files":0},usage:{"usage-statistics-enabled":true,"redis-usage-queue-retention-seconds":3600}},routing:{retry:{"request-retry":0}},"api-keys":{"openai-compatibility":[]}};
  const otherKey=crypto.randomBytes(24).toString("hex");
  if (relay) {
   assert.ok(path.isAbsolute(library||""));
   const dir = path.join(root, "plugins"), bin = path.join(dir, process.platform, release.arch);
   await fs.mkdir(bin, { recursive: true });
   await fs.copyFile(library, path.join(bin, `aitool-acp-responses.${release.suffix}`));
   config.access["api-keys"].push(otherKey);
   config.plugins = { enabled: true, dir, configs: { "aitool-acp-responses": { enabled: true, bridge_profile: path.join(root, "acp") } } };
  }
  await fs.writeFile(path.join(root,"config.yaml"),YAML.stringify(config),{mode:0o600});const output=require("node:fs").openSync(path.join(root,"core.log"),"a");child=spawn(core,["-config",path.join(root,"config.yaml"),"-local-model"],{cwd:path.join(root,"launch"),stdio:["ignore",output,output]});require("node:fs").closeSync(output);
  const base=`http://127.0.0.1:${port}`,headers={authorization:`Bearer ${clientKey}`,"content-type":"application/json"};
  for(let i=0;i<80;i++){try{if((await direct.request(base+"/v1/models",{headers,timeout:500})).status===200)break;}catch{}if(i===79)throw new Error("Core not ready");await delay(100);}
  socket=collector(port,managementKey,records);await delay(150);
  const management=async(method,route,options={})=>{const result=await direct.request(base+route,{method,headers:{authorization:`Bearer ${managementKey}`,"content-type":"application/json",...(options.ifMatch?{"if-match":options.ifMatch}:{})},...(options.body?{body:JSON.stringify(options.body)}:{})});let data;try{data=JSON.parse(result.body);}catch{}return{ok:result.status>=200&&result.status<300,status:result.status,data,etag:result.headers.etag};};
  const profileRoot=path.join(root,"acp"),clientOptions=native?{testCommand:{binary:native,args:["acp","--gemini-dir","REPLACED","--app-data-dir","antigravity-cli","--disable-telemetry","--include-default-customizations=false",`--cloud_code_endpoint=http://127.0.0.1:${google.address().port}`]},testEnvironment:{GEMINI_API_KEY:"fixture-not-a-real-key",GOOGLE_GEMINI_BASE_URL:`http://127.0.0.1:${google.address().port}`}}:{testCommand:{binary:process.execPath,args:[path.resolve(__dirname,"../../test/fixtures/acp-native-fixture.cjs")]}};
  service=createService({root:profileRoot,request:management,resolve:async()=>native||process.execPath,clientOptions,clientFactory:options=>{
   if(native){options.testCommand={...options.testCommand,args:options.testCommand.args.map(arg=>arg==="REPLACED"?path.join(options.profile,".gemini"):arg)};}
   const client=rpc.createClient(options);clients.push(client);client.on("permission",value=>permissions.push(value));const call=client.call;client.call=async(method,params,settings)=>{const value=await call(method,params,settings);if(method==="session/prompt")nativeUsage.push(value.usage);return value;};if(native){const initialize=client.initialize;client.initialize=async signal=>{const result=await initialize(signal);await client.call("authenticate",{methodId:"gemini-api-key"},{signal});return result;};}return client;
  }});
  assert.equal((await service.status()).enabled,false);await service.configure({action:"add-account",label:"Synthetic account",revision:(await service.status()).revision});await service.enable((await service.status()).revision);
  const model=(await service.status()).accounts[0].models.find(row=>native?row.id.includes("gemini-2.5-flash"):row.id==="native-a")?.id||(await service.status()).accounts[0].models[0].id;
  for(let i=0;i<100;i++){const result=await direct.request(base+"/v1/models",{headers});const list=JSON.parse(result.body);if(list.data?.some(row=>row.id===`acp/${model}`))break;if(i===99)throw new Error("Managed model not ready");await delay(100);}
  const request=async(route,body,key=clientKey)=>{const result=await direct.request(base+route,{method:"POST",headers:{...headers,authorization:`Bearer ${key}`},body:JSON.stringify(body),timeout:relay?20000:120000});let parsed;try{parsed=JSON.parse(result.body);}catch{}return{...result,parsed,text:result.body.toString()};};
  for(const stream of [false,true])for(const format of ["chat","responses"]){const body=format==="chat"?{model:`acp/${model}`,messages:[{role:"system",content:"Exact fixture system instructions"},{role:"user",content:"Fixture text"}],stream}:{model:`acp/${model}`,instructions:"Exact fixture system instructions",input:"Fixture text",stream};const result=await request(format==="chat"?"/v1/chat/completions":"/v1/responses",body);assert.equal(result.status,200,result.text);assert.match(result.text,/fixture.*(?:answer|text)/i);checks.push(`${format}:${stream?"SSE":"JSON"}`);}
  const tools=[{type:"function",function:{name:"lookup",parameters:{type:"object",properties:{key:{type:"string"}}}}}],messages=[{role:"user",content:"Use client tools."}];
  const first=await request("/v1/chat/completions",{model:`acp/${model}`,messages,tools});assert.equal(first.status,200,first.text);const message=first.parsed.choices[0].message;await fs.writeFile(path.join(root,"native-contract.json"),JSON.stringify({nativeUsage,permissions,googleCalls},null,2));assert.ok(message.tool_calls?.length,first.text);
  const second=await request("/v1/chat/completions",{model:`acp/${model}`,tools,messages:[...messages,message,...message.tool_calls.map(call=>({role:"tool",tool_call_id:call.id,content:"RESULT alpha"}))]});assert.equal(second.status,200,second.text);assert.match(second.text,/result/i);checks.push("actual client-tool round trip");
  const events=result=>result.text.split("\n").filter(line=>line.startsWith("data: ")&&line!=="data: [DONE]").map(line=>JSON.parse(line.slice(6)));
  for(const stream of [false,true]){
   const input=[{role:"user",content:"Use client tools."}],responseTools=tools.map(({function:f})=>({type:"function",...f}));
   const a=await request("/v1/responses",{model:`acp/${model}`,input,tools:responseTools,stream});assert.equal(a.status,200,a.text);const response=a.parsed||events(a).find(row=>row.type==="response.completed")?.response;assert.ok(response?.output,a.text);
   const calls=response.output.filter(row=>row.type==="function_call");assert.ok(calls.length,a.text);
   const b=await request("/v1/responses",{model:`acp/${model}`,tools:responseTools,stream,input:[...input,...response.output,...calls.map(row=>({type:"function_call_output",call_id:row.call_id,output:"RESULT alpha"}))]});assert.equal(b.status,200,b.text);assert.match(b.text,/result/i);checks.push(`Responses ${stream?"SSE":"JSON"} client-tool round trip`);
  }
  const chatSse=await request("/v1/chat/completions",{model:`acp/${model}`,messages,tools,stream:true});assert.equal(chatSse.status,200,chatSse.text);const chunks=events(chatSse),sseCalls=chunks.flatMap(row=>row.choices?.[0]?.delta?.tool_calls||[]).map(({index,...row})=>row),sseMessage={role:"assistant",content:chunks.map(row=>row.choices?.[0]?.delta?.content||"").join("")||null,tool_calls:sseCalls};assert.ok(sseCalls.length);
  const chatSseResult=await request("/v1/chat/completions",{model:`acp/${model}`,tools,stream:true,messages:[...messages,sseMessage,...sseCalls.map(call=>({role:"tool",tool_call_id:call.id,content:"RESULT alpha"}))]});assert.equal(chatSseResult.status,200,chatSseResult.text);assert.match(chatSseResult.text,/result/i);checks.push("Chat SSE client-tool round trip");
  await delay(250);await fs.writeFile(path.join(root,"raw-usage.json"),JSON.stringify(records,null,2));
  const usageRecords=records.filter(row=>row.request_id);
  const paths=require("../../src/lib/proxy/paths");paths.usageDir=path.join(root,"usage");paths.bucketsStatePath=path.join(paths.usageDir,"buckets.json");paths.pricingPath=path.join(paths.usageDir,"pricing.json");
  const normalize=require("../../src/lib/proxy/usage-record").normalizeRecord,normalized=usageRecords.map(normalize);assert.equal(normalized.length,12);assert.equal(new Set(normalized.map(row=>row.acp_execution_id)).size,8);assert.equal(normalized.filter(row=>row.usage_known).length,8);assert.ok(normalized.every(row=>row.acp_response_id&&!row.response_headers&&!row.api_key&&!row.source));
  const localApi=require("../../src/lib/local-api");localApi.resolveQueuePath=()=>path.join(root,"proxy-queue.jsonl");const bridge=require("../../src/lib/proxy/usage-bridge");for(const record of usageRecords)bridge.handleUsagePayload(JSON.stringify(record));await delay(1100);await bridge.stopBridge();
  const buckets=JSON.parse(await fs.readFile(paths.bucketsStatePath)).buckets,expectedTokens=normalized.filter(row=>row.usage_known).reduce((sum,row)=>sum+row.tokens.totalTokens,0);assert.equal(Object.values(buckets).reduce((sum,row)=>sum+row.total_tokens,0),expectedTokens);assert.equal(Object.values(buckets).reduce((sum,row)=>sum+row.reasoning_output_tokens,0),0);
  const nativeProof={coveredSessions:0,twoPassSync:false};
  if(native){const state=(await service.store.load()).state,profile=await service.store.profile(state.active),brain=path.join(profile,".gemini/antigravity-cli/brain"),files=(await fs.readdir(brain)).filter(id=>/^[a-f0-9-]{36}$/.test(id)).map(id=>path.join(brain,id,".system_generated/logs/transcript_full.jsonl")),accounting=require("../../src/lib/proxy/extensions/acp/accounting");
   const covered=files.filter(file=>accounting.readMarker(file)?.phase==="known");assert.equal(covered.length,8);const cursors={files:{},hourly:{buckets:{}}},queuePath=path.join(root,"native-queue.jsonl"),rollout=require("../../src/lib/rollout"),stable=value=>JSON.stringify(value,(key,row)=>key==="updatedAt"?undefined:row);await rollout.parseAntigravityIncremental({sessionFiles:covered,cursors,queuePath});const firstPass=stable(cursors);await rollout.parseAntigravityIncremental({sessionFiles:covered,cursors,queuePath});assert.equal(stable(cursors),firstPass);assert.equal(Object.values(cursors.hourly.buckets).reduce((sum,row)=>sum+row.totals.total_tokens,0),0);nativeProof.coveredSessions=covered.length;nativeProof.twoPassSync=true;
  }
  assert.deepEqual(await fingerprints(),defaultBefore);
  if (relay) {
   const route = "/v1/responses", modelAlias = `acp/${model}`;
   const first = await request(route, { model: modelAlias, instructions: "Fixture instructions", input: "Fixture next turn" });
   assert.equal(first.status, 200, first.text);
   assert.match(first.parsed.id, /^resp_acp_/);
   const continuation = { model: modelAlias, previous_response_id: first.parsed.id, input: "Follow-up text", stream: true };
   const spawned = clients.length;
   const foreign = await request(route, continuation, otherKey);
   assert.equal(foreign.status, 409, foreign.text);
   const continued = await request(route, continuation);
   assert.equal(continued.status, 200, continued.text);
   assert.equal(events(continued).at(-1)?.response?.usage?.total_tokens, 25);
   assert.equal(clients.length, spawned);
   checks.push("native HTTP previous_response_id, SSE and caller isolation");
  }
  const report={root,nativeOfficial:Boolean(native),core:version,relay,checks,records:usageRecords.length,executionIdentities:8,knownUsageResponses:8,bridgeTokens:expectedTokens,nativeProof,defaultCredentialFilesUnchanged:true,homeOverridden:false,googleCalls:googleCalls.length,nativeUsage,permissions,usageEvidence:usageRecords.map(row=>({requestId:row.request_id,executionId:row.execution_id,provider:row.provider,executor:row.executor_type,tokens:row.tokens,responseHeaders:row.response_headers})),syntheticData:true,realOAuthVerified:false};
  await service.disable();assert.equal((await service.status()).enabled,false);await service.close();for(const client of clients)if(client.pid)assert.throws(()=>process.kill(client.pid,0),{code:"ESRCH"});
  await fs.writeFile(path.join(root,"report.json"),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
 }finally{await service?.close();socket?.destroy();if(child&&child.exitCode===null&&child.signalCode===null){child.kill();await Promise.race([new Promise(resolve=>child.once("close",resolve)),delay(2000)]);if(child.exitCode===null&&child.signalCode===null)child.kill("SIGKILL");}if(google)await close(google);}
})().catch(error=>{console.error(error);process.exitCode=1;});
