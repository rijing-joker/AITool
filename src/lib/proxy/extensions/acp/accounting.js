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
  return body;
 }catch{return null;}
}
async function marker({store,state,profile,executionId,nativeSessionId,phase,nativeUsage}){
 if(!UUID.test(nativeSessionId||""))return;
 const directory=path.join(profile,".gemini","antigravity-cli","brain",nativeSessionId,".system_generated");await store.prepare(directory);
 let maxGeneration=-1;
 if(phase==="known"){
  try{
   const db=path.join(profile,".gemini","antigravity-cli","conversations",nativeSessionId+".db"),rows=await native.readGenerations(db,require("../../../sqlite-reader").readSqliteJsonRowsAsync),unique=new Map();
   for(const row of rows.values())if(Number.isSafeInteger(row.generationIndex)&&row.generationIndex>=0)unique.set(row.generationIndex,row);
   for(const index of unique.keys())maxGeneration=Math.max(maxGeneration,index);
   // Generation membership proves ownership. Local transcript metadata may
   // contain prompt estimates differing from the official ACP usage report.
   if(!unique.size){phase="pending";maxGeneration=-1;}
  }catch{phase="pending";}
 }
 const body={version:1,executionId,nativeSessionId,phase,maxGeneration,at:new Date().toISOString()};
 await durable.write(path.join(directory,"aitool-acp-accounting.json"),JSON.stringify({...body,signature:sign(body,state.token)})+"\n");
}
async function response({store,responseId,executionId,nativeSessionId,usageKnown}){
 if(!UUID.test(responseId||"")||!UUID.test(executionId||"")||typeof usageKnown!=="boolean")throw new Error("ACP metadata invalid");
 const directory=path.join(store.root,"receipts");await store.prepare(directory);
 const record={version:1,responseId,executionId,nativeSessionId,usageKnown};
 await durable.write(path.join(directory,responseId+".json"),JSON.stringify(record)+"\n");cache.set(responseId,record);if(cache.size>4096)cache.delete(cache.keys().next().value);
}
function proxyMetadata(record){
 if(record.provider!=="openai-compatible-aitool-antigravity-acp")return null;
 if(!record.response_headers)return{usage_known:false};
 const headers=record.response_headers,key=Object.keys(headers).find(key=>key.toLowerCase()==="x-aitool-acp-response-id"),value=key&&headers[key],id=Array.isArray(value)?value[0]:value;
 if(!UUID.test(id||""))return{usage_known:false};
 let receipt=cache.get(id);if(!receipt)try{receipt=bounded(path.join(rootOf({}),"receipts",id+".json"),4096);}catch{return{usage_known:false};}
 if(receipt.version!==1||receipt.responseId!==id||!UUID.test(receipt.executionId||"")||typeof receipt.usageKnown!=="boolean")return{usage_known:false};
 return{usage_known:receipt.usageKnown,acp_response_id:id,acp_execution_id:receipt.executionId,...(UUID.test(receipt.nativeSessionId||"")?{native_session_id:receipt.nativeSessionId}:{})};
}
module.exports={markerPath,readMarker,marker,response,proxyMetadata};
