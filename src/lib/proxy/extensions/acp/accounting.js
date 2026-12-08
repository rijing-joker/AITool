"use strict";
// Body-free proof links native UUID/generation coverage to the exact proxy
// response. Unknown receipts never authorize discarding ordinary AGY usage.
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const durable=require("../../../native-recovery-file"),native=require("../../../antigravity-native"),{rootOf}=require("./state");
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i,cache=new Map();
const sign=(value,key)=>crypto.createHmac("sha256",key).update(JSON.stringify(value)).digest("hex");
function bounded(file,maximum){
 let current=path.parse(file).root;for(const name of path.relative(current,file).split(path.sep)){current=path.join(current,name);const stat=fs.lstatSync(current);if(stat.isSymbolicLink()||current!==file&&!stat.isDirectory())throw new Error("ACP metadata path redirected");}
 const handle=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
 try{const before=fs.fstatSync(handle);if(!before.isFile()||before.size>maximum||(before.mode&0o077)||process.getuid&&before.uid!==process.getuid())throw new Error("Private ACP metadata invalid");const bytes=Buffer.alloc(before.size+1);let offset=0;while(offset<bytes.length){const read=fs.readSync(handle,bytes,offset,bytes.length-offset,offset);if(!read)break;offset+=read;}const after=fs.fstatSync(handle),leaf=fs.lstatSync(file);if(offset!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs||leaf.ino!==before.ino||leaf.dev!==before.dev||leaf.isSymbolicLink())throw new Error("ACP metadata changed");return JSON.parse(bytes.subarray(0,offset));}finally{fs.closeSync(handle);}
}
function markerPath(file){const root=require("../../../antigravity-discovery").transcriptRoot(file);if(!root)return null;const id=path.basename(path.dirname(path.dirname(path.dirname(file))));return UUID.test(id)?path.join(root,"brain",id,".system_generated","aitool-acp-accounting.json"):null;}
function readMarker(file){
 const marker=markerPath(file);if(!marker)return null;
 try{
  const nativeRoot=require("../../../antigravity-discovery").transcriptRoot(file),profile=path.dirname(path.dirname(nativeRoot)),accounts=path.dirname(profile),root=path.dirname(accounts),id=path.basename(profile);
  if(path.basename(accounts)!=="accounts"||!/^[a-f0-9]{32}$/.test(id)||nativeRoot!==path.join(profile,".gemini","antigravity-cli"))return null;
  const state=bounded(path.join(root,"state.json"),1024*1024),record=bounded(marker,4096),{signature,...body}=record;
  if(state.version!==1||body.version!==1||!state.accounts?.some(row=>row.id===id)||!UUID.test(body.executionId||"")||body.nativeSessionId!==path.basename(path.dirname(path.dirname(path.dirname(file))))||signature!==sign(body,state.token)||!["pending","known","unknown"].includes(body.phase)||body.phase==="known"&&(!Number.isSafeInteger(body.maxGeneration)||body.maxGeneration<0))return null;
  if(body.covered!=null&&(!Array.isArray(body.covered)||body.covered.length>128||body.covered.some(range=>!Array.isArray(range)||range.length!==2||!range.every(Number.isSafeInteger)||range[0]<0||range[1]<range[0])))return null;
  return body;
 }catch{return null;}
}
function coverage(record){
 return record?.covered??(record?.phase==="known"&&record.maxGeneration>=0?[[0,record.maxGeneration]]:[]);
}
function covers(record,index){
 return Number.isSafeInteger(index)&&coverage(record).some(([from,to])=>index>=from&&index<=to);
}
async function observedGeneration(profile,nativeSessionId){
 const db=path.join(profile,".gemini","antigravity-cli","conversations",nativeSessionId+".db");
 try{
  await require("../../../provider-switch/agy-account-store").boundary(db);
  const rows=await native.readGenerations(db,require("../../../sqlite-reader").readSqliteJsonRowsAsync,nativeSessionId);
  let last=-1;
  for(const row of rows.values())if(!row.borrowed&&Number.isSafeInteger(row.generationIndex))last=Math.max(last,row.generationIndex);
  return last;
 }catch{return -1;}
}
async function marker({store,state,profile,executionId,nativeSessionId,phase}){
 if(!UUID.test(nativeSessionId||""))return;
 const directory=path.join(profile,".gemini","antigravity-cli","brain",nativeSessionId,".system_generated");await store.prepare(directory);
 const previous=readMarker(path.join(directory,"logs","transcript.jsonl"));
 const covered=coverage(previous);
 let floor=previous?.executionId===executionId?(previous.floor??-1):-1;
 let maxGeneration=previous?.maxGeneration??-1;
 if(phase==="pending"&&previous?.executionId!==executionId&&previous){
  if(covered.length===128)throw require("./state").fail("ACP_CONTINUATION_CHANGED",409);
  floor=Math.max(maxGeneration,await observedGeneration(profile,nativeSessionId));
 }
 if(phase!=="pending"){
  const latest=await observedGeneration(profile,nativeSessionId);
  maxGeneration=Math.max(floor,latest);
  if(phase==="known"){
   // Only the generations after the start of this prompt are paid through
   // its proxy receipt, even when an earlier turn reported unknown usage.
   if(latest<=floor)phase="pending";
   else if(covered.at(-1)?.[1]===floor)covered.at(-1)[1]=latest;
   else covered.push([floor+1,latest]);
  }
 }
 const body={version:1,executionId,nativeSessionId,phase,maxGeneration,floor,covered,at:new Date().toISOString()};
 await durable.write(path.join(directory,"aitool-acp-accounting.json"),JSON.stringify({...body,signature:sign(body,state.token)})+"\n");
}
async function response({store,responseId,coreTraceId,executionId,nativeSessionId,usageKnown}){
 if(!UUID.test(responseId||"")||!UUID.test(executionId||"")||typeof usageKnown!=="boolean"||
    coreTraceId!==undefined&&(typeof coreTraceId!=="string"||!UUID.test(coreTraceId)))throw new Error("ACP metadata invalid");
 const directory=path.join(store.root,"receipts");await store.prepare(directory);
 const record={version:1,responseId,coreTraceId,executionId,nativeSessionId,usageKnown};
 const key=coreTraceId?`core-${coreTraceId}`:responseId;
 await durable.write(path.join(directory,key+".json"),JSON.stringify(record)+"\n");cache.set(key,record);if(cache.size>4096)cache.delete(cache.keys().next().value);
}
function proxyMetadata(record){
 const relay=["aitool-acp-responses","plugin-aitool-acp-responses"].includes(record.provider);
 if(!relay&&record.provider!=="openai-compatible-aitool-antigravity-acp")return null;
 if(UUID.test(record.acp_response_id||"")&&UUID.test(record.acp_execution_id||"")&&typeof record.usage_known==="boolean")return null;
 // The native executor publishes the inbound trace ID and omits response
 // headers from RESP usage. The Chat adapter carries the response ID instead.
 const headers=record.response_headers||{},header=Object.keys(headers).find(key=>key.toLowerCase()==="x-aitool-acp-response-id");
 const value=relay?(record.trace_id||record.request_id):headers[header],id=Array.isArray(value)?value[0]:value;
 if(!UUID.test(id||""))return{usage_known:false};
 const key=relay?`core-${id}`:id;
 let receipt=cache.get(key);if(!receipt)try{receipt=bounded(path.join(rootOf({}),"receipts",key+".json"),4096);}catch{return{usage_known:false};}
 if(receipt.version!==1||(relay?receipt.coreTraceId:receipt.responseId)!==id||!UUID.test(receipt.responseId||"")||!UUID.test(receipt.executionId||"")||typeof receipt.usageKnown!=="boolean")return{usage_known:false};
 return{usage_known:receipt.usageKnown,acp_response_id:receipt.responseId,acp_execution_id:receipt.executionId,...(UUID.test(receipt.nativeSessionId||"")?{native_session_id:receipt.nativeSessionId}:{})};
}
module.exports={markerPath,readMarker,marker,response,proxyMetadata,covers};
