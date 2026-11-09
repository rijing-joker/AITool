"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const { DatabaseSync } = require("node:sqlite");
test("Antigravity Insiders preserves same-ID conversations and chooses the first local workspace", async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-1108-agy-")); t.after(() => fs.rm(home, { recursive: true, force: true }));
  for (const channel of ["antigravity", "antigravity-insiders"]) {
    const dir = path.join(home, ".gemini", channel), file = path.join(dir, "brain", "same-id", ".system_generated", "logs", "transcript_full.jsonl");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify({ type: "USER_INPUT", step_index: 0, text: "Synthetic source", created_at_ms: Date.now() }) + "\n");
    const db = new DatabaseSync(path.join(dir, "conversation_summaries.db"));
    db.exec("CREATE TABLE conversation_summaries(conversation_id TEXT,title TEXT,preview TEXT,workspace_uris TEXT,last_modified_time TEXT)");
    db.prepare("INSERT INTO conversation_summaries VALUES(?,?,?,?,?)").run("same-id", `Synthetic ${channel}`, "Native preview", JSON.stringify(["https://remote.invalid/project", "file:///tmp/local-project"]), new Date().toISOString()); db.close();
  }
  const sessions = await require("../src/lib/sessions").listSessions({ app: "agy", home, env: { HOME: home } });
  assert.equal(sessions.length, 2); assert.deepEqual(sessions.map(row => row.sessionId).sort(), ["insiders-same-id", "same-id"]);
  assert.ok(sessions.every(row => row.projectDir === "/tmp/local-project"));
  assert.equal(sessions.find(row => row.sessionId === "insiders-same-id").resumeCommand, null);
});
