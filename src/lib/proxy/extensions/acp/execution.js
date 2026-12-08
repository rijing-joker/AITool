"use strict";
const { EventEmitter }=require("node:events");
const {randomUUID}=require("node:crypto");
const { createTransport }=require("./tools"),rpc=require("./rpc"),protocol=require("./protocol"),{fail}=require("./state");
class Execution extends EventEmitter {
  constructor({request,binary,profile,clientFactory=rpc.createClient,clientOptions={},onPending,onWaiting,onFinished,onSession,onClosed,retain=false,waitMs=600000}) {
    super();Object.assign(this,{binary,profile,clientFactory,clientOptions,onPending,onWaiting,onFinished,onSession,onClosed,retain,waitMs});
    this.identity=protocol.requestIdentity(request);
    this.begin(request);
  }
  begin(request) {
    this.request=request;this.id=randomUUID();this.done=false;this.error=null;this.cancelError=null;this.nativeUsage=null;
    this.text="";this.offset=0;this.replyStart=0;this.calls=[];this.exposed=[];this.expected=request.messages;this.deliveredToolResults=false;
    this.controller=new AbortController();
    this.running=this.start();this.running.catch(()=>{});
  }
  continue(request, notify) {
    if (!this.retain || this.disposed || !this.done || this.error || this.identity !== protocol.requestIdentity(request)) {
      throw fail("ACP_CONTINUATION_CHANGED",409);
    }
    this.notify = notify;
    this.begin(request);
  }
  async start() {
    try {
      const signal=this.controller.signal;
      if(!this.sessionId) {
        this.transport=await createTransport({tools:this.request.tools,waitMs:this.waitMs,onCall:event=>{
          if(event.expired){void this.cancel(fail("ACP_TOOL_EXPIRED",409));return;}
          if(this.controller.signal.aborted || this.done)throw fail("ACP_CANCELED",499);
          this.onPending?.(event.call,this);
          this.calls.push(event.call);this.client.pausePrompt();this.onWaiting?.(this);this.emit("change");
        }});
        signal.throwIfAborted();
        this.client=this.clientFactory({binary:this.binary,profile:this.profile,...this.clientOptions});this.client.tools=this.transport.nativeNames;
        await this.client.initialize(signal);
        const system=[this.request.system,"The API client provides tools through api_client. Use only these declared tools when needed. Do not use native built-in tools. Wait for the API client's tool results before continuing."].filter(Boolean).join("\n\n");
        const session=await this.client.session(system,[this.transport.config],signal);await this.client.setModel(session,this.request.model,signal);
        this.sessionId=session.sessionId;
        this.client.on("update",update=>{
          if(this.done || update?.sessionUpdate!=="agent_message_chunk" || update.content?.type!=="text" || typeof update.content.text!=="string")return;
          this.text+=update.content.text;if(Buffer.byteLength(this.text)>rpc.LIMIT){void this.cancel(fail("ACP_RESPONSE_LIMIT",502));return;}this.emit("change");
        });
      }
      await this.onSession?.(this.sessionId,this);
      this.notify?.(this.sessionId,this.id);
      const prompt=text=>this.client.call("session/prompt",{sessionId:this.sessionId,prompt:[{type:"text",text}]},{signal});
      const result=await prompt(this.request.prompt);
      requireEndTurn(result);
      this.nativeUsage=result.usage;
      if(this.deliveredToolResults && !this.text.slice(this.replyStart).trim()) {
        const continued=await prompt("Continue the answer using the client tool results already received.");
        requireEndTurn(continued);
        this.nativeUsage=protocol.combineUsage(result.usage,continued.usage);
      }
      if(!this.text.slice(this.replyStart).trim() && !this.calls.length)throw fail("ACP_EMPTY_REPLY",502);
    } catch(error){this.error=this.cancelError||error;}
    finally {
      this.notify=null;
      if(!this.retain || this.error)await this.dispose();
      try{await this.onFinished?.(this);}catch(error){this.error=error;await this.dispose();}
      this.done=true;this.emit("change");
    }
  }
  async dispose() {
    if(this.disposal)return this.disposal;
    this.disposed=true;
    this.disposal=Promise.allSettled([this.client?.close(),this.transport?.close()]).then(()=>this.onClosed?.(this));
    return this.disposal;
  }
  async cancel(error=fail("ACP_CANCELED",499)) {
    this.cancelError=error;this.controller.abort();await this.client?.cancel();await this.running;await this.dispose();
  }
  validateResume(request) {
    if(this.done || !this.exposed.length || this.identity!==protocol.requestIdentity(request) || protocol.historyDigest(request.messages.slice(0,-request.results.length))!==protocol.historyDigest(this.expected) || request.results.length!==this.exposed.length)throw fail("ACP_CONTINUATION_CHANGED",409);
    const ids=new Set();for(const row of request.results){if(ids.has(row.tool_call_id)||!this.exposed.includes(row.tool_call_id))throw fail("ACP_TOOL_RESULT_INVALID",409);ids.add(row.tool_call_id);}
  }
  resume(request) {
    this.validateResume(request);
    for(const row of request.results)this.transport.reply(row.tool_call_id,protocol.text(row));
    this.exposed=[];this.expected=request.messages;
    this.replyStart=this.text.length;
    this.deliveredToolResults=true;
    if(!this.transport.pending.size)this.client.resumePrompt();
  }
  async collect(request,{signal,onText=()=>{}}={}) {
    let content="",calls=[],timer;
    const consume=()=>{const part=this.text.slice(this.offset);this.offset=this.text.length;content+=part;if(part)onText(part);};
    const aborted=()=>{void this.cancel(fail("ACP_CANCELED",499));};signal?.addEventListener("abort",aborted,{once:true});
    try {
      if(signal?.aborted)await this.cancel(fail("ACP_CANCELED",499));
      for(;;){
        consume();if(this.error)throw this.error;
        if(this.calls.length){
          // Collect nearby parallel MCP calls without finishing the native turn.
          await new Promise(resolve=>{timer=setTimeout(resolve,100);});consume();calls=this.calls.splice(0);break;
        }
        if(this.done)break;
        await new Promise(resolve=>this.once("change",resolve));
      }
      const message={role:"assistant",content:content||(!calls.length?"":null),...(calls.length?{tool_calls:calls}:{})};
      if(Buffer.byteLength(JSON.stringify(message))>rpc.LIMIT)throw fail("ACP_RESPONSE_LIMIT",502);
      if(!calls.length&&!content.trim())throw fail("ACP_EMPTY_REPLY",502);
      if(calls.length){this.exposed=calls.map(call=>call.id);this.expected=[...request.messages,message];}
      else if(this.retain)this.expected=[...request.messages,message];
      return {message,finish:calls.length?"tool_calls":"stop",usage:calls.length?null:protocol.usage(this.nativeUsage),sessionId:this.client?.sessionId,nativeUsage:calls.length?null:this.nativeUsage};
    }finally{clearTimeout(timer);signal?.removeEventListener("abort",aborted);}
  }
}
function requireEndTurn(result) {
  if(result?.stopReason==="end_turn")return;
  if(result?.stopReason==="refusal")throw fail("ACP_NATIVE_PERMISSION",403);
  if(result?.stopReason==="cancelled")throw fail("ACP_CANCELED",499);
  if(result?.stopReason==="max_tokens")throw fail("ACP_GENERATION_BUDGET",422);
  throw fail("ACP_NATIVE_STOPPED",502);
}
module.exports={Execution};
