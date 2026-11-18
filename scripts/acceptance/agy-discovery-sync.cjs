"use strict";
// Actual CLI sync and session APIs using isolated native-schema fixtures.
const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), { spawnSync } = require("node:child_process"), { DatabaseSync } = require("node:sqlite");
const { parseAntigravityIncremental } = require("../../src/lib/rollout"), discovery = require("../../src/lib/antigravity-discovery"), sessions = require("../../src/lib/sessions");
const varint = value => { const result=[]; let n=BigInt(value); do { let b=Number(n&127n);n>>=7n;if(n)b|=128;result.push(b); }while(n);return Buffer.from(result); };
const field = (tag,value) => { if(typeof value==='number')return Buffer.concat([varint(tag*8),varint(value)]);const b=Buffer.isBuffer(value)?value:Buffer.from(value);return Buffer.concat([varint(tag*8+2),varint(b.length),b]); };
const proto = (...values) => Buffer.concat(values);
const generation = model => field(1, proto(field(19, model), field(4, proto(field(1,1),field(2,4),field(3,8),field(5,2),field(9,5),field(10,3)))));
(async () => {
  const repo = path.resolve(__dirname, '../..'), home = fs.mkdtempSync(path.join(os.tmpdir(), 'aitool-agy-discovery-sync-'));
  const tracker = path.join(home, '.tokentracker/tracker'), queuePath = path.join(tracker, 'queue.jsonl'), native = path.join(home, '.gemini/antigravity-cli'), t3 = path.join(home, 't3-override');
  const firstId = '11111111-1111-4111-8111-111111111111', secondId = '22222222-2222-4222-8222-222222222222';
  const seed = (root,id,model,name) => {
    const file=path.join(root,'brain',id,'.system_generated/logs',name), database=path.join(root,'conversations',id+'.db');
    fs.mkdirSync(path.dirname(file),{recursive:true});fs.mkdirSync(path.dirname(database),{recursive:true});
    const rows=[{type:'USER_INPUT',step_index:0,created_at:'2026-11-18T10:00:00Z',content:'fixture discovery question'}, {type:'PLANNER_RESPONSE',step_index:1,status:'DONE',created_at:'2026-11-18T10:01:00Z',content:'fixture discovery reply'}];
    fs.writeFileSync(file,rows.map(JSON.stringify).join('\n')+'\n'); const db=new DatabaseSync(database);
    try {db.exec('CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY,data BLOB); CREATE TABLE steps(idx INTEGER PRIMARY KEY,step_type INTEGER,metadata BLOB);');db.prepare('INSERT INTO gen_metadata VALUES(0,?)').run(generation(model));db.prepare('INSERT INTO steps VALUES(1,15,?)').run(field(20,Buffer.alloc(0)));}finally{db.close();}
    return {file,database};
  };
  try {
    fs.mkdirSync(tracker,{recursive:true});const prefix=JSON.stringify({source:'fixture-other',model:'sentinel',hour_start:'2026-11-18T10:00:00Z',total_tokens:9})+'\n';fs.writeFileSync(queuePath,prefix);
    const original=seed(native,firstId,'gemini-4-hydrogen','transcript.jsonl'), cursors={acceptanceSentinel:{keep:true}};
    await parseAntigravityIncremental({sessionFiles:[original.file],cursors,queuePath});fs.writeFileSync(path.join(tracker,'cursors.json'),JSON.stringify(cursors));
    fs.copyFileSync(original.file,path.join(path.dirname(original.file),'transcript_full.jsonl'));
    const copiedRoot=path.join(t3,'userdata/providers/antigravity/copied/antigravity-acp'), extraRoot=path.join(t3,'userdata/providers/antigravity/extra/antigravity-acp');
    fs.cpSync(native,copiedRoot,{recursive:true}); const extra=seed(extraRoot,secondId,'gemini-4-carbon','transcript_full.jsonl');
    const alias=path.join(home,'native-alias');fs.symlinkSync(native,alias);
    const env={TOKENTRACKER_T3_HOME:t3,TOKENTRACKER_ANTIGRAVITY_HOME:alias};
    const inventory=await discovery.discoverTranscripts({home,env,knownFiles:new Set(Object.keys(cursors.files))});
    assert.equal(inventory.entries.length,2);assert.ok(inventory.entries.some(row=>row.cursorPath===original.file));
    const preload=path.join(home,'preload.cjs');fs.writeFileSync(preload,`require('node:os').homedir=()=>${JSON.stringify(home)};\n`);
    const run=()=>{const result=spawnSync(process.execPath,['--require',preload,'bin/tracker.js','sync','--source','antigravity','--auto'],{cwd:repo,env:{PATH:process.env.PATH,LANG:'en_US.UTF-8',TZ:'UTC',...env},encoding:'utf8',timeout:60000});assert.equal(result.status,0,result.stderr||result.stdout);};
    run();const first=fs.readFileSync(queuePath), latest=new Map(first.toString().trim().split('\n').map(JSON.parse).map(row=>[[row.source,row.model,row.hour_start].join('|'),row]));
    assert.equal([...latest.values()].reduce((sum,row)=>sum+row.total_tokens,0),39);assert.ok(first.toString().startsWith(prefix));
    run();assert.deepEqual(fs.readFileSync(queuePath),first);const state=JSON.parse(fs.readFileSync(path.join(tracker,'cursors.json')));assert.deepEqual(state.acceptanceSentinel,{keep:true});assert.ok(state.files[original.file]);
    assert.equal(Object.keys(state.files).filter(file=>discovery.transcriptRoot(file)).length,2,'copies or transcript siblings created extra ledgers');
    const listed=await sessions.listSessions({app:'agy',home,env});assert.equal(listed.length,2);assert.ok(listed.some(row=>row.sourcePath===extra.file&&row.resumeCommand===null));
    assert.ok(JSON.stringify(await sessions.readSession({app:'agy',sourcePath:extra.file,home,env})).includes('fixture discovery reply'));
    const status=spawnSync(process.execPath,['--require',preload,'bin/tracker.js','status'],{cwd:repo,env:{PATH:process.env.PATH,HOME:home,LANG:'en_US.UTF-8',TZ:'UTC',...env},encoding:'utf8',timeout:60000});
    assert.equal(status.status,0,status.stderr||status.stdout);assert.ok(status.stdout.includes('t3-acp/extra')&&status.stdout.includes(extraRoot),'status and sync disagree on T3 root');
    console.log(JSON.stringify({totalTokens:39,agyTokens:30,logicalSessions:2,physicalCopiesDeduplicated:true,legacyCursorKept:true,secondRunAppendedBytes:0,originalPrefixKept:true,realCliSync:true,realCliStatus:true,realSessionApi:true,automaticUpload:false}));
  } finally {fs.rmSync(home,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
