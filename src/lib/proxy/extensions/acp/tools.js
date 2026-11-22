"use strict";
const net=require("node:net"),crypto=require("node:crypto"),path=require("node:path");
const {fail}=require("./state"),{LIMIT}=require("./rpc");
async function createTransport({tools,onCall,waitMs=600000}) {
 const key=crypto.randomBytes(32).toString("hex"),sockets=new Set(),pending=new Map();let closed=false;
 const used=new Set(tools.filter(tool=>tool.function.name.length<=46).map(tool=>tool.function.name));
 const declarations=tools.map(({function:f})=>{let name=f.name;if(name.length>46){let nonce=0;do{name="aitool_"+crypto.createHash("sha256").update(f.name+":"+nonce++).digest("hex").slice(0,24);}while(used.has(name));used.add(name);}return{name,originalName:f.name,description:name===f.name?f.description||"":`Client tool ${f.name}. ${f.description||""}`,inputSchema:f.parameters||{type:"object",properties:{}}};});
 const visibleDeclarations=declarations.map(({originalName,...row})=>row);
 if(Buffer.byteLength(JSON.stringify({tools:visibleDeclarations}))>LIMIT)throw fail("ACP_REQUEST_LIMIT",413);
 const server=net.createServer({allowHalfOpen:true},socket=>{
  if(sockets.size>=32){socket.destroy();return;}sockets.add(socket);let data=Buffer.alloc(0),handled=false;
  const timer=setTimeout(()=>socket.destroy(),4000);socket.on("error",()=>{});socket.once("close",()=>{clearTimeout(timer);sockets.delete(socket);});
  const reply=value=>{clearTimeout(timer);if(!socket.destroyed)socket.end(JSON.stringify(value)+"\n");};
  socket.on("data",chunk=>{
   if(handled)return;if(data.length+chunk.length>LIMIT){socket.destroy();return;}data=Buffer.concat([data,chunk]);const i=data.indexOf(10);if(i<0)return;handled=true;clearTimeout(timer);
   let frame;try{frame=JSON.parse(data.subarray(0,i));}catch{socket.destroy();return;}
   const request=frame.request,expected=Buffer.from(key),actual=Buffer.from(typeof frame.key==="string"?frame.key:"");
   if(expected.length!==actual.length || !crypto.timingSafeEqual(expected,actual) || !request || request.id===undefined){socket.destroy();return;}
   const result=value=>reply({jsonrpc:"2.0",id:request.id,result:value}),error=()=>reply({jsonrpc:"2.0",id:request.id,error:{code:-32602,message:"Client tool unavailable"}});
   if(request.method==="initialize")return result({protocolVersion:"2024-11-05",capabilities:{tools:{}},serverInfo:{name:"aitool-client-tools",version:"1"}});
   if(request.method==="tools/list")return result({tools:visibleDeclarations});
   if(request.method==="ping")return result({});
   if(request.method!=="tools/call" || closed)return error();
   const declaration=declarations.find(row=>row.name===request.params?.name),args=structuredClone(request.params?.arguments||{});
   if(!declaration || !args || typeof args!=="object" || Array.isArray(args) || pending.size>=16)return error();
   if(!Object.hasOwn(declaration.inputSchema.properties||{},"toolSummary"))delete args.toolSummary;
   const id="call_acp_"+crypto.randomBytes(24).toString("hex"),call={id,type:"function",function:{name:declaration.originalName,arguments:JSON.stringify(args)}};
   const expires=setTimeout(()=>{pending.delete(id);error();onCall({expired:true,id});},waitMs);
   pending.set(id,{result,error,timer:expires});
   try{onCall({call});}catch{clearTimeout(expires);pending.delete(id);error();}
  });
 });
 await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
 const config={name:"api_client",command:process.execPath,args:[path.join(__dirname,"tool-helper.cjs")],env:[{name:"AITOOL_ACP_TOOL_PORT",value:String(server.address().port)},{name:"AITOOL_ACP_TOOL_KEY",value:key}],_meta:{antigravity:{forceAllToolsEager:true}}};
 const close=async()=>{closed=true;for(const row of pending.values()){clearTimeout(row.timer);row.error();}pending.clear();for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));};
 return {config,pending,nativeNames:declarations.map(row=>row.name),reply:(id,text)=>{const row=pending.get(id);if(!row)throw fail("ACP_TOOL_RESULT_INVALID",409);clearTimeout(row.timer);pending.delete(id);row.result({content:[{type:"text",text}]});},close};
}
module.exports={createTransport};
