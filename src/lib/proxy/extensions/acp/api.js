"use strict";
const {service}=require("./index"),{LIMIT}=require("./rpc");
async function handle(req,res,url,ctx,{manager=service()}={}){
 const json=(body,status=200)=>{res.writeHead(status,{"content-type":"application/json","cache-control":"no-store"});res.end(JSON.stringify(body));};
 if(!ctx?.isAuthorizedLocalMutation?.(req)){req.resume();json({ok:false,error:"Unauthorized"},403);return true;}
 try{
  if(req.method==="GET"&&url.pathname==="/api/proxy/antigravity-acp"){json({ok:true,...await manager.status()});return true;}
  if(req.method!=="POST"||url.pathname!=="/api/proxy/antigravity-acp"){req.resume();json({ok:false,error:"Not Found"},404);return true;}
  const raw=await require("../../opencode-free/protocol").readRequestBody(req,LIMIT);let body;try{body=JSON.parse(raw);}catch{json({ok:false,error:"ACP_JSON_INVALID"},400);return true;}
  if(!body||typeof body!=="object"||Array.isArray(body)){json({ok:false,error:"ACP_JSON_INVALID"},400);return true;}
  let result;
  if(body.action==="enable")result=await manager.enable(body.revision);
  else if(body.action==="disable")result=await manager.disable();
  else if(["configure","add-account","select-account"].includes(body.action))result=await manager.configure(body);
  else if(["login","refresh","logout"].includes(body.action))result=await manager.connect(body.action,body);
  else if(body.action==="cancel")result=await manager.cancel(body.id);
  else if(body.action==="test")result=await manager.test(body);
  else {json({ok:false,error:"ACP_ACTION_INVALID"},400);return true;}
  json({ok:true,...result});
 }catch(error){const status=error.status||error.statusCode;json({ok:false,error:error.code==="payload_too_large"?"ACP_REQUEST_LIMIT":typeof error.code==="string"?error.code:"ACP_FAILED"},status>=400&&status<600?status:502);}
 return true;
}
module.exports={handle};
