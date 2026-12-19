"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const sessions = require("../src/lib/sessions");
const operations = require("../src/lib/session-operations");
const { readImage } = require("../src/lib/session-images");
const { createManager } = require("../src/lib/session-search");
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9ZkAAAAASUVORK5CYII=";
async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-parity-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const write = async (relative, rows) => { const file = path.join(home, relative); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, Array.isArray(rows) ? rows.map(row => JSON.stringify(row)).join("\n") + "\n" : rows); return file; };
  return { home, env: { HOME: home }, write };
}
function claude(id, content) { return { sessionId: id, type: "user", cwd: "/fixture/project", message: { role: "user", content } }; }

test("ordered blocks retain native IDs, mixed content order and complete versioned text", async t => {
  const { home, write } = await fixture(t);
  const tail = "x".repeat(150000) + "BODYTAIL";
  const sourcePath = await write(".claude/projects/p/s.jsonl", [claude("s", "Question"), {
    sessionId: "s", uuid: "native-row", type: "assistant", message: { role: "assistant", id: "native-message", content: [
      { type: "text", text: "First" }, { type: "tool_use", id: "call", name: "Read", input: { file_path: "src/file.js" } },
      { type: "text", text: "After the call" }, { type: "thinking", thinking: tail },
    ] },
  }]);
  const data = await sessions.readSession({ app: "claude", home, sourcePath, format: "blocks", preview: true });
  assert.equal(data.schemaVersion, 2);
  assert.equal(data.messages[1].id, "native-row");
  assert.deepEqual(data.messages[1].blocks.map(block => block.type), ["text", "tool_call", "text", "thinking"]);
  const reference = data.messages[1].blocks[3].textRef;
  const page = await sessions.readSessionContent({ app: "claude", home, sourcePath, revision: data.revision, ref: reference.id, offset: 128 * 1024 });
  assert.ok(page.content.endsWith("BODYTAIL"));
  await write(".claude/projects/p/s.jsonl", [claude("s", "Changed")]);
  await assert.rejects(sessions.readSessionContent({ app: "claude", home, sourcePath, revision: data.revision, ref: reference.id }), /changed/i);
});

test("Codex uses native turn IDs and retains model changes and interrupted events", async t => {
  const { home, write } = await fixture(t);
  const sourcePath = await write(".codex/sessions/native.jsonl", [
    { type: "session_meta", payload: { id: "native", cwd: "/project" } },
    { type: "turn_context", payload: { turn_id: "native-1", model: "model-one" } },
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Question" }] } },
    { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Reply" }] } },
    { type: "turn_context", payload: { turn_id: "native-2", model: "model-two" } },
    { type: "event_msg", payload: { type: "turn_aborted", turn_id: "native-2" } },
  ]);
  const data = await sessions.readSession({ app: "codex", sourcePath, home, format: "blocks" });
  assert.equal(data.messages[0].turnId, "native-1");
  assert.deepEqual(data.messages.flatMap(row => row.blocks.filter(block => block.type === "event").map(block => block.kind)), ["model_switch", "aborted"]);
});

test("Codex state DB distinct titles override the session index without reading prompt blobs", async t => {
  const { home, write } = await fixture(t);
  await write(".codex/sessions/title.jsonl", [{ type: "session_meta", payload: { id: "title" } }, { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Original question" }] } }]);
  await write(".codex/session_index.jsonl", [{ id: "title", thread_name: "Index title" }]);
  const db = new DatabaseSync(path.join(home, ".codex/state_5.sqlite"));
  db.exec("CREATE TABLE threads(id TEXT PRIMARY KEY,title TEXT,first_user_message TEXT)");
  db.prepare("INSERT INTO threads VALUES(?,?,?)").run("title", "Renamed native title", "Original question"); db.close();
  assert.equal((await sessions.listSessions({ app: "codex", home }))[0].title, "Renamed native title");
});

test("Codex state DB under .codex/sqlite is read between the root DB and an explicit sqlite_home", async t => {
  const { home, write } = await fixture(t);
  await write(".codex/sessions/title.jsonl", [{ type: "session_meta", payload: { id: "title" } }, { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Original question" }] } }]);
  await write(".codex/session_index.jsonl", [{ id: "title", thread_name: "Index title" }]);
  const stateDb = async (relative, title) => {
    const file = path.join(home, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec("CREATE TABLE threads(id TEXT PRIMARY KEY,title TEXT,first_user_message TEXT)");
    db.prepare("INSERT INTO threads VALUES(?,?,?)").run("title", title, "Original question"); db.close();
  };
  const title = async (env = {}) => (await sessions.listSessions({ app: "codex", home, env: { HOME: home, ...env } }))[0].title;
  // Codex Desktop keeps the state DB here without setting sqlite_home.
  await stateDb(".codex/sqlite/state_5.sqlite", "Subdirectory native title");
  assert.equal(await title(), "Subdirectory native title");
  // Titles merge in order, so the subdirectory's DB is read after the root's.
  await stateDb(".codex/state_5.sqlite", "Root native title");
  assert.equal(await title(), "Subdirectory native title");
  // An explicitly configured sqlite_home is read last, from config or environment.
  await stateDb("elsewhere/state_5.sqlite", "Explicit native title");
  await write(".codex/config.toml", `sqlite_home = "${path.join(home, "elsewhere")}"\n`);
  assert.equal(await title(), "Explicit native title");
  await fs.rm(path.join(home, ".codex/config.toml"));
  assert.equal(await title(), "Subdirectory native title");
  assert.equal(await title({ CODEX_SQLITE_HOME: path.join(home, "elsewhere") }), "Explicit native title");
});

test("Codex sqlite/ state DB stays clamped to its directory", async t => {
  const { home, write } = await fixture(t);
  await write(".codex/sessions/title.jsonl", [{ type: "session_meta", payload: { id: "title" } }, { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Original question" }] } }]);
  await write(".codex/session_index.jsonl", [{ id: "title", thread_name: "Index title" }]);
  const outside = path.join(home, "outside", "state_5.sqlite");
  await fs.mkdir(path.dirname(outside), { recursive: true });
  const db = new DatabaseSync(outside);
  db.exec("CREATE TABLE threads(id TEXT PRIMARY KEY,title TEXT,first_user_message TEXT)");
  db.prepare("INSERT INTO threads VALUES(?,?,?)").run("title", "Outside title", "Original question"); db.close();
  await fs.mkdir(path.join(home, ".codex/sqlite"), { recursive: true });
  await fs.symlink(outside, path.join(home, ".codex/sqlite/state_5.sqlite"));
  assert.equal((await sessions.listSessions({ app: "codex", home }))[0].title, "Index title");
});

test("OpenClaw lists indexed display names, parses tools and removes only the selected index entries", async t => {
  const { home, write } = await fixture(t);
  const sourcePath = await write(".openclaw/agents/main/sessions/thread.jsonl", [
    { type: "session", id: "thread", cwd: "/project" },
    { type: "message", message: { role: "user", content: [{ type: "text", text: "Question\n[message_id: internal]" }] } },
    { type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: "call", name: "read", arguments: { path: "a.js" } }] } },
    { type: "message", message: { role: "toolResult", toolCallId: "call", content: [{ type: "text", text: "source" }] } },
  ]);
  const index = await write(".openclaw/agents/main/sessions/sessions.json", JSON.stringify({ selected: { sessionId: "thread", displayName: "Named thread" }, other: { sessionId: "other", displayName: "Keep" } }));
  const rows = await sessions.listSessions({ app: "openclaw", home }); assert.equal(rows[0].title, "Named thread"); assert.equal(rows[0].resumeCommand, null);
  const data = await sessions.readSession({ app: "openclaw", home, sourcePath, format: "blocks" });
  assert.equal(data.messages[0].content, "Question"); assert.ok(data.messages.some(row => row.blocks.some(block => block.type === "tool_result")));
  const options = { app: "openclaw", home, sourcePath, sessionId: "thread" }, preview = await operations.previewDelete(options);
  await operations.deleteSession({ ...options, revision: preview.revision });
  assert.deepEqual(JSON.parse(await fs.readFile(index, "utf8")), { other: { sessionId: "other", displayName: "Keep" } });
  await assert.rejects(fs.access(sourcePath));
});

test("Copilot uses workspace metadata and excludes child-agent messages and intent tools", async t => {
  const { home, write } = await fixture(t);
  const sourcePath = await write(".copilot/session-state/copilot-thread/events.jsonl", [
    { type: "session.start", data: { sessionId: "copilot-thread", context: { cwd: "/old" } } },
    { type: "user.message", data: { content: "Question" } },
    { type: "user.message", data: { parentToolCallId: "child", content: "Hidden child" } },
    { type: "assistant.message", data: { messageId: "reply", content: "Reply", reasoningText: "Thinking", toolRequests: [{ toolCallId: "intent", name: "report_intent" }, { toolCallId: "cmd", name: "bash", arguments: { command: "false" } }] } },
    { type: "tool.execution_complete", data: { toolCallId: "cmd", success: false, error: { message: "Command failed" } } },
  ]);
  await write(".copilot/session-state/copilot-thread/workspace.yaml", "id: copilot-thread\ncwd: /project\nname: Named Copilot session\n");
  const rows = await sessions.listSessions({ app: "copilot", home }); assert.equal(rows[0].title, "Named Copilot session"); assert.equal(rows[0].projectDir, "/project");
  const data = await sessions.readSession({ app: "copilot", home, sourcePath, format: "blocks" });
  assert.ok(!JSON.stringify(data).includes("Hidden child")); assert.ok(!JSON.stringify(data).includes("report_intent"));
  assert.equal(data.messages.at(-1).blocks[0].result.status, "failed");
  await assert.rejects(operations.previewDelete({ app: "copilot", home, sourcePath, sessionId: "copilot-thread" }), /native copilot/);
});

test("deletion requires confirmed identity and revision and leaves other sessions intact", async t => {
  const { home, write } = await fixture(t);
  const sourcePath = await write(".claude/projects/p/selected.jsonl", [claude("selected", "Selected")]);
  const other = await write(".claude/projects/p/other.jsonl", [claude("other", "Other")]);
  const options = { app: "claude", home, sourcePath, sessionId: "selected" };
  await assert.rejects(operations.deleteSession(options), /Confirm deletion/);
  await assert.rejects(operations.previewDelete({ ...options, sessionId: "wrong" }), /unavailable/);
  const preview = await operations.previewDelete(options);
  await fs.appendFile(sourcePath, JSON.stringify(claude("selected", "Changed")) + "\n");
  await assert.rejects(operations.deleteSession({ ...options, revision: preview.revision }), /changed/i);
  const fresh = await operations.previewDelete(options);
  await operations.deleteSession({ ...options, revision: fresh.revision });
  await assert.rejects(fs.access(sourcePath)); await fs.access(other);
});

test("Hermes SQLite deletion uses a transaction and removes only the selected native key", async t => {
  const { home } = await fixture(t); await fs.mkdir(path.join(home, ".hermes"));
  const file = path.join(home, ".hermes/state.db"), db = new DatabaseSync(file);
  db.exec("CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,cwd TEXT,started_at INTEGER); CREATE TABLE messages(id INTEGER PRIMARY KEY,session_id TEXT REFERENCES sessions(id),role TEXT,content TEXT,timestamp INTEGER)");
  db.exec("INSERT INTO sessions VALUES('selected','Selected','/p',1),('other','Other','/p',1); INSERT INTO messages VALUES(1,'selected','user','Selected',1),(2,'other','user','Other',1)"); db.close();
  const sourcePath = `sqlite:${file}#selected`, options = { app: "hermes", home, sourcePath, sessionId: "selected" };
  const preview = await operations.previewDelete(options); await operations.deleteSession({ ...options, revision: preview.revision });
  const check = new DatabaseSync(file, { readOnly: true });
  assert.deepEqual(check.prepare("SELECT id FROM sessions").all().map(row => row.id), ["other"]); assert.equal(check.prepare("SELECT count(*) AS n FROM messages").get().n, 1); check.close();
});

test("image references are paged out of transcripts and local images cannot escape allowed directories", async t => {
  const { home, write } = await fixture(t);
  const sourcePath = await write(".claude/projects/p/image.jsonl", [claude("image", [{ type: "image", source: { type: "base64", media_type: "image/png", data: PNG } }])]);
  const data = await sessions.readSession({ app: "claude", home, sourcePath, preview: true, format: "blocks" });
  const image = data.messages[0].blocks[0].image;
  assert.equal(image.dataUrl, undefined);
  const bytes = await readImage({ app: "claude", home, sourcePath, revision: data.revision, ref: image.imageRef.id });
  assert.equal(bytes.mediaType, "image/png"); assert.equal(bytes.bytes.length, Buffer.from(PNG, "base64").length);
  const forbidden = await write("private.png", Buffer.from(PNG, "base64"));
  await assert.rejects(readImage({ app: "claude", home, sourcePath, revision: data.revision, imagePath: forbidden }), /outside/);
});

test("full-message FTS finds tails and three independently addressable message snippets", async t => {
  const { home, env, write } = await fixture(t);
  await write(".claude/projects/p/search.jsonl", [claude("search", "prefix ".repeat(15000) + "NEEDLE tail"), { type: "assistant", message: { role: "assistant", content: "Second NEEDLE" } }, claude("search", "Third NEEDLE")]);
  const manager = createManager({ home, env }); t.after(() => manager.cancel());
  await manager.configure(true, (await manager.status()).revision);
  for (let i=0; i<200 && (await manager.status()).running; i++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal((await manager.status()).error, undefined);
  const result = await manager.search("NEEDLE", ["claude"]);
  assert.equal(result.hits.length, 1); assert.equal(result.hits[0].snippets.length, 3); assert.ok(result.hits[0].snippets[0].offset > 20000);
  await manager.forget("claude", result.hits[0].sourcePath); assert.equal((await manager.search("NEEDLE", ["claude"])).hits.length, 0);
  await manager.configure(false, (await manager.status()).revision);
});

test("session API mutations authenticate first and never accept client home/environment overrides", async t => {
  const api = require("../src/lib/cli-sessions-api");
  let received, bodyReads = 0;
  t.mock.method(operations, "launch", async options => { received = options; return { launched: true }; });
  const req = { method: "POST" }, res = {}, url = new URL("http://localhost/api/cli-sessions/launch");
  const replies = [], context = { json: (_res, body, status) => replies.push({ body, status }), isAuthorizedLocalMutation: () => false, readJsonBody: async () => { bodyReads++; return { app: "claude", sessionId: "s", sourcePath: "/fixture/s", home: "/outside", env: { HOME: "/outside" } }; } };
  await api.handle(req, res, url, context); assert.equal(replies[0].status, 401); assert.equal(bodyReads, 0);
  context.isAuthorizedLocalMutation = () => true;
  await api.handle(req, res, url, context);
  assert.deepEqual(received, { app: "claude", sessionId: "s", sourcePath: "/fixture/s", revision: undefined });
});

test("NDJSON sends its header only after parsing and finishes a contiguous message sequence", async t => {
  const api = require("../src/lib/cli-sessions-api");
  let parsed = false, ended = false;
  t.mock.method(sessions, "readSession", async () => { parsed = true; return { revision: "v1", messages: Array.from({ length: 70 }, (_, index) => ({ role: "user", content: `Question ${index}` })), usage: null }; });
  const chunks = [], res = { writeHead() { assert.equal(parsed, true); }, write(value) { chunks.push(JSON.parse(value)); return true; }, end() { ended = true; } };
  await api.handle({ method: "GET" }, res, new URL("http://localhost/api/cli-sessions/stream?app=claude&path=/fixture"), {});
  assert.equal(chunks[0].type, "header"); assert.deepEqual(chunks.filter(chunk => chunk.type === "messages").map(chunk => chunk.start), [0,32,64]); assert.equal(chunks.at(-1).type, "done"); assert.equal(ended, true);
});

test("lazy v2 patches retain outcomes and command targets before their bodies load", async t => {
  const { home, write } = await fixture(t);
  const body = "*** Begin Patch\n*** Add File: file.js\n" + "+line\n".repeat(1000) + "*** End Patch";
  const sourcePath = await write(".codex/sessions/patch.jsonl", [
    { type: "session_meta", payload: { id: "patch" } },
    { type: "response_item", payload: { type: "custom_tool_call", name: "apply_patch", call_id: "patch", input: body } },
    { type: "response_item", payload: { type: "custom_tool_call_output", call_id: "patch", output: "Error: patch rejected" } },
  ]);
  const data = await sessions.readSession({ app: "codex", home, sourcePath, format: "blocks", preview: true });
  const call = data.messages[0].blocks[0].call;
  assert.ok(call.patchRef); assert.equal(call.patch.status, "failed"); assert.equal(call.patch.body, undefined); assert.equal(call.patch.files[0].path, "file.js");
});

test("OMP deletion also removes owned subagent artifacts without touching other sessions", async t => {
  const { home, write } = await fixture(t);
  const sourcePath = await write(".omp/agent/sessions/p/main.jsonl", [{ type: "session", id: "main", version: 2 }, { type: "message", id: "message", message: { role: "user", content: "Question" } }]);
  const child = await write(".omp/agent/sessions/p/main/child.jsonl", [{ type: "session", id: "child" }]);
  const other = await write(".omp/agent/sessions/p/other.jsonl", [{ type: "session", id: "other", version: 2 }, { type: "message", message: { role: "user", content: "Other" } }]);
  const options = { app: "omp", home, sourcePath, sessionId: "main" }, preview = await operations.previewDelete(options);
  await operations.deleteSession({ ...options, revision: preview.revision }); await assert.rejects(fs.access(child)); await fs.access(other);
});

test("terminal adapters preserve native argv/cwd and keep credentials out of terminal arguments", async t => {
  const { home, write } = await fixture(t);
  const cwd = path.join(home, "project with spaces"); await fs.mkdir(cwd);
  const sourcePath = await write(".claude/projects/p/resume.jsonl", [{ ...claude("resume", "Question"), cwd }]);
  const { EventEmitter } = require("node:events");
  for (const platform of ["linux", "darwin", "win32"]) {
    const calls = []; let captured;
    const spawn = (binary, args, options) => { calls.push({ binary, args, options }); const child = new EventEmitter(); child.unref = () => {}; queueMicrotask(() => child.emit("spawn")); return child; };
    await operations.launch({ app: "claude", sessionId: "resume", sourcePath, home }, {
      platform, resolve: async name => `/fixture/${name}`, spawn,
      settings: { preferredTerminal: "auto", terminals: [{ id: platform === "darwin" ? "terminal" : platform === "win32" ? "wt" : "x-terminal-emulator" }] },
      broker: async (binary, args, env, directory) => { captured = { binary, args, env, directory }; return { socket: "/fixture/socket", script: "/fixture/launch.command", close: async () => {} }; },
    });
    assert.equal(calls.length, 1);
    if (platform === "win32") { assert.ok(calls[0].args.includes(cwd)); assert.ok(Buffer.from(calls[0].args.at(-1), "base64").toString("utf16le").includes("'--resume' 'resume'")); assert.equal(calls[0].options.env.CLAUDE_CONFIG_DIR, path.join(home, ".claude")); }
    else { assert.deepEqual(captured.args, ["--resume", "resume"]); assert.equal(captured.directory, cwd); assert.equal(captured.env.CLAUDE_CONFIG_DIR, path.join(home, ".claude")); assert.ok(!calls[0].args.includes("--resume"), "terminal sees only the private broker, not client credentials"); }
  }
});

test("stream backpressure releases response listeners after every batch", async t => {
  const api = require("../src/lib/cli-sessions-api"), { EventEmitter } = require("node:events");
  t.mock.method(sessions, "readSession", async () => ({ revision: "v1", usage: null, messages: Array.from({ length: 400 }, (_, index) => ({ role: "user", content: `Question ${index}` })) }));
  const res = new EventEmitter(); let writes = 0;
  res.writeHead = () => {}; res.end = () => {};
  res.write = () => { writes++; queueMicrotask(() => res.emit("drain")); return false; };
  await api.handle({ method: "GET" }, res, new URL("http://localhost/api/cli-sessions/stream?path=/fixture"), {});
  assert.ok(writes > 10); assert.equal(res.listenerCount("close"), 0); assert.equal(res.listenerCount("drain"), 0); assert.equal(res.listenerCount("error"), 0);
});
