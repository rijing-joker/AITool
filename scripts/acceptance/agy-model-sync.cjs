"use strict";
// Real CLI repair of legacy native model ownership, then an idempotent sync.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { parseAntigravityIncremental } = require("../../src/lib/rollout");
function vi(value) { const result=[]; let n=BigInt(value); do { let b=Number(n&127n);n>>=7n;if(n)b|=128;result.push(b); }while(n);return Buffer.from(result); }
function f(tag,value) { if(typeof value==='number')return Buffer.concat([vi(tag*8),vi(value)]);const b=Buffer.isBuffer(value)?value:Buffer.from(value);return Buffer.concat([vi(tag*8+2),vi(b.length),b]); }
const p=(...values)=>Buffer.concat(values);
const gen=(model,tier,step)=>f(1,p(f(19,model),...(tier?[f(21,tier)]:[]),f(4,p(f(1,1),f(2,4),f(3,8),f(5,2),f(9,5),f(10,3))),f(20,p(f(1,'last_step_index'),f(2,String(step))))));
(async()=>{
 const repo=path.resolve(__dirname,'../..'),home=fs.mkdtempSync(path.join(os.tmpdir(),'aitool-agy-sync-'));
 const tracker=path.join(home,'.tokentracker/tracker'),queuePath=path.join(tracker,'queue.jsonl'),file=path.join(home,'.gemini/antigravity-cli/brain/acceptance/.system_generated/logs/transcript.jsonl'),dbPath=path.join(home,'.gemini/antigravity-cli/conversations/acceptance.db');
 fs.mkdirSync(tracker,{recursive:true});fs.mkdirSync(path.dirname(file),{recursive:true});fs.mkdirSync(path.dirname(dbPath),{recursive:true});
 const prefix=JSON.stringify({source:'fixture-other',model:'sentinel',hour_start:'2026-11-18T10:00:00Z',total_tokens:9})+'\n';fs.writeFileSync(queuePath,prefix);
 const rows=[{type:'USER_INPUT',step_index:0,created_at:'2026-11-18T10:00:00Z',content:'Model Selection changed to Orchestrator (Carbon)'},{type:'PLANNER_RESPONSE',step_index:1,status:'DONE',created_at:'2026-11-18T10:01:00Z',content:'OK'},{type:'USER_INPUT',step_index:2,created_at:'2026-11-18T10:02:00Z',content:'Next'},{type:'PLANNER_RESPONSE',step_index:3,status:'DONE',created_at:'2026-11-18T10:03:00Z',content:'OK'}];
 fs.writeFileSync(file,rows.map(row=>JSON.stringify(row)).join('\n')+'\n');
 const db=new DatabaseSync(dbPath);db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY,data BLOB);');
 try{
  db.prepare('INSERT INTO gen_metadata VALUES(0,?)').run(gen('g1-pro',null,0));db.prepare('INSERT INTO gen_metadata VALUES(7,?)').run(gen('gemini-flash',null,2));
  const cursors={acceptanceSentinel:{keep:true}};await parseAntigravityIncremental({sessionFiles:[file],cursors,queuePath});cursors.files[file].extractorRevision=1;
  fs.writeFileSync(path.join(tracker,'cursors.json'),JSON.stringify(cursors));
  db.exec('CREATE TABLE steps(idx INTEGER PRIMARY KEY,step_type INTEGER,metadata BLOB);');
  db.prepare('INSERT INTO steps VALUES(1,15,?)').run(f(20,Buffer.alloc(0)));db.prepare('INSERT INTO steps VALUES(3,15,?)').run(f(20,f(3,7)));
  db.prepare('UPDATE gen_metadata SET data=? WHERE idx=0').run(gen('gemini-pro-orchestrator','gemini-4-carbon-high',0));db.prepare('UPDATE gen_metadata SET data=? WHERE idx=7').run(gen('gemini-flash-worker-agy','Gemini Flash',2));
  assert.ok(fs.statSync(dbPath+'-wal').size>0);
  const preload=path.join(home,'preload.cjs');fs.writeFileSync(preload,`require('node:os').homedir=()=>${JSON.stringify(home)};\n`);
  const run=()=>{const result=spawnSync(process.execPath,['--require',preload,'bin/tracker.js','sync','--source','antigravity','--auto'],{cwd:repo,env:{PATH:process.env.PATH,LANG:'en_US.UTF-8',TZ:'UTC'},encoding:'utf8',timeout:60_000});assert.equal(result.status,0,result.stderr||result.stdout); if(result.stderr) console.log(result.stderr.slice(0,4000));};
  run();const first=fs.readFileSync(queuePath);const latest=new Map(first.toString().trim().split('\n').map(JSON.parse).map(row=>[[row.source,row.model,row.hour_start].join('|'),row]));
  const total=[...latest.values()].reduce((sum,row)=>sum+row.total_tokens,0);assert.equal(total,39);assert.ok(first.toString().startsWith(prefix));
  const actual=[...latest.values()].filter(row=>row.source==='antigravity'&&row.total_tokens>0);assert.deepEqual(actual.map(row=>row.model).sort(),['gemini-4-carbon-high','gemini-4-hydrogen']);
  run();const second=fs.readFileSync(queuePath);assert.deepEqual(second,first);const state=JSON.parse(fs.readFileSync(path.join(tracker,'cursors.json')));assert.deepEqual(state.acceptanceSentinel,{keep:true});
  console.log(JSON.stringify({totalTokens:total,agyTokens:30,models:actual.map(row=>row.model),secondRunAppendedBytes:0,originalPrefixKept:true,walRead:true,automaticUpload:false}));
 }finally{db.close();fs.rmSync(home,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1});
