"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path");
const discovery = require("../src/lib/antigravity-discovery");
async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-agy-discovery-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const mkdir = async (...parts) => { const file = path.join(home, ...parts); await fs.mkdir(file, { recursive: true }); return file; };
  return { home, mkdir, options: { home, env: {} } };
}
const varint = value => { const bytes=[]; let n=BigInt(value); do { let b=Number(n&127n);n>>=7n;if(n)b|=128;bytes.push(b); }while(n);return Buffer.from(bytes); };
const field = (tag,value) => typeof value === "number" ? Buffer.concat([varint(tag*8),varint(value)]) : Buffer.concat([varint(tag*8+2),varint(Buffer.byteLength(value)),Buffer.from(value)]);
const generation = model => field(1,Buffer.concat([field(19,model),field(4,Buffer.concat([field(1,1),field(2,4),field(3,8),field(5,2),field(9,5),field(10,3)]))]));
async function nativeDatabase(t, root, id) {
  const { DatabaseSync } = require("node:sqlite"); await fs.mkdir(path.join(root,"conversations"),{recursive:true});
  const database = path.join(root,"conversations",id+".db"), db = new DatabaseSync(database); t.after(() => { if(db.isOpen)db.close(); });
  db.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY,data BLOB); CREATE TABLE steps(idx INTEGER PRIMARY KEY,step_type INTEGER,metadata BLOB)");
  db.prepare("INSERT INTO gen_metadata VALUES(0,?)").run(generation("gemini-4-hydrogen")); db.prepare("INSERT INTO steps VALUES(1,15,?)").run(field(20,Buffer.alloc(0)));
  return { db, database };
}
const rows = [ {type:"USER_INPUT",step_index:0,created_at:"2026-11-18T10:00:00Z",content:"fixture question"}, {type:"PLANNER_RESPONSE",step_index:1,status:"DONE",created_at:"2026-11-18T10:01:00Z",content:"fixture reply"} ];
const encodeRows = values => values.map(JSON.stringify).join("\n")+"\n";
async function queueTotal(file) { const latest=new Map((await fs.readFile(file,"utf8")).trim().split("\n").filter(Boolean).map(JSON.parse).map(row=>[[row.source,row.model,row.hour_start].join("|"),row]));return [...latest.values()].reduce((sum,row)=>sum+row.total_tokens,0); }
test("shared inventory finds native and explicit T3 profiles at only the registered depth", async t => {
  const f = await fixture(t), native = await f.mkdir(".gemini", "antigravity-cli"), t3 = await f.mkdir("t3-custom");
  const first = await f.mkdir("t3-custom", "userdata", "providers", "antigravity", "first", "antigravity-acp");
  const second = await f.mkdir("t3-custom", "userdata", "providers", "antigravity", "second", "antigravity-acp");
  await f.mkdir(".t3", "userdata", "providers", "antigravity", "excluded-by-override", "antigravity-acp");
  await f.mkdir("t3-custom", "userdata", "providers", "antigravity", "outer", "nested", "antigravity-acp");
  const options = { ...f.options, env: { TOKENTRACKER_T3_HOME: t3 } }, found = await discovery.discoverRoots(options);
  assert.equal(found.complete, true); assert.deepEqual(found.roots.filter(row => row.readable).map(row => row.path).sort(), [native, first, second].sort());
  assert.deepEqual(discovery.discoverRootsSync(options), found);
  assert.ok(found.roots.filter(row => row.kind === "t3-acp").every(row => row.readOnly));
  assert.deepEqual(await discovery.discoverRoots({ ...f.options, env: { T3CODE_HOME: "~/t3-custom" } }), found);
  assert.deepEqual(await discovery.discoverRoots({ ...options, env: { ...options.env, T3CODE_HOME: "~/other" } }), found);
});
test("explicit physical root aliases deduplicate while derived profile escapes do not grant authority", async t => {
  const f = await fixture(t), native = await f.mkdir(".gemini", "antigravity-cli"), alias = path.join(f.home, "native-alias");
  await fs.symlink(native, alias); const profiles = await f.mkdir(".t3", "userdata", "providers", "antigravity", "redirected");
  await fs.symlink(native, path.join(profiles, "antigravity-acp"));
  const found = await discovery.discoverRoots({ ...f.options, env: { TOKENTRACKER_ANTIGRAVITY_HOME: alias } });
  assert.equal(found.complete, false);
  const available = found.roots.filter(row => row.readable); assert.equal(available.length, 1); assert.deepEqual(available[0].aliases, [alias, native]);
  assert.equal(found.roots.find(row => row.profile === "redirected").status, "unavailable");
});
test("one native session chooses its tracked spelling before the full transcript and protects a missing known root", async t => {
  const f = await fixture(t), native = await f.mkdir(".gemini", "antigravity-cli"), logs = await f.mkdir(".gemini", "antigravity-cli", "brain", "native-session", ".system_generated", "logs");
  const full = path.join(logs, "transcript_full.jsonl"), legacy = path.join(logs, "transcript.jsonl");
  await fs.writeFile(full, '{}\n'); await fs.writeFile(legacy, '{}\n');
  const root = (await discovery.discoverRoots(f.options)).roots.find(row => row.path === native);
  assert.deepEqual((await discovery.listTranscripts(root)).files, [full]);
  assert.deepEqual((await discovery.listTranscripts(root, { knownFiles: new Set([legacy]) })).files, [legacy]);
  await fs.rm(native, { recursive: true, force: true });
  assert.equal((await discovery.listTranscripts(root, { knownFiles: new Set([legacy]) })).complete, false);
  assert.equal(discovery.transcriptRoot(full), native);
});
test("bounded directory enumeration reports truncation and rejects a transcript symlink outside its root", async t => {
  const f = await fixture(t), native = await f.mkdir(".gemini", "antigravity-cli"), logs = await f.mkdir(".gemini", "antigravity-cli", "brain", "redirected", ".system_generated", "logs");
  const outside = path.join(f.home, "outside.jsonl"); await fs.writeFile(outside, '{}\n'); await fs.symlink(outside, path.join(logs, "transcript_full.jsonl"));
  const root = (await discovery.discoverRoots(f.options)).roots.find(row => row.path === native);
  const rejected = await discovery.listTranscripts(root); assert.equal(rejected.complete, false); assert.deepEqual(rejected.files, []);
  await f.mkdir(".gemini", "antigravity-cli", "brain", "extra-session");
  assert.equal((await discovery.listTranscripts(root, { limit: 1 })).complete, false);
  const profiles = await f.mkdir(".t3", "userdata", "providers", "antigravity");
  await Promise.all(Array.from({ length: discovery.MAX_PROFILES + 1 }, (_, i) => fs.mkdir(path.join(profiles, `profile-${i}`))));
  assert.equal((await discovery.discoverRoots(f.options)).complete, false);
});

test("the real session list and reader share T3 roots, see delayed native titles and keep ACP read-only", async t => {
  const f = await fixture(t), native = await f.mkdir(".t3", "userdata", "providers", "antigravity", "profile", "antigravity-acp");
  const logs = await f.mkdir(".t3", "userdata", "providers", "antigravity", "profile", "antigravity-acp", "brain", "native-session", ".system_generated", "logs");
  const file = path.join(logs, "transcript_full.jsonl");
  await fs.writeFile(file, [
    { type: "USER_INPUT", step_index: 0, content: "<USER_REQUEST>fixture T3 question</USER_REQUEST>", timestamp: "2026-11-18T00:00:00Z" },
    { type: "PLANNER_RESPONSE", status: "DONE", step_index: 1, model: "gemini-4-hydrogen", content: "fixture T3 reply", timestamp: "2026-11-18T00:00:01Z" },
  ].map(row => JSON.stringify(row)).join("\n") + "\n");
  const sessions = require("../src/lib/sessions"), operations = require("../src/lib/session-operations");
  let rows = await sessions.listSessions({ app: "agy", ...f.options }); assert.equal(rows.length, 1); assert.equal(rows[0].sourcePath, file); assert.equal(rows[0].resumeCommand, null);
  const read = await sessions.readSession({ app: "agy", sourcePath: file, ...f.options });
  assert.ok(JSON.stringify(read).includes("fixture T3 reply"));
  const { DatabaseSync } = require("node:sqlite"), db = new DatabaseSync(path.join(native, "conversation_summaries.db"));
  try {
    db.exec("CREATE TABLE conversation_summaries(conversation_id TEXT,title TEXT,preview TEXT,workspace_uris TEXT,last_modified_time INTEGER)");
    db.prepare("INSERT INTO conversation_summaries VALUES(?,?,?,?,?)").run("native-session", "fixture delayed title", "fixture summary", "[]", 1794960000000);
  } finally { db.close(); }
  rows = await sessions.listSessions({ app: "agy", ...f.options }); assert.equal(rows[0].title, "fixture delayed title");
  assert.notEqual((await sessions.readSession({ app: "agy", sourcePath: file, ...f.options })).revision, read.revision);
  assert.equal(operations.capabilities(rows[0]).canDelete, false);
  const manager = require("../src/lib/session-search").createManager(f.options); t.after(() => manager.cancel());
  await manager.configure(true, (await manager.status()).revision);
  for (let i = 0; i < 200 && (await manager.status()).running; i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal((await manager.status()).error, undefined);
  const found = await manager.search("fixture T3 reply", ["agy"]); assert.equal(found.hits.length, 1); assert.equal(found.hits[0].sourcePath, file);
  await manager.configure(false, (await manager.status()).revision);
});

test("full step updates are counted once and invalid committed history cannot retract the ledger", async t => {
  const f = await fixture(t), root = await f.mkdir(".gemini","antigravity-cli"), logs=await f.mkdir(".gemini","antigravity-cli","brain","session",".system_generated","logs"), file=path.join(logs,"transcript_full.jsonl"), queue=path.join(f.home,"queue.jsonl");
  await nativeDatabase(t,root,"session"); await fs.writeFile(file,encodeRows([...rows,{...rows[1],content:"fixture final reply"}]));
  const {parseAntigravityIncremental}=require("../src/lib/rollout"), cursors={};
  await parseAntigravityIncremental({sessionFiles:[file],cursors,queuePath:queue}); assert.equal(await queueTotal(queue),15); assert.equal(cursors.files[file].lastLine,3);
  await fs.appendFile(file,JSON.stringify({...rows[1],content:"fixture another snapshot"})+"\n");
  await parseAntigravityIncremental({sessionFiles:[file],cursors,queuePath:queue}); assert.equal(await queueTotal(queue),15); assert.equal(cursors.files[file].lastLine,4);
  const before=await fs.readFile(queue), state=JSON.stringify(cursors); await fs.writeFile(file,"{broken\n");
  await assert.rejects(parseAntigravityIncremental({sessionFiles:[file],cursors,queuePath:queue}),/invalid committed history/);
  assert.deepEqual(await fs.readFile(queue),before); assert.equal(JSON.stringify(cursors),state);
});

test("an extended physical copy shares the original ledger and is the transcript selected by the CLI reader", async t => {
  const f=await fixture(t), id="11111111-1111-4111-8111-111111111111", root=await f.mkdir(".gemini","antigravity-cli"), logs=await f.mkdir(".gemini","antigravity-cli","brain",id,".system_generated","logs"), file=path.join(logs,"transcript.jsonl"), queue=path.join(f.home,"queue.jsonl");
  const original=await nativeDatabase(t,root,id);await fs.writeFile(file,encodeRows(rows));original.db.close();
  const {parseAntigravityIncremental}=require("../src/lib/rollout"), cursors={};await parseAntigravityIncremental({sessionFiles:[file],cursors,queuePath:queue});
  const copied=path.join(f.home,".t3/userdata/providers/antigravity/copied/antigravity-acp");await fs.cp(root,copied,{recursive:true});
  const extended=path.join(copied,"brain",id,".system_generated/logs/transcript_full.jsonl");await fs.writeFile(extended,encodeRows([...rows,{...rows[0],step_index:2,content:"fixture later question"},{...rows[1],step_index:3,content:"fixture later reply"}]));
  const {DatabaseSync}=require("node:sqlite"), db=new DatabaseSync(path.join(copied,"conversations",id+".db"));try{db.prepare("INSERT INTO gen_metadata VALUES(1,?)").run(generation("gemini-4-hydrogen"));db.prepare("INSERT INTO steps VALUES(3,15,?)").run(field(20,field(3,1)));}finally{db.close();}
  const inventory=await discovery.discoverTranscripts({...f.options,knownFiles:new Set(Object.keys(cursors.files))});assert.equal(inventory.entries.length,1);assert.equal(inventory.entries[0].path,extended);assert.equal(inventory.entries[0].cursorPath,file);
  await parseAntigravityIncremental({sessionFiles:inventory.entries,cursors,queuePath:queue,inventoryComplete:inventory.complete});assert.equal(await queueTotal(queue),30);assert.deepEqual(Object.keys(cursors.files),[file]);
  const sessions=require("../src/lib/sessions"), listed=await sessions.listSessions({app:"agy",...f.options});assert.equal(listed.length,1);assert.equal(listed[0].sourcePath,extended);assert.equal(listed[0].resumeCommand,null);
  const before=await fs.readFile(queue);await parseAntigravityIncremental({sessionFiles:inventory.entries,cursors,queuePath:queue,inventoryComplete:inventory.complete});assert.deepEqual(await fs.readFile(queue),before);
  await fs.rm(root,{recursive:true,force:true});
  const unavailable=await discovery.discoverTranscripts({...f.options,knownFiles:new Set(Object.keys(cursors.files))});assert.equal(unavailable.complete,false);assert.equal(unavailable.entries[0].cursorPath,file);
  await parseAntigravityIncremental({sessionFiles:unavailable.entries,cursors,queuePath:queue,inventoryComplete:unavailable.complete});assert.deepEqual(await fs.readFile(queue),before);assert.deepEqual(Object.keys(cursors.files),[file]);
  await fs.cp(copied,root,{recursive:true});assert.equal((await discovery.discoverTranscripts({...f.options,knownFiles:new Set(Object.keys(cursors.files))})).complete,true);
});

test("managed launch histories in a selected configuration environment are included", async t => {
  const f=await fixture(t), root=await f.mkdir(".aitool","provider-switch","environments","a".repeat(24),"agy","provider","antigravity-cli");
  const found=await discovery.discoverRoots(f.options), row=found.roots.find(row=>row.path===root);assert.equal(row.environment,"a".repeat(24));assert.equal(row.kind,"managed-cli");
  assert.deepEqual(discovery.discoverRootsSync(f.options),found);
});
