"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),http=require("node:http"),fs=require("node:fs/promises"),os=require("node:os"),path=require("node:path"),{fork,spawn}=require("node:child_process"),{setTimeout:delay}=require("node:timers/promises");
const protocol=require("../src/lib/proxy/extensions/acp/protocol"),api=require("../src/lib/proxy/extensions/acp/api"),{createService}=require("../src/lib/proxy/extensions/acp");
test("ACP controls require local auth, never expose the adapter key, and bound invalid bodies",async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"aitool-acp-api-")),service=createService({root});
 const server=http.createServer((req,res)=>api.handle(req,res,new URL(req.url,"http://localhost"),{isAuthorizedLocalMutation:req=>req.headers.authorization==="Bearer fixture"},{manager:service}));
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await service.close();await fs.rm(root,{recursive:true,force:true});});
 const url=`http://127.0.0.1:${server.address().port}/api/proxy/antigravity-acp`;
 assert.equal((await fetch(url)).status,403);const result=await fetch(url,{headers:{authorization:"Bearer fixture"}});assert.equal(result.headers.get("cache-control"),"no-store");const data=await result.json();assert.equal(data.enabled,false);assert.equal(data.token,undefined);
 for(const body of ["null","[]","{"]){const res=await fetch(url,{method:"POST",headers:{authorization:"Bearer fixture"},body});assert.equal(res.status,400);assert.equal((await res.json()).error,"ACP_JSON_INVALID");}
 const oversized=await fetch(url,{method:"POST",headers:{authorization:"Bearer fixture"},body:"x".repeat(1024*1024+1)});assert.equal(oversized.status,413);assert.equal((await oversized.json()).error,"ACP_REQUEST_LIMIT");
});
test("text controls reject unsupported media, strict/named choices and invalid sampling before native execution",()=>{
 const base={model:"native-a",messages:[{role:"user",content:"Text"}]},models=[{id:"native-a"}];
 const invalid=[{service_tier:"fast"},{response_format:{type:"json_object"}},{tool_choice:"required"},{tool_choice:{type:"function",function:{name:"lookup"}}},{tools:[{type:"function",function:{name:"lookup",strict:true}}]},{messages:[{role:"user",content:[{type:"image_url",image_url:{url:"https://example.test/image"}}]}]},{temperature:3},{top_p:-1},{max_tokens:0}];
 for(const patch of invalid)assert.throws(()=>protocol.parse({...base,...patch},models),error=>error.status===400);
 assert.throws(()=>protocol.parse({...base,messages:[{role:"user",content:"x".repeat(1024*1024)}]},models),{code:"ACP_REQUEST_LIMIT"});
 assert.deepEqual(protocol.parse({...base,temperature:0,top_p:1,max_tokens:1,max_completion_tokens:2},models).ignored,["max_tokens","max_completion_tokens","temperature","top_p"]);
 assert.equal(protocol.parse({...base,tools:[],tool_choice:"none"},models).tools.length,0);
});
test("uncertain managed writes remain recoverable and external edits survive disable",async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"aitool-acp-group-"));let groups=[],revision=0,uncertain=false;
 const request=async(method,route,options)=>{if(method==="GET")return{ok:true,data:structuredClone(groups),etag:`"${revision}"`};assert.equal(options.ifMatch,`"${revision}"`);groups=structuredClone(options.body);revision++;if(uncertain){uncertain=false;throw new Error("Connection lost after commit");}return{ok:true};};
 const service=createService({root,request,resolve:async()=>process.execPath,clientOptions:{testCommand:{binary:process.execPath,args:[path.join(__dirname,"fixtures/acp-native-fixture.cjs")]}}});t.after(async()=>{await service.close();await fs.rm(root,{recursive:true,force:true});});
 await service.configure({action:"add-account",label:"Fixture",revision:(await service.status()).revision});uncertain=true;await assert.rejects(service.enable((await service.status()).revision));assert.equal((await service.status()).running,false);assert.equal(groups.length,1);assert.ok(JSON.parse(await fs.readFile(path.join(root,"managed/aitool-antigravity-acp.json"))).pending);
 await service.disable();assert.equal(groups.length,0);await service.enable((await service.status()).revision);groups[0]["base-url"]="http://127.0.0.1:12345/user-edit";
 await assert.rejects(service.disable(),{code:"ACP_GROUP_CONFLICT"});assert.equal((await service.status()).enabled,false);assert.equal((await service.status()).running,false);assert.equal(groups[0]["base-url"],"http://127.0.0.1:12345/user-edit");
});
async function alive(pid){try{return !/^State:\s+Z/m.test(await fs.readFile(`/proc/${pid}/status`,"utf8"));}catch(error){if(error.code==="ENOENT")return false;throw error;}}
async function gone(pid){for(let i=0;i<100;i++){if(!await alive(pid))return;await delay(30);}assert.fail(`Owned process ${pid} is still running`);}
test("actual IPC parent death and early native exit terminate owned helper processes",{skip:process.platform!=="linux"},async t=>{
 const workerPath=path.resolve(__dirname,"../src/lib/proxy/extensions/acp/worker.cjs"),root=await fs.mkdtemp(path.join(os.tmpdir(),"aitool-acp-ipc-"));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 for(const earlyExit of [false,true]){
  const nativeScript=path.join(root,`native-${earlyExit}.cjs`),parentScript=path.join(root,`parent-${earlyExit}.cjs`);
  await fs.writeFile(nativeScript,`const {spawn}=require('node:child_process'); const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'}); process.stdout.write(JSON.stringify({helper:child.pid})+'\\n'); ${earlyExit?"setTimeout(()=>process.exit(0),50)":"setInterval(()=>{},1000)"};`);
  await fs.writeFile(parentScript,`const {fork}=require('node:child_process'); const worker=fork(${JSON.stringify(workerPath)},[],{stdio:['ignore','ignore','ignore','ipc']}); worker.on('message',m=>{if(m.type==='frame')process.stdout.write(m.line+'\\n'); if(m.type==='started')process.stdout.write(JSON.stringify({native:m.pid})+'\\n');}); worker.send({type:'start',binary:process.execPath,args:[${JSON.stringify(nativeScript)}],cwd:${JSON.stringify(root)},env:process.env}); setInterval(()=>{},1000);`);
  const parent=spawn(process.execPath,[parentScript],{stdio:["ignore","pipe","ignore"]});t.after(()=>parent.kill("SIGKILL"));let raw="",ids={};parent.stdout.on("data",chunk=>{raw+=chunk;for(const line of raw.trim().split("\n")){try{Object.assign(ids,JSON.parse(line));}catch{}}});
  for(let i=0;i<100&&!ids.helper;i++)await delay(10);assert.ok(ids.native&&ids.helper);if(!earlyExit)parent.kill("SIGKILL");await gone(ids.native);await gone(ids.helper);parent.kill("SIGKILL");
 }
});
