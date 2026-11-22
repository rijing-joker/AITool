"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs/promises"),path=require("node:path"),os=require("node:os"),crypto=require("node:crypto"),{DatabaseSync}=require("node:sqlite");
const {createStore}=require("../src/lib/proxy/extensions/acp/state"),accounting=require("../src/lib/proxy/extensions/acp/accounting"),rollout=require("../src/lib/rollout"),discovery=require("../src/lib/antigravity-discovery"),sources=require("../src/lib/session-sources"),protocol=require("../src/lib/proxy/extensions/acp/protocol");
function varint(value){const bytes=[];let n=BigInt(value);do{let b=Number(n&127n);n>>=7n;if(n)b|=128;bytes.push(b);}while(n);return Buffer.from(bytes);}
function field(tag,value){const bytes=typeof value==="string"?Buffer.from(value):value;return typeof value==="number"?Buffer.concat([varint(tag*8),varint(value)]):Buffer.concat([varint(tag*8+2),varint(bytes.length),bytes]);}
const proto=(...parts)=>Buffer.concat(parts);
const generation=()=>field(1,proto(field(19,"gemini-flash-worker-agy"),field(4,proto(field(1,1),field(2,4),field(3,8),field(5,2),field(9,5),field(10,3)))));
async function fixture(t){
 const home=await fs.mkdtemp(path.join(os.tmpdir(),"aitool-acp-accounting-")),root=path.join(home,".aitool/proxy/antigravity-acp"),store=createStore({root}),id="a".repeat(32),sid=crypto.randomUUID(),executionId=crypto.randomUUID();
 const initial=await store.load();const {state}=await store.update(initial.revision,state=>{state.accounts.push({id,label:"Fixture",models:[],authenticated:true});state.active=id;return state;});const profile=await store.profile(id),nativeRoot=path.join(profile,".gemini/antigravity-cli"),file=path.join(nativeRoot,"brain",sid,".system_generated/logs/transcript_full.jsonl");
 await fs.mkdir(path.dirname(file),{recursive:true});await fs.mkdir(path.join(nativeRoot,"conversations"));
 const db=new DatabaseSync(path.join(nativeRoot,"conversations",sid+".db"));db.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY,data BLOB);CREATE TABLE steps(idx INTEGER PRIMARY KEY,step_type INTEGER,metadata BLOB)");
 const lines=[];async function add(index){const step=index*2+1;db.prepare("INSERT INTO gen_metadata VALUES(?,?)").run(index,generation());db.prepare("INSERT INTO steps VALUES(?,15,?)").run(step,field(20,index?field(3,index):Buffer.alloc(0)));lines.push({type:"USER_INPUT",step_index:step-1,created_at:"2026-11-18T10:00:00Z",content:"Fixture question"},{type:"PLANNER_RESPONSE",step_index:step,status:"DONE",created_at:"2026-11-18T10:01:00Z",content:"Fixture answer"});await fs.writeFile(file,lines.map(JSON.stringify).join("\n")+"\n");}
 await add(0);t.after(async()=>{db.close();await fs.rm(home,{recursive:true,force:true});});return{home,root,store,state,profile,nativeRoot,file,sid,executionId,add};
}
test("signed generation coverage defers pending cursors and excludes only the proven execution, preserving later native resumes",async t=>{
 const f=await fixture(t),cursors={files:{},hourly:{buckets:{}}},queuePath=path.join(f.home,"native-queue.jsonl");
 await accounting.marker({...f,nativeSessionId:f.sid,phase:"pending"});await rollout.parseAntigravityIncremental({sessionFiles:[f.file],cursors,queuePath});assert.deepEqual(cursors.files,{});
 await accounting.marker({...f,nativeSessionId:f.sid,phase:"known",nativeUsage:{inputTokens:5,outputTokens:8,cachedReadTokens:2,cachedWriteTokens:0,thoughtTokens:3,totalTokens:15}});
 assert.equal(accounting.readMarker(f.file).maxGeneration,0);await rollout.parseAntigravityIncremental({sessionFiles:[f.file],cursors,queuePath});assert.equal(Object.values(cursors.hourly.buckets).reduce((sum,row)=>sum+row.totals.total_tokens,0),0);
 await f.add(1);await rollout.parseAntigravityIncremental({sessionFiles:[f.file],cursors,queuePath});assert.equal(Object.values(cursors.hourly.buckets).reduce((sum,row)=>sum+row.totals.total_tokens,0),15);
 const bytes=await fs.readFile(queuePath);await rollout.parseAntigravityIncremental({sessionFiles:[f.file],cursors,queuePath});assert.deepEqual(await fs.readFile(queuePath),bytes);
});
test("unknown or altered ownership does not authorize excluding ordinary native usage",async t=>{
 const f=await fixture(t);await accounting.marker({...f,nativeSessionId:f.sid,phase:"unknown"});assert.equal(accounting.readMarker(f.file).phase,"unknown");
 const marker=accounting.markerPath(f.file),row=JSON.parse(await fs.readFile(marker));row.phase="known";row.maxGeneration=100;await fs.writeFile(marker,JSON.stringify(row),{mode:0o600});assert.equal(accounting.readMarker(f.file),null);
 const cursors={files:{},hourly:{buckets:{}}};await rollout.parseAntigravityIncremental({sessionFiles:[f.file],cursors,queuePath:path.join(f.home,"queue.jsonl")});assert.equal(Object.values(cursors.hourly.buckets).reduce((sum,row)=>sum+row.totals.total_tokens,0),15);
});
test("AiTool ACP profiles are read-only even when selected as GEMINI_HOME",async t=>{
 const f=await fixture(t),roots=await discovery.discoverRoots({home:f.home,env:{GEMINI_HOME:path.dirname(f.nativeRoot)}}),selected=roots.roots.find(root=>root.realpath===f.nativeRoot);
 assert.equal(selected.kind,"aitool-acp");assert.equal(selected.readOnly,true);
 const rows=await sources.list("agy",f.home,{GEMINI_HOME:path.dirname(f.nativeRoot)},async file=>assert.ok(file.startsWith(f.home+path.sep)));assert.equal(rows[0].nativeRootKind,"aitool-acp");assert.equal(rows[0].resumeCommand,null);
});
test("semantic continuation identity tolerates text-part and JSON-key formatting while preserving instruction and tool changes",()=>{
 const a=[{role:"user",content:"Question"},{role:"assistant",content:null,tool_calls:[{id:"call_a",type:"function",function:{name:"lookup",arguments:'{"a":1,"b":2}'}}]}];
 const b=[{role:"user",content:[{type:"text",text:"Question"}]},{role:"assistant",content:"",tool_calls:[{id:"call_a",type:"function",function:{name:"lookup",arguments:'{ "b":2, "a":1 }'}}]}];
 assert.equal(protocol.historyDigest(a),protocol.historyDigest(b));b[0].content[0].text="Changed";assert.notEqual(protocol.historyDigest(a),protocol.historyDigest(b));
 const omitted=structuredClone(a);delete omitted[1].content;assert.equal(protocol.historyDigest(a),protocol.historyDigest(omitted));
 assert.deepEqual(protocol.usage({inputTokens:16,outputTokens:5,cachedReadTokens:4,cachedWriteTokens:0,thoughtTokens:2,totalTokens:25}).completion_tokens,5);
 assert.equal(protocol.usage({inputTokens:16,outputTokens:3,cachedReadTokens:4,cachedWriteTokens:0,thoughtTokens:2,totalTokens:25}),null);assert.equal(protocol.usage({totalTokens:0}),null);
});
test("ACP core records without a verified receipt retain unknown usage instead of inferred zero",()=>{
 const normalize=require("../src/lib/proxy/usage-record").normalizeRecord;
 const row=normalize({request_id:"fixture-request",provider:"openai-compatible-aitool-antigravity-acp",timestamp:"2026-11-18T10:00:00Z",tokens:{total_tokens:0},api_key:"fixture-private",source:"fixture-upstream"});
 assert.equal(row.usage_known,false);assert.equal(row.api_key,undefined);assert.equal(row.source,undefined);assert.equal(row.response_headers,undefined);
 assert.equal(accounting.proxyMetadata({provider:"another",response_headers:{}}),null);
});
