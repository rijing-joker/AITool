"use strict";
const path=require("node:path"),crypto=require("node:crypto"),http=require("node:http");
const {createStore,fail}=require("./state"),rpc=require("./rpc"),protocol=require("./protocol"),{Execution}=require("./execution");
const nativeResponses=require("./responses");
const { acquire } = require("../../../native-advisory-lock");
const GROUP="aitool-antigravity-acp";
function createService(options={}) {
 const store=createStore(options),turns=new Set(),pending=new Map(),testRequests=new Set();let slot,server,armed=false,phase="off",lastError=null,lastInference=null,lastTest=null,testOperation,groupQueue=Promise.resolve(),closed=false,optedOut=false,intentEpoch=0;
 const responses=nativeResponses.createRegistry({waitMs:options.waitMs});
 const relayFile=path.join(store.root,"responses-relay.json");
 let relayKey;
 const offFile=path.join(store.root,"disabled.json"),intentLock=path.join(store.root,"intent"),durable=require("../../../native-recovery-file");
 const runtimeLock = path.join(store.root, "runtime.lock");
 let runtimeLease, runtimeUsers = 0, releasingRuntime = Promise.resolve();
 async function acquireRuntime() {
  await releasingRuntime.catch(() => {});
  await store.prepare(store.root);
  try { return await acquire(runtimeLock); }
  catch (error) {
   if (error.code === "NATIVE_LOCK_BUSY") return null;
   throw error;
  }
 }
 // Keep ownership through native operations and while this listener serves the
 // shared core. A second process cannot refresh or remove the live group.
 async function withRuntime(action, { skipIfBusy = false } = {}) {
  runtimeUsers++;
  const current = runtimeLease ||= acquireRuntime();
  try {
   if (await current) return await action();
   if (!skipIfBusy) throw fail("ACP_BUSY", 429);
  } finally {
   if (--runtimeUsers === 0 && !armed) {
    runtimeLease = null;
    releasingRuntime = current.then(lease => lease?.release(), () => {});
    await releasingRuntime;
   }
  }
 }
 const hasOff=async()=>Boolean(await require("node:fs/promises").lstat(offFile).catch(error=>{if(error.code==="ENOENT")return null;throw error;}));
 const withIntent=async action=>{await store.prepare(store.root);return require("../../../fs").withFileLock(intentLock,action);};
 const groupOptions={root:path.join(store.root,"managed"),...(options.request?{request:options.request}:{})};
 const ownsGroup=async()=>Boolean(await require("node:fs/promises").stat(path.join(groupOptions.root,GROUP+".json")).catch(()=>null));
 async function status(){let snapshot,invalid=false;try{snapshot=await store.load();}catch{invalid=true;snapshot={state:{enabled:armed,executable:"",active:null,accounts:[]},revision:null};}const off=optedOut||await hasOff();return {...store.publicState(snapshot),enabled:off?false:snapshot.state.enabled,available:!invalid&&(process.platform==="linux"||Boolean(options.clientOptions?.testCommand)),reason:invalid?"ACP_STATE_INVALID":process.platform!=="linux"&&!options.clientOptions?.testCommand?"ACP_PLATFORM_UNVERIFIED":null,phase:invalid&&armed?"recovery-required":phase,operation:slot?.operation||testOperation?.operation||null,busy:Boolean(slot||testOperation),running:armed,port:server?.listening?server.address().port:null,pendingCalls:pending.size,lastError:invalid?"ACP_STATE_INVALID":lastError,lastInference,lastTest};}
 function reserve(owner){if(closed)throw fail("ACP_CLOSED",503);if(slot)throw fail("ACP_BUSY",429);slot=owner;}
 const release=owner=>{if(slot===owner)slot=null;};
 async function assertIntent(generation){const {state}=await store.load();if(closed||optedOut||await hasOff()||!state.enabled||state.generation!==generation)throw fail("ACP_INTENT_CHANGED");return state;}
 function syncGroup(group, generation) {
  const next = groupQueue.catch(() => {}).then(async () => {
   const lease = await runtimeLease;
   await lease.assertHeld();
   if (group) await assertIntent(generation);
   await store.prepare(groupOptions.root);
   let result;
   try { result = await require("../../managed-upstream").configure(GROUP, group, groupOptions); }
   catch (error) {
    error.code ||= /changed outside/.test(error.message) ? "ACP_GROUP_CONFLICT" : /^PROXY_CONFIG_/.test(error.message) ? error.message : "ACP_GROUP_FAILED";
    throw error;
   }
   if (group) await assertIntent(generation);
   return result;
  });
  groupQueue = next;
  return next;
 }
 async function stopWork(){
  for(const controller of testRequests)controller.abort();
  const owner=slot;owner?.controller?.abort();const tasks=[...turns].map(turn=>turn.cancel());if(owner?.client)tasks.push(owner.client.cancel());await Promise.allSettled(tasks);if(owner?.client&&owner.done)await owner.done.catch(()=>{});
 }
 async function stopListener(){
  armed=false;relayKey=null;const current=server;server=null;
  if(current){
   current.closeAllConnections();await new Promise(resolve=>current.close(resolve));
   await require("node:fs/promises").rm(relayFile,{force:true});
  }
 }
 async function control(action,input={}) {
  let snapshot=await store.load();if(input.revision!==snapshot.revision)throw fail("ACP_STATE_CHANGED");
  const owner={operation:{id:crypto.randomUUID(),kind:action},controller:new AbortController()};reserve(owner);
  lastError=null;if(action!=="refresh")lastTest=null;
  let finish;owner.done=new Promise(resolve=>{finish=resolve;});
  try{
   await Promise.allSettled([...turns].map(turn=>turn.cancel()));
   if(action==="login"||action==="refresh"){
    armed=false;await stopListener();await syncGroup(null);
    if(action==="login")snapshot=await store.update(snapshot.revision,next=>{const account=next.accounts.find(row=>row.id===next.active);if(!account)throw fail("ACP_ACCOUNT_REQUIRED",400);account.authenticated=false;account.email=null;account.models=[];next.generation++;return next;});
   }
   const state=snapshot.state,row=state.accounts.find(row=>row.id===state.active);if(!row)throw fail("ACP_ACCOUNT_REQUIRED",400);
   phase=state.enabled?"starting":"off";
   owner.controller.signal.throwIfAborted();
   if(process.platform!=="linux"&&!options.clientOptions?.testCommand)throw fail("ACP_PLATFORM_UNVERIFIED",501);
   const binary=await (options.resolve||rpc.executable)(state.executable),profile=await store.profile(row.id);
   owner.controller.signal.throwIfAborted();if(closed)throw fail("ACP_CLOSED",503);
   owner.client=(options.clientFactory||rpc.createClient)({binary,profile,...options.clientOptions});
   const timer=setTimeout(()=>owner.controller.abort(),300000);
   try{
    await owner.client.initialize(owner.controller.signal);
    if(state.enabled&&!owner.client.capabilities?.sessionCapabilities?.systemPrompt&&owner.client.capabilities?._meta?.antigravity?.systemPrompt?.append!==true)throw fail("ACP_UPDATE_REQUIRED",503);
    if(action==="login"){
      if(!owner.client.authMethods.some(method=>method.id==="oauth-personal"))throw fail("ACP_UPDATE_REQUIRED",503);
      await owner.client.call("authenticate",{methodId:"oauth-personal"},{signal:owner.controller.signal,budget:300000});
    }
    if(action==="logout")await owner.client.logout(owner.controller.signal);
    const session=action==="logout"?null:await owner.client.session("",[],owner.controller.signal);
    const models=session?.models?.availableModels?.map(model=>({id:model.modelId,name:model.name||model.modelId}))||[];
    if(action!=="logout"&&!models.length)throw fail("ACP_MODELS_UNAVAILABLE",503);
    await owner.client.close();owner.controller.signal.throwIfAborted();
    const current=await store.load();if(current.state.generation!==state.generation||current.state.active!==state.active)throw fail("ACP_INTENT_CHANGED");
    await store.update(current.revision,next=>{const account=next.accounts.find(account=>account.id===row.id);account.models=models;account.authenticated=action!=="logout";account.nativeVersion=owner.client.version;return next;});
    lastError=null;return status();
   }finally{clearTimeout(timer);}
  }catch(error){if(owner.controller.signal.aborted)error=fail("ACP_CANCELED",499);lastError=error.code||"ACP_NATIVE_FAILED";if((await store.load()).state.enabled)phase="recovery-required";throw error;}
  finally{await owner.client?.close();release(owner);finish();}
 }
 async function listener(generation){
  const state=await assertIntent(generation);
  const row=state.accounts.find(row=>row.id===state.active);if(!row?.authenticated||!row.models.length)throw fail("ACP_ACCOUNT_REQUIRED",503);
  const current = server || http.createServer((req, res) => handleInference(req, res).catch(error => {
   if (res.destroyed || res.writableEnded) return;
   const code = error.code === "payload_too_large" ? "ACP_REQUEST_LIMIT" : /^ACP_[A-Z0-9_]+$/.test(error.code || "") ? error.code : "ACP_FAILED";
   const status = error.status || error.statusCode || 502;
   lastError=code;
   if(res.headersSent){
    res.end(`event: error\ndata: ${JSON.stringify({type:"error",code,message:code,status,error:{code,message:code}})}\n\n`);
    return;
   }
   sendJson(res, { error: { code, message: code } }, status);
  }));
  try {
   if (!server) {
    current.requestTimeout = 120000;
    server = current;
    await new Promise((resolve, reject) => { current.once("error", reject); current.listen(0, "127.0.0.1", resolve); });
   }
   await syncGroup({"base-url":`http://127.0.0.1:${current.address().port}/v1`,keys:[{"api-key":state.token,"proxy-url":"direct"}],models:row.models.map(model=>({name:model.id,alias:`acp/${model.id}`}))},generation);
   await assertIntent(generation);
   if (server !== current) throw fail("ACP_INTENT_CHANGED");
   if(!relayKey){
    const key=crypto.randomBytes(32).toString("hex");
    await withIntent(async()=>{
     await assertIntent(generation);
     if(server!==current)throw fail("ACP_INTENT_CHANGED");
     await durable.write(relayFile,JSON.stringify({version:1,port:current.address().port,key})+"\n");
     if(server!==current){
      await require("node:fs/promises").rm(relayFile,{force:true});
      throw fail("ACP_INTENT_CHANGED");
     }
     relayKey=key;
    });
   }
   armed=true;phase="running";lastError=null;return status();
  } catch (error) {
   if (server === current) await stopListener();
   throw error;
  }
 }
 async function enable(revision){
  if(slot)throw fail("ACP_BUSY",429);
  const epoch=++intentEpoch;
  const changed=await withIntent(async()=>{if(epoch!==intentEpoch)throw fail("ACP_INTENT_CHANGED");const result=await store.update(revision,state=>{state.enabled=true;state.generation++;return state;});if(epoch!==intentEpoch)throw fail("ACP_INTENT_CHANGED");await require("node:fs/promises").rm(offFile,{force:true});await durable.syncDirectory(store.root);optedOut=false;return result;});const generation=changed.state.generation;phase="starting";armed=false;
  try{await control("refresh",{revision:changed.revision});return await listener(generation);}
  catch(error){if((await store.load()).state.generation===generation){phase="recovery-required";lastError=error.code||"ACP_START_FAILED";await stopListener();}throw error;}
 }
 async function disable(){
  ++intentEpoch;optedOut=true;
  try{await withIntent(async()=>{await require("../../../provider-switch/agy-account-store").boundary(offFile);await durable.write(offFile,JSON.stringify({version:1,disabled:true,id:crypto.randomUUID()})+"\n");for(let i=0;i<3;i++){let snapshot;try{snapshot=await store.load();}catch(error){if(error.code==="ACP_STATE_INVALID"){lastError=error.code;return;}throw error;}try{await store.update(snapshot.revision,state=>{state.enabled=false;state.generation++;return state;});return;}catch(error){if(error.code!=="ACP_STATE_CHANGED")throw error;}}throw fail("ACP_STATE_CHANGED");});}catch(error){armed=false;await stopWork();await stopListener();phase="recovery-required";throw error;}
  optedOut=false; // The durable flag now carries the intent across owners.
  phase="stopping";armed=false;await stopWork();await stopListener();
  try{await syncGroup(null);phase="off";lastError=null;}catch(error){phase="recovery-required";lastError=error.code||"ACP_GROUP_RECOVERY_REQUIRED";throw error;}return status();
 }
 async function configure(input){
  if(slot)throw fail("ACP_BUSY",429);
  const changed=await store.update(input.revision,async state=>{
   if(input.action==="configure"){if(typeof input.executable!=="string"||input.executable.length>4096||input.executable&&!path.isAbsolute(input.executable))throw fail("ACP_CLI_PATH_INVALID",400);state.executable=input.executable;}
   else if(input.action==="add-account"){if(state.accounts.length>=32)throw fail("ACP_ACCOUNT_LIMIT",400);if(typeof input.label!=="string"||!input.label.trim()||input.label.length>80||/[\x00-\x1f\x7f]/.test(input.label))throw fail("ACP_ACCOUNT_LABEL_INVALID",400);const id=crypto.randomBytes(16).toString("hex");await store.profile(id);state.accounts.push({id,label:input.label,email:null,models:[],authenticated:false});state.active=id;}
   else if(input.action==="select-account"){if(!state.accounts.some(row=>row.id===input.id))throw fail("ACP_ACCOUNT_NOT_FOUND",400);state.active=input.id;}
   else throw fail("ACP_ACTION_INVALID",400);
   state.generation++;return state;
  });
  lastTest=null;
  armed=false;await stopWork();await stopListener();await syncGroup(null);
  if(changed.state.enabled&&!optedOut&&!await hasOff()){phase="starting";try{await control("refresh",{revision:changed.revision});return await listener(changed.state.generation);}catch(error){phase="recovery-required";lastError=error.code||"ACP_START_FAILED";throw error;}}
  phase="off";return status();
 }
 async function connect(action,input){
  if(action==="logout"){const before=await store.load();if(before.revision!==input.revision)throw fail("ACP_STATE_CHANGED");await disable();const after=await store.load();if(after.state.active!==before.state.active)throw fail("ACP_STATE_CHANGED");input={...input,revision:after.revision};}
  const result=await control(action,input),snapshot=await store.load();
  if(snapshot.state.enabled&&!optedOut&&!await hasOff()){try{return await listener(snapshot.state.generation);}catch(error){armed=false;await stopListener();phase="recovery-required";lastError=error.code||"ACP_GROUP_FAILED";throw error;}}return result;
 }
 async function cancel(id){if(testOperation?.operation.id===id){testOperation.controller.abort();return status();}if(slot?.operation?.id!==id)throw fail("ACP_OPERATION_CHANGED");slot.controller.abort();await slot.client?.cancel();return status();}
 async function test(input){
  const snapshot=await store.load();if(input.revision!==snapshot.revision)throw fail("ACP_STATE_CHANGED");if(!armed||!snapshot.state.enabled)throw fail("ACP_OFF",503);if(testOperation||slot)throw fail("ACP_BUSY",429);
  const row=snapshot.state.accounts.find(row=>row.id===snapshot.state.active);if(!row?.models.some(model=>model.id===input.model))throw fail("ACP_MODEL_CHANGED");
  const controller=new AbortController(),operation={id:crypto.randomUUID(),kind:"test"};testOperation={controller,operation};testRequests.add(controller);
  try{
   const body={model:`acp/${input.model}`,messages:[{role:"user",content:"Reply with OK."}]};
   const response=await (options.proxyTest||defaultProxyTest)(body,controller.signal);controller.signal.throwIfAborted();
   const text=response.choices?.[0]?.message?.content;if(typeof text!=="string"||Buffer.byteLength(text)>4096)throw fail("ACP_TEST_REPLY_INVALID",502);
   const responseId=typeof response.id==="string"?response.id.replace(/^chatcmpl-acp-/,""):"",proof=require("./accounting").proxyMetadata({provider:"openai-compatible-aitool-antigravity-acp",response_headers:{"x-aitool-acp-response-id":responseId}});
   lastTest={text,model:typeof response.model==="string"&&response.model.length<=512?response.model:`acp/${input.model}`,at:new Date().toISOString(),usageKnown:proof?.usage_known===true};return status();
  }catch(error){if(controller.signal.aborted)throw fail("ACP_CANCELED",499);throw error;}
  finally{testRequests.delete(controller);if(testOperation?.operation.id===operation.id)testOperation=null;}
 }
 async function defaultProxyTest(body,signal){
  const config=require("../../config"),cfg=config.readConfig()||{},key=cfg.access?.["api-keys"]?.[0];if(typeof key!=="string"||!key)throw fail("ACP_CLIENT_KEY_REQUIRED",400);
  const result=await require("../http").request(`http://127.0.0.1:${config.getServerPort()}/v1/chat/completions`,{method:"POST",headers:{authorization:`Bearer ${key}`,"content-type":"application/json"},body:JSON.stringify(body),signal,maxBytes:rpc.LIMIT,timeout:120000});
  if(result.status!==200)throw fail("ACP_TEST_FAILED",result.status>=400&&result.status<600?result.status:502);try{return JSON.parse(result.body);}catch{throw fail("ACP_TEST_REPLY_INVALID",502);}
 }
 async function forward(body,{signal,onText,onSession,native}={}){
  const snapshot=await store.load(),state=snapshot.state;if(!armed||!state.enabled||closed||optedOut||await hasOff())throw fail("ACP_OFF",503);
  const row=state.accounts.find(row=>row.id===state.active),request=protocol.parse(body,row?.models||[]);let turn;
  if(native && (native.active!==state.active || native.generation!==state.generation))throw fail("ACP_CONTINUATION_CHANGED",409);
  if(native?.parent && !request.results.length)request.prompt=native.prompt;
  if(request.results.length){
   turn=pending.get(request.results[0].tool_call_id);
   if(!turn||turn.accountId!==state.active||turn.generation!==state.generation||turn.callerScope!==(native?.scope||null)||native&&native.parent?.turn!==turn||request.results.some(result=>pending.get(result.tool_call_id)!==turn))throw fail("ACP_CONTINUATION_CHANGED",409);
   turn.validateResume(request);reserve(turn);
   try{
    if(native)responses.consume(native.parent);
    onSession?.(turn.client.sessionId,turn.id);
    for(const result of request.results)pending.delete(result.tool_call_id);
    turn.resume(request);
   }catch(error){release(turn);throw error;}
  }else if(native?.parent){
   turn=native.parent.turn;
   reserve(turn);
   try{responses.consume(native.parent);turn.continue(request,onSession);}
   catch(error){release(turn);await turn.cancel();throw error;}
  }else{
   const owner={};reserve(owner);
   try{const binary=await(options.resolve||rpc.executable)(state.executable),profile=await store.profile(row.id);if(slot!==owner||signal?.aborted||!armed)throw fail("ACP_CANCELED",499);
    turn=new Execution({request,binary,profile,retain:Boolean(native),clientFactory:options.clientFactory,clientOptions:options.clientOptions,waitMs:options.waitMs,
     onSession:(sid,execution)=>require("./accounting").marker({store,state,profile,executionId:execution.id,nativeSessionId:sid,phase:"pending"}),
     onPending:(call,execution)=>{if(pending.size>=16)throw fail("ACP_PENDING_LIMIT",429);pending.set(call.id,execution);},
     onWaiting:execution=>{release(execution);phase="waiting";},
     onClosed:execution=>{turns.delete(execution);responses.dropTurn(execution);},
     onFinished:async execution=>{
      const known=Boolean(protocol.usage(execution.nativeUsage));
      try{await require("./accounting").marker({store,state,profile,executionId:execution.id,nativeSessionId:execution.sessionId,phase:known&&!execution.error?"known":"unknown"});}
      catch(error){execution.error=error;throw error;}
      finally{
       release(execution);
       for(const[id,value]of pending)if(value===execution)pending.delete(id);
       lastInference={model:request.alias,sessionId:execution.sessionId||null,usageKnown:known&&!execution.error,failed:Boolean(execution.error)};
       if(armed)phase=pending.size?"waiting":"running";
      }
     }});
    turn.notify=onSession;turn.callerScope=native?.scope||null;turn.accountId=state.active;turn.generation=state.generation;turns.add(turn);slot=turn;
   }catch(error){release(owner);throw error;}
  }
  try{const output=await turn.collect(request,{signal,onText});if(output.message.tool_calls?.length){release(turn);phase="waiting";}else release(turn);lastError=null;return {...output,executionId:turn.id,ignored:request.ignored,model:request.alias,...(native?{turn}:{})};}
  catch(error){await turn.cancel();release(turn);throw error;}
 }
 function sendJson(res,value,status=200){res.writeHead(status,{"content-type":"application/json","cache-control":"no-store"});res.end(JSON.stringify(value));}
 async function handleInference(req,res){
  const snapshot=await store.load(),expected=Buffer.from(`Bearer ${snapshot.state.token}`),actual=Buffer.from(req.headers.authorization||"");
  const native=req.url==="/v1/responses", scope=req.headers["x-aitool-acp-caller-scope"];
  const key=native?Buffer.from(`Bearer ${relayKey||""}`):expected;
  if(native&&(!relayKey||typeof scope!=="string"||!/^[a-f0-9]{64}$/.test(scope))||key.length!==actual.length||!crypto.timingSafeEqual(key,actual)){req.resume();return sendJson(res,{error:{code:"unauthorized"}},401);}
  if(req.method!=="POST"||!native&&req.url!=="/v1/chat/completions"){req.resume();return sendJson(res,{error:{code:"ACP_ENDPOINT_UNSUPPORTED"}},404);}
  const controller=new AbortController(),disconnect=()=>{if(!res.writableEnded)controller.abort();};res.on("close",disconnect);
  try{
   const raw=await require("../../opencode-free/protocol").readRequestBody(req,rpc.LIMIT,controller.signal);let body;try{body=JSON.parse(raw);}catch{throw fail("ACP_JSON_INVALID",400);}
   const responseId=crypto.randomUUID(),id="chatcmpl-acp-"+responseId,created=Math.floor(Date.now()/1000);res.setHeader("x-aitool-acp-response-id",responseId);
   const models=snapshot.state.accounts.find(row=>row.id===snapshot.state.active)?.models||[];
   const onSession=(sid,executionId)=>{if(!res.headersSent&&!res.destroyed){res.setHeader("x-aitool-acp-session-id",sid);res.setHeader("x-aitool-acp-execution-id",executionId);}};
   if(native){
    const plan=responses.prepare(body,scope,snapshot.state,models);
    const ignored=[...plan.request.ignored,...plan.ignored];
    if(ignored.length)res.setHeader("x-aitool-ignored-parameters",ignored.join(", "));
    const reply=nativeResponses.responder(res,plan.request.alias,plan.declared.names,plan.request.stream,responseId);
    const output=await forward(plan.chat,{signal:controller.signal,onText:reply.onText,onSession,native:{scope,parent:plan.parent,prompt:plan.request.prompt,active:snapshot.state.active,generation:snapshot.state.generation}});
    try{
     const coreTraceId=req.headers["x-aitool-acp-core-trace-id"];
     await require("./accounting").response({store,responseId,coreTraceId,executionId:output.executionId,nativeSessionId:output.sessionId,usageKnown:Boolean(output.usage)});
     controller.signal.throwIfAborted();
     responses.remember(reply.id,scope,plan,output.turn,output.finish==="tool_calls");
     const value=reply.complete(output);if(!plan.request.stream)sendJson(res,value);
    }
    catch(error){await output.turn.cancel();throw error;}
    return;
   }
   const parsed=protocol.parse(body,models);if(parsed.ignored.length)res.setHeader("x-aitool-ignored-parameters",parsed.ignored.join(", "));
   const stream=parsed.stream;
   const chunk=delta=>res.write("data: "+JSON.stringify({id,object:"chat.completion.chunk",created,model:body.model,choices:[{index:0,delta,finish_reason:null}]})+"\n\n");
   const emit=delta=>{if(!res.headersSent){res.writeHead(200,{"content-type":"text/event-stream","cache-control":"no-store"});chunk({role:"assistant"});}if(delta)chunk(delta);};
   const output=await forward(body,{signal:controller.signal,onText:stream?text=>emit({content:text}):undefined,onSession});
   await require("./accounting").response({store,responseId,executionId:output.executionId,nativeSessionId:output.sessionId,usageKnown:Boolean(output.usage)});
   if(!res.headersSent){res.setHeader("x-aitool-acp-session-id",output.sessionId);res.setHeader("x-aitool-acp-usage-known",String(Boolean(output.usage)));}
   if(stream){if(output.message.tool_calls)emit({tool_calls:output.message.tool_calls.map((call,index)=>({index,...call}))});if(!res.headersSent)emit();res.write("data: "+JSON.stringify({id,object:"chat.completion.chunk",created,model:output.model,choices:[{index:0,delta:{},finish_reason:output.finish}],...(output.usage?{usage:output.usage}:{})})+"\n\ndata: [DONE]\n\n");res.end();}
   else sendJson(res,{id,object:"chat.completion",created,model:output.model,choices:[{index:0,message:output.message,finish_reason:output.finish}],...(output.usage?{usage:output.usage}:{})});
  }finally{res.off("close",disconnect);}
 }
 async function pause() {
  if (!runtimeLease && !await ownsGroup()) return;
  return withRuntime(async () => {
   const cleanup = Boolean(server || turns.size) || await ownsGroup();
   armed = false;
   await stopWork();
   await stopListener();
   if (cleanup) await syncGroup(null);
   phase = "off";
  }, { skipIfBusy: true });
 }
 async function close(){closed=true;try{await pause();}catch(error){lastError=error.code||"ACP_GROUP_RECOVERY_REQUIRED";phase="off";}}
 async function startEnabled() {
  if (armed || slot) return;
  if (!await ownsGroup() && (optedOut || await hasOff() || !(await store.load()).state.enabled)) return;
  return withRuntime(async () => {
   if (armed || slot) return;
   if (optedOut || await hasOff()) {
    if (await ownsGroup()) await syncGroup(null);
    return;
   }
   const snapshot = await store.load();
   if (!snapshot.state.enabled) {
    if (await ownsGroup()) await syncGroup(null);
    return;
   }
   closed = false;
   phase = "starting";
   await control("refresh", { revision: snapshot.revision });
   try { await listener(snapshot.state.generation); }
   catch (error) {
    if (!closed && (await store.load()).state.generation === snapshot.state.generation) {
     phase = "recovery-required";
     lastError = error.code || "ACP_START_FAILED";
    }
    throw error;
   }
  }, { skipIfBusy: true });
 }
 return {
  store, status, cancel, test, forward, pause, close, startEnabled,
  enable: revision => withRuntime(() => enable(revision)),
  disable: () => withRuntime(disable),
  configure: input => withRuntime(() => configure(input)),
  connect: (action, input) => withRuntime(() => connect(action, input)),
 };
}
let singleton;
module.exports={createService,GROUP,service:()=>singleton||=createService(),currentService:()=>singleton};
