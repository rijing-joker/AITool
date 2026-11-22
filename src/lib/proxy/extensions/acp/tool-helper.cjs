"use strict";
// Stdio MCP helper. The secret comes from the native MCP env declaration;
// neither credentials nor client tool bodies are passed in argv or logs.
const net=require("node:net");
const LIMIT=1024*1024,port=Number(process.env.AITOOL_ACP_TOOL_PORT),key=process.env.AITOOL_ACP_TOOL_KEY;
if(!Number.isInteger(port)||port<1||port>65535||!key)process.exit(1);
const sockets=new Set();
function handle(line) {
 let request;try{request=JSON.parse(line);}catch{return;}
 if(request.id===undefined)return;
 if(sockets.size>=32){process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:request.id,error:{code:-32000,message:"Tool bridge busy"}})+"\n");return;}
 const socket=net.connect({host:"127.0.0.1",port});sockets.add(socket);let response=Buffer.alloc(0);
 socket.setTimeout(605000,()=>socket.destroy());socket.on("connect",()=>socket.end(JSON.stringify({key,request})+"\n"));
 socket.on("data",chunk=>{if(response.length+chunk.length>LIMIT){socket.destroy();return;}response=Buffer.concat([response,chunk]);});
 socket.on("error",()=>{});socket.on("close",()=>{sockets.delete(socket);if(response.length)process.stdout.write(response);});
}
let input=Buffer.alloc(0);
process.stdin.on("data",chunk=>{
 if(input.length+chunk.length>LIMIT){for(const socket of sockets)socket.destroy();process.stdin.destroy();process.exitCode=1;return;}
 input=Buffer.concat([input,chunk]);let newline;
 while((newline=input.indexOf(10))>=0){const line=input.subarray(0,newline).toString("utf8");input=input.subarray(newline+1);handle(line);}
});
process.stdin.on("end",()=>{for(const socket of sockets)socket.destroy();});
