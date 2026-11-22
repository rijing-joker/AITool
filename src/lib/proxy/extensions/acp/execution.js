"use strict";
const { EventEmitter }=require("node:events");
const {randomUUID}=require("node:crypto");
const { createTransport }=require("./tools"),rpc=require("./rpc"),protocol=require("./protocol"),{fail}=require("./state");
class Execution extends EventEmitter {
  constructor({request,binary,profile,clientFactory=rpc.createClient,clientOptions={},onPending,onWaiting,onFinished,onSession,waitMs=600000}) {
    super();Object.assign(this,{request,binary,profile,clientFactory,clientOptions,onPending,onWaiting,onFinished,onSession,waitMs});this.id=randomUUID();
    this.text="";this.offset=0;this.calls=[];this.exposed=[];this.expected=request.messages;this.identity=protocol.digest({model:request.model,tools:protocol.toolsDigest(request.tools)});this.controller=new AbortController();
    this.running=this.start();this.running.catch(()=>{});
  }
  async start() {
    try {
      this.transport=await createTransport({tools:this.request.tools,waitMs:this.waitMs,onCall:event=>{
        if(event.expired){void this.cancel(fail("ACP_TOOL_EXPIRED",409));return;}
        if(this.controller.signal.aborted)throw fail("ACP_CANCELED",499);
        this.onPending?.(event.call,this);
        this.calls.push(event.call);this.client.pausePrompt();this.onWaiting?.(this);this.emit("change");
      }});
      this.controller.signal.throwIfAborted();
      this.client=this.clientFactory({binary:this.binary,profile:this.profile,...this.clientOptions});this.client.tools=this.transport.nativeNames;
      const signal=this.controller.signal;await this.client.initialize(signal);
      const system=[this.request.system,"The API client provides tools through api_client. Use only these declared tools when needed. Do not use native built-in tools. Wait for the API client's tool results before continuing."].filter(Boolean).join("\n\n");
      const session=await this.client.session(system,[this.transport.config],signal);await this.client.setModel(session,this.request.model,signal);
      await this.onSession?.(session.sessionId,this);
      this.client.on("update",update=>{
        if(update?.sessionUpdate!=="agent_message_chunk" || update.content?.type!=="text" || typeof update.content.text!=="string")return;
        this.text+=update.content.text;if(Buffer.byteLength(this.text)>rpc.LIMIT){void this.cancel(fail("ACP_RESPONSE_LIMIT",502));return;}this.emit("change");
      });
      const result=await this.client.call("session/prompt",{sessionId:session.sessionId,prompt:[{type:"text",text:this.request.prompt}]},{signal});
      if(result?.stopReason!=="end_turn")throw fail("ACP_NATIVE_STOPPED",502);
      this.nativeUsage=result.usage;this.sessionId=session.sessionId;
    } catch(error){this.error=this.cancelError||error;}
    finally {
      await this.client?.close();await this.transport?.close();try{await this.onFinished?.(this);}catch(error){this.error=error;}this.done=true;this.emit("change");
    }
  }
  async cancel(error=fail("ACP_CANCELED",499)) {
    this.cancelError=error;this.controller.abort();await this.client?.cancel();await this.running;
  }
  validateResume(request) {
    if(this.done || !this.exposed.length || this.identity!==protocol.digest({model:request.model,tools:protocol.toolsDigest(request.tools)}) || protocol.historyDigest(request.messages.slice(0,-request.results.length))!==protocol.historyDigest(this.expected) || request.results.length!==this.exposed.length)throw fail("ACP_CONTINUATION_CHANGED",409);
    const ids=new Set();for(const row of request.results){if(ids.has(row.tool_call_id)||!this.exposed.includes(row.tool_call_id))throw fail("ACP_TOOL_RESULT_INVALID",409);ids.add(row.tool_call_id);}
  }
  resume(request) {
    this.validateResume(request);
    for(const row of request.results)this.transport.reply(row.tool_call_id,protocol.text(row));
    this.exposed=[];this.expected=request.messages;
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
      return {message,finish:calls.length?"tool_calls":"stop",usage:calls.length?null:protocol.usage(this.nativeUsage),sessionId:this.client?.sessionId,nativeUsage:calls.length?null:this.nativeUsage};
    }finally{clearTimeout(timer);signal?.removeEventListener("abort",aborted);}
  }
}
module.exports={Execution};
