"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const native = require("../src/lib/agy-session-delete"), locks = require("../src/lib/native-advisory-lock"), operations = require("../src/lib/session-operations");
const { DatabaseSync } = require("node:sqlite");
const id = "11111111-1111-4111-8111-111111111111", other = "22222222-2222-4222-8222-222222222222";
const vint = value => { const result = []; do { const b = value & 127; value >>>= 7; result.push(value ? b | 128 : b); } while (value); return Buffer.from(result); };
const field = (n, value) => { const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value); return Buffer.concat([vint(n * 8 + 2), vint(bytes.length), bytes]); };
const entry = key => field(1, Buffer.concat([field(1, key), field(2, Buffer.concat([field(4, key), field(24, key === other ? id : ""), field(99, "native unknown field")]))]));
async function fixture() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-agy-delete-")), root = path.join(home, ".gemini", "antigravity-cli");
  await fs.mkdir(path.join(root, "conversations"), { recursive: true }); await fs.mkdir(path.join(root, "annotations")); await fs.mkdir(path.join(root, "presence"));
  for (const key of [id, other]) {
    const logs = path.join(root, "brain", key, ".system_generated", "logs"); await fs.mkdir(logs, { recursive: true });
    await fs.writeFile(path.join(logs, "transcript_full.jsonl"), JSON.stringify({ type: "USER_INPUT", source: "USER_EXPLICIT", step_index: 0, created_at: "2026-11-18T10:00:00Z", content: "<USER_REQUEST>fixture prompt</USER_REQUEST>" }) + "\n");
    const db = new DatabaseSync(path.join(root, "conversations", key + ".db")); db.exec("CREATE TABLE steps(idx INTEGER PRIMARY KEY,data BLOB)"); db.close();
    await fs.writeFile(path.join(root, "annotations", key + ".pbtxt"), "fixture annotations"); await fs.writeFile(path.join(root, "presence", key + ".lock"), "");
  }
  const bytes = Buffer.concat([entry(id), entry(other)]); await fs.writeFile(path.join(root, "jetbox_summaries_proto.pb"), bytes);
  const db = new DatabaseSync(path.join(root, "conversation_summaries.db"));
  db.exec("CREATE TABLE conversation_summaries(conversation_id TEXT PRIMARY KEY,title TEXT,preview TEXT,workspace_uris TEXT,last_modified_time TEXT,raw_summary BLOB)");
  for (const key of [id,other]) db.prepare("INSERT INTO conversation_summaries VALUES(?,?,?,?,?,?)").run(key,"Fixture title","Fixture preview","[]","2026-11-18T10:00:00Z",Buffer.concat([field(4,key),field(24,key===other?id:''),field(99,'native unknown field')])); db.close();
  const queue = path.join(home, ".tokentracker", "tracker", "queue.jsonl"); await fs.mkdir(path.dirname(queue), { recursive: true }); await fs.writeFile(queue, "fixture analytics sentinel\n");
  const options = { app: "agy", home, env: {}, sessionId: id, sourcePath: path.join(root, "brain", id, ".system_generated", "logs", "transcript_full.jsonl") };
  return { home, root, bytes, queue, options, close: () => fs.rm(home, { recursive: true, force: true }) };
}
async function rows(root) { const db = new DatabaseSync(path.join(root,"conversation_summaries.db"),{readOnly:true});try{return db.prepare("SELECT * FROM conversation_summaries ORDER BY conversation_id").all();}finally{db.close();} }
const enabled = { skip: process.platform !== "linux" };
test("confirmed native CLI deletion updates the exact indexes and selected files while preserving parent references and analytics", enabled, async () => {
  const f = await fixture(); try {
    const before = await rows(f.root), preview = await operations.previewDelete(f.options); assert.ok(preview.revision); assert.equal(preview.app,"agy");
    await operations.deleteSession({ ...f.options, revision: preview.revision });
    await assert.rejects(fs.stat(f.options.sourcePath), { code: "ENOENT" }); await assert.rejects(fs.stat(path.join(f.root,"conversations",id+".db")), { code:"ENOENT" });
    assert.deepEqual(await fs.readFile(path.join(f.root,"jetbox_summaries_proto.pb")),entry(other));
    assert.deepEqual(await rows(f.root),[before[1]]); assert.equal(await fs.readFile(f.queue,"utf8"),"fixture analytics sentinel\n");
    assert.ok((await fs.stat(path.join(f.root,"brain",other))).isDirectory());
  } finally { await f.close(); }
});
test("held presence, changed revision, unknown native indexes and outside paths refuse every data mutation", enabled, async () => {
  const f = await fixture(); try {
    const ctx = await native.context(f.options), lease = await locks.acquire(ctx.presence);
    await assert.rejects(operations.previewDelete(f.options), { code:"NATIVE_LOCK_BUSY" }); await lease.release();
    const preview = await operations.previewDelete(f.options); await fs.writeFile(path.join(f.root,"annotations",id+".pbtxt"),"outside new annotation");
    await assert.rejects(operations.deleteSession({ ...f.options,revision:preview.revision }), { code:"AGY_DELETE_CHANGED" }); assert.equal((await rows(f.root)).length,2);
    await fs.writeFile(ctx.indexFile,Buffer.from([10,255])); await assert.rejects(operations.previewDelete(f.options), { code:"AGY_DELETE_UNKNOWN_INDEX" });
    await assert.rejects(native.context({ ...f.options, sourcePath:path.join(f.home,"outside","brain",id,".system_generated","logs","transcript_full.jsonl") }));
    assert.ok((await fs.stat(ctx.source)).isFile());
  } finally { await f.close(); }
});
test("each durable transaction phase restores selected files, index and native rows after injected failures", enabled, async () => {
  for (const phase of ["prepared","file","index","sql","committed"]) {
    const f=await fixture();try {
      const ctx=await native.context(f.options), before=await rows(f.root);
      await locks.withLock(ctx.presence, async()=>{const preview=await native.inspect(ctx); await assert.rejects(native.execute(ctx,preview.revision,{fault:at=>{if(at===phase)throw new Error("injected "+phase);}}),{message:"injected "+phase});});
      assert.deepEqual(await fs.readFile(ctx.indexFile),f.bytes); assert.deepEqual(await rows(f.root),before); assert.ok((await fs.stat(ctx.source)).isFile());
      assert.equal(await fs.readFile(f.queue,"utf8"),"fixture analytics sentinel\n");
    }finally{await f.close();}
  }
});
test("recovery retains outside replacements, requires a fresh private journal revision, and completes after the conflict is removed", enabled, async()=>{
  const f=await fixture();try{
    const ctx=await native.context(f.options);let failure;
    await locks.withLock(ctx.presence,async()=>{const preview=await native.inspect(ctx);try{await native.execute(ctx,preview.revision,{fault:async phase=>{if(phase==='file'){await fs.mkdir(path.dirname(ctx.source),{recursive:true});await fs.writeFile(ctx.source,'outside replacement\n');throw new Error('injected conflict');}}});}catch(error){failure=error;}});
    assert.ok(failure.recovery);assert.equal(await fs.readFile(ctx.source,'utf8'),'outside replacement\n');
    const recovered=await native.recoveryList({home:f.home,env:{}});assert.equal(recovered.records.length,1);assert.equal(recovered.records[0].recoveryRevision,failure.recovery.revision);assert.equal(JSON.stringify(recovered).includes('fixture prompt'),false);assert.equal(Object.hasOwn(recovered.records[0],'row'),false);
    await assert.rejects(operations.restoreAgySession({...f.options,recoveryId:failure.recovery.id,recoveryRevision:'stale'}),{message:'AGY_DELETE_RECOVERY_CHANGED'});
    await assert.rejects(operations.restoreAgySession({...f.options,recoveryId:failure.recovery.id,recoveryRevision:failure.recovery.revision}),{message:'AGY_DELETE_RECOVERY_CONFLICT'});
    await fs.rm(ctx.brain,{recursive:true});await operations.restoreAgySession({...f.options,recoveryId:failure.recovery.id,recoveryRevision:failure.recovery.revision});
    assert.match(await fs.readFile(ctx.source,'utf8'),/fixture prompt/);assert.deepEqual(await fs.readFile(ctx.indexFile),f.bytes);assert.equal((await rows(f.root)).length,2);
  }finally{await f.close();}
});
test("a live WAL summary store keeps other native rows and external edits through rollback after commit", enabled, async()=>{
  const f=await fixture(), writer=new DatabaseSync(path.join(f.root,'conversation_summaries.db'));
  try {
    writer.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0');writer.prepare('UPDATE conversation_summaries SET title=? WHERE conversation_id=?').run('Native WAL title',other);
    const ctx=await native.context(f.options);
    await locks.withLock(ctx.presence,async()=>{
      const preview=await native.inspect(ctx);
      await assert.rejects(native.execute(ctx,preview.revision,{fault:phase=>{if(phase==='committed'){writer.prepare('UPDATE conversation_summaries SET title=? WHERE conversation_id=?').run('Outside later title',other);throw new Error('after commit');}}}),{message:'after commit'});
    });
    assert.equal(writer.prepare('SELECT title FROM conversation_summaries WHERE conversation_id=?').get(other).title,'Outside later title');assert.ok(writer.prepare('SELECT 1 FROM conversation_summaries WHERE conversation_id=?').get(id));
    assert.deepEqual(await fs.readFile(ctx.indexFile),f.bytes);assert.ok((await fs.stat(ctx.source)).isFile());
  } finally {writer.close();await f.close();}
});
test("opening an idle WAL store can create its own empty companions without invalidating a confirmed deletion", enabled, async()=>{
  const f=await fixture();try{
    const db=new DatabaseSync(path.join(f.root,'conversation_summaries.db'));db.exec('PRAGMA journal_mode=WAL');db.close();
    await assert.rejects(fs.stat(path.join(f.root,'conversation_summaries.db-wal')),{code:'ENOENT'});
    const preview=await operations.previewDelete(f.options);await operations.deleteSession({...f.options,revision:preview.revision});assert.equal((await rows(f.root)).length,1);
  }finally{await f.close();}
});
test("native SQLite-only variants validate summary format and preserve an absent legacy index", enabled, async()=>{
  const f=await fixture();try{
    const file=path.join(f.root,'jetbox_summaries_proto.pb');await fs.unlink(file);const preview=await operations.previewDelete(f.options);await operations.deleteSession({...f.options,revision:preview.revision});
    await assert.rejects(fs.stat(file),{code:'ENOENT'});assert.equal((await rows(f.root)).length,1);
  }finally{await f.close();}
});

async function interrupted(f) {
  const ctx = await native.context(f.options); let failure;
  await locks.withLock(ctx.presence, async () => {
    const preview = await native.inspect(ctx);
    try {
      await native.execute(ctx, preview.revision, { fault: async phase => {
        if (phase === "file") {
          await fs.mkdir(path.dirname(ctx.source), { recursive: true });
          await fs.writeFile(ctx.source, "outside replacement\n"); throw new Error("interrupted");
        }
      } });
    } catch (error) { failure = error; }
  });
  assert.ok(failure.recovery);
  return { ctx, failure, dir: path.join(ctx.journalRoot, failure.recovery.id) };
}
test("completed cleanup failure leaves the deletion committed and invisible to pending recovery", enabled, async () => {
  const f = await fixture(), originalRm = fs.rm;
  try {
    fs.rm = async (file, options) => {
      if (path.basename(file).startsWith(".completed-")) throw new Error("injected cleanup failure");
      return originalRm(file, options);
    };
    const ctx = await native.context(f.options);
    await locks.withLock(ctx.presence, async () => {
      const preview = await native.inspect(ctx); await native.execute(ctx, preview.revision);
    });
    assert.equal((await rows(f.root)).length, 1);
    await assert.rejects(fs.stat(f.options.sourcePath), { code: "ENOENT" });
    assert.deepEqual((await native.recoveryList({ home: f.home, env: {} })).records, []);
  } finally { fs.rm = originalRm; await f.close(); }
});
test("corrupt, oversized and redirected recovery files refuse reads before restoration", enabled, async () => {
  const f = await fixture();
  try {
    const { ctx, dir } = await interrupted(f), manifestFile = path.join(dir, "manifest.json");
    const original = await fs.readFile(manifestFile);
    await fs.truncate(manifestFile, 4 * 1024 * 1024 + 1);
    await assert.rejects(native.recoveryList({ home: f.home, env: {} }), { code: "AGY_DELETE_RECOVERY_INVALID" });
    await fs.writeFile(manifestFile, original);
    await fs.chmod(manifestFile, 0o644);
    await assert.rejects(native.recoveryList({ home: f.home, env: {} }), { code: "AGY_DELETE_RECOVERY_INVALID" });
    await fs.chmod(manifestFile, 0o600);
    const row = JSON.parse(original); row.row.conversation_id = other;
    await fs.writeFile(manifestFile, JSON.stringify(row));
    await fs.rm(ctx.brain, { recursive: true });
    const revision = native.hash(await fs.readFile(manifestFile));
    await assert.rejects(operations.restoreAgySession({ ...f.options, recoveryId: row.recoveryId, recoveryRevision: revision }), { message: "AGY_DELETE_RECOVERY_INVALID" });
    assert.equal((await rows(f.root)).length, 2);
    await fs.writeFile(manifestFile, original);
    const backup = path.join(dir, "item-0"), replaced = path.join(dir, "saved-backup");
    await fs.rename(backup, replaced); await fs.symlink(replaced, backup);
    await assert.rejects(operations.restoreAgySession({ ...f.options, recoveryId: row.recoveryId, recoveryRevision: native.hash(original) }), { message: "AGY_DELETE_RECOVERY_CONFLICT" });
    assert.equal((await rows(f.root)).length, 2);
  } finally { await f.close(); }
});
test("restart inventory preserves a recovery without a transcript and rejects a replaced native parent", enabled, async () => {
  const f = await fixture();
  try {
    const { ctx, failure } = await interrupted(f);
    await fs.rm(ctx.brain, { recursive: true });
    const inventory = await native.recoveryList({ home: f.home, env: {} });
    assert.equal(inventory.records[0].sessionId, id);
    const conversations = path.join(ctx.root, "conversations");
    await fs.rename(conversations, conversations + "-old"); await fs.mkdir(conversations);
    await assert.rejects(operations.restoreAgySession({ ...f.options, recoveryId: failure.recovery.id, recoveryRevision: failure.recovery.revision }), { message: "AGY_DELETE_PATH_CHANGED" });
    assert.equal((await native.recoveryList({ home: f.home, env: {} })).records.length, 1);
    assert.equal((await rows(f.root)).length, 2);
  } finally { await f.close(); }
});
test("a redirected shared SQLite leaf never grants recovery write authority", enabled, async () => {
  const f = await fixture();
  try {
    const { ctx, failure } = await interrupted(f), outside = path.join(f.home, "outside-summary.db");
    await fs.rm(ctx.brain, { recursive: true });
    await fs.rename(ctx.summaryFile, outside); const before = await fs.readFile(outside); await fs.symlink(outside, ctx.summaryFile);
    await assert.rejects(operations.restoreAgySession({ ...f.options, recoveryId: failure.recovery.id, recoveryRevision: failure.recovery.revision }), { message: "AGY_DELETE_PATH_CHANGED" });
    assert.deepEqual(await fs.readFile(outside), before);
    await assert.rejects(fs.stat(ctx.source), { code: "ENOENT" });
  } finally { await f.close(); }
});
test("batch outcomes isolate a later stale AGY confirmation after a shared index changes", enabled, async () => {
  const f = await fixture();
  try {
    const sibling = { ...f.options, sessionId: other, sourcePath: f.options.sourcePath.replaceAll(id, other) };
    const first = await operations.previewDelete(f.options), second = await operations.previewDelete(sibling);
    const outcomes = await operations.deleteSessions([{ ...f.options, revision: first.revision }, { ...sibling, revision: second.revision }]);
    assert.equal(outcomes[0].ok, true); assert.equal(outcomes[1].ok, false); assert.equal(outcomes[1].error, "AGY_DELETE_CHANGED");
    assert.ok((await fs.stat(sibling.sourcePath)).isFile()); assert.equal((await rows(f.root))[0].conversation_id, other);
    const refreshed = await operations.previewDelete(sibling); await operations.deleteSession({ ...sibling, revision: refreshed.revision });
    assert.deepEqual(await rows(f.root), []);
  } finally { await f.close(); }
});
