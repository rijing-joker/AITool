"use strict";
const { fail, hash } = require("./state"), { LIMIT } = require("./rpc");
const object = value => value && typeof value === "object" && !Array.isArray(value);
const canonical = value => Array.isArray(value) ? value.map(canonical) : object(value) ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])) : value;
const digest = value => hash(JSON.stringify(canonical(value)));
const historyDigest = messages => digest(messages.map(message=>({role:message.role,text:text(message),...(message.role==="tool"?{tool_call_id:message.tool_call_id}:{}),...(message.tool_calls?{tool_calls:message.tool_calls.map(call=>({id:call.id,name:call.function.name,arguments:JSON.parse(call.function.arguments)})).sort((a,b)=>a.id.localeCompare(b.id))}:{})})));
const toolsDigest = tools => digest(tools.map(({function:f})=>({name:f.name,description:f.description||"",parameters:f.parameters||{type:"object",properties:{}}})).sort((a,b)=>a.name.localeCompare(b.name)));
const requestIdentity = request => digest({model:request.model,tools:toolsDigest(request.tools),system:request.system});
function text(message) {
  const content = message.content;
  if (typeof content === "string") return content;
  if (content == null && message.role === "assistant" && message.tool_calls?.length) return "";
  if (!Array.isArray(content) || content.some(part=>part?.type!=="text" || typeof part.text!=="string")) throw fail("ACP_TEXT_ONLY",400);
  return content.map(part=>part.text).join("");
}
function parse(body, models) {
  if (!object(body)) throw fail("ACP_JSON_INVALID",400);
  if (Buffer.byteLength(JSON.stringify(body)) > LIMIT) throw fail("ACP_REQUEST_LIMIT",413);
  const allowed = ["model","messages","stream","stream_options","tools","tool_choice","temperature","top_p","max_tokens","max_completion_tokens","response_format","store","metadata","user","prompt_cache_key","safety_identifier","parallel_tool_calls"];
  if (Object.keys(body).some(key=>!allowed.includes(key)) || body.store === true || body.parallel_tool_calls === false || body.response_format != null && JSON.stringify(body.response_format)!==JSON.stringify({type:"text"}) || ![undefined,"auto","none"].includes(body.tool_choice)) throw fail("ACP_UNSUPPORTED_PARAMETER",400);
  if (body.stream !== undefined && typeof body.stream !== "boolean" || body.store != null && typeof body.store !== "boolean" || body.parallel_tool_calls != null && typeof body.parallel_tool_calls !== "boolean" || body.metadata != null && !object(body.metadata) || ["user","prompt_cache_key","safety_identifier"].some(key=>body[key]!=null && typeof body[key]!=="string")) throw fail("ACP_PARAMETER_INVALID",400);
  if (body.stream_options != null && (!object(body.stream_options) || Object.keys(body.stream_options).some(key=>key!=="include_usage") || body.stream_options.include_usage != null && typeof body.stream_options.include_usage!=="boolean")) throw fail("ACP_PARAMETER_INVALID",400);
  const ignored=[];
  for(const key of ["max_tokens","max_completion_tokens"]) if(body[key]!=null) { if(!Number.isSafeInteger(body[key]) || body[key]<=0) throw fail("ACP_PARAMETER_INVALID",400); ignored.push(key); }
  for(const [key,max] of [["temperature",2],["top_p",1]]) if(body[key]!=null) { if(typeof body[key]!=="number" || !Number.isFinite(body[key]) || body[key]<0 || body[key]>max) throw fail("ACP_PARAMETER_INVALID",400);ignored.push(key); }
  if(typeof body.model!=="string") throw fail("ACP_MODEL_REQUIRED",400);
  const model=body.model.replace(/^acp\//,"");if(!models.some(row=>row.id===model))throw fail("ACP_MODEL_CHANGED",409);
  const declarations=body.tools || [];
  if(!Array.isArray(declarations) || declarations.length>64)throw fail("ACP_TOOLS_INVALID",400);
  const names=new Set();
  for(const tool of declarations) {
    const f=tool?.function;
    if(tool?.type!=="function" || !object(f) || !/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(f.name||"") || names.has(f.name) || f.strict===true || f.description!=null && typeof f.description!=="string" || f.parameters!=null && !object(f.parameters) || Object.keys(f).some(key=>!["name","description","parameters","strict"].includes(key)))throw fail("ACP_TOOLS_INVALID",400);
    names.add(f.name);
  }
  const tools=body.tool_choice==="none"?[]:declarations;
  if(!Array.isArray(body.messages) || !body.messages.length || body.messages.length>4096)throw fail("ACP_MESSAGES_INVALID",400);
  const messages=body.messages, pending=new Set(), turns=[], systems=[];
  for(const message of messages) {
    if(!object(message) || !["system","developer","user","assistant","tool"].includes(message.role) || Object.keys(message).some(key=>!["role","content","name","tool_calls","tool_call_id","reasoning_content"].includes(key)))throw fail("ACP_MESSAGES_INVALID",400);
    let value=text(message);
    if(!value.trim() && message.role!=="tool" && !(message.role==="assistant" && message.tool_calls?.length))throw fail("ACP_MESSAGES_INVALID",400);
    if(message.role==="tool") { if(typeof message.tool_call_id!=="string" || !pending.delete(message.tool_call_id))throw fail("ACP_TOOL_RESULT_INVALID",400);value=JSON.stringify({tool_call_id:message.tool_call_id,output:value}); }
    else if(pending.size)throw fail("ACP_TOOL_RESULTS_REQUIRED",400);
    if(message.tool_calls!==undefined) {
      if(message.role!=="assistant" || !Array.isArray(message.tool_calls) || !message.tool_calls.length || message.tool_calls.length>16)throw fail("ACP_TOOLS_INVALID",400);
      for(const call of message.tool_calls) {
        let args;try{args=JSON.parse(call.function?.arguments);}catch{}
        if(call.type!=="function" || typeof call.id!=="string" || !call.id || call.id.length>256 || pending.has(call.id) || typeof call.function?.name!=="string" || !object(args))throw fail("ACP_TOOLS_INVALID",400);
        pending.add(call.id);
      }
      value+="\nTool calls: "+JSON.stringify(message.tool_calls);
    }
    if(message.role==="system" || message.role==="developer")systems.push(value);
    else turns.push({label:message.role==="user"?"User":message.role==="tool"?"Tool result":"Assistant",text:value});
  }
  if(pending.size || !["user","tool"].includes(messages.at(-1).role))throw fail("ACP_TOOL_RESULTS_REQUIRED",400);
  const prompt=turns.length===1?turns[0].text:turns.map(row=>`${row.label}: ${row.text}`).join("\n\n"),system=systems.join("\n\n");
  if(Buffer.byteLength(prompt)+Buffer.byteLength(system)>LIMIT)throw fail("ACP_REQUEST_LIMIT",413);
  const results=[];for(let i=messages.length-1;i>=0 && messages[i].role==="tool";i--)results.unshift(messages[i]);
  return {model,alias:`acp/${model}`,messages,results,tools,system,prompt,stream:body.stream===true,ignored};
}
function usage(native) {
  const keys=["inputTokens","outputTokens","cachedReadTokens","cachedWriteTokens","thoughtTokens","totalTokens"];
  if(!object(native) || !keys.every(key=>Number.isSafeInteger(native[key]) && native[key]>=0) || native.inputTokens+native.cachedReadTokens+native.cachedWriteTokens+native.outputTokens!==native.totalTokens || native.thoughtTokens>native.outputTokens)return null;
  // Official Linux 1.5.14 reports uncached input, separate cache reads/writes,
  // and output that already includes thoughtTokens. Do not add reasoning twice.
  return {prompt_tokens:native.inputTokens+native.cachedReadTokens+native.cachedWriteTokens,completion_tokens:native.outputTokens,total_tokens:native.totalTokens,prompt_tokens_details:{cached_tokens:native.cachedReadTokens,cache_creation_tokens:native.cachedWriteTokens},completion_tokens_details:{reasoning_tokens:native.thoughtTokens}};
}
function combineUsage(a,b) {
  if(!usage(a)||!usage(b))return null;
  const combined=Object.fromEntries(Object.keys(a).filter(key=>Object.hasOwn(b,key)).map(key=>[key,a[key]+b[key]]));
  return usage(combined)?combined:null;
}
module.exports={parse,text,canonical,digest,historyDigest,toolsDigest,requestIdentity,usage,combineUsage};
