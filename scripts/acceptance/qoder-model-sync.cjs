"use strict";

// Two real source-scoped CLI syncs per Qoder install, in a temporary home.
// A child preload replaces os.homedir without changing the shell's HOME.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parseQoderNewIncremental } = require("../../src/lib/rollout");

(async () => {
  const repo = path.resolve(__dirname, "../.."), home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-qoder-sync-"));
  const trackerDir = path.join(home, ".tokentracker", "tracker"), queuePath = path.join(trackerDir, "queue.jsonl");
  const cursors = { acceptanceSentinel: { keep: true } }, at = "2026-11-17T08:01:00Z";
  const prefix = JSON.stringify({ source: "fixture-other", model: "sentinel", hour_start: at, total_tokens: 9 }) + "\n";
  const preload = path.join(home, "preload.cjs");
  await fs.mkdir(trackerDir, { recursive: true });
  await fs.writeFile(queuePath, prefix);
  await fs.writeFile(preload, `require("node:os").homedir = () => ${JSON.stringify(home)};\n`);
  const installs = [];
  try {
    for (const [sourceKey, cursorKey, directory] of [["qoder", "qoderNew", ".qoder"], ["qoder-cn", "qoderCnNew", ".qoder-cn"]]) {
      const projects = path.join(home, directory, "projects"), file = path.join(projects, "session.jsonl");
      await fs.mkdir(projects, { recursive: true });
      const row = { type: "assistant", sessionId: sourceKey, uuid: "m", timestamp: at, message: { id: "m", role: "assistant", model: "auto", usage: { input_tokens: 7, cache_read_input_tokens: 3, output_tokens: 2 } } };
      await fs.writeFile(file, JSON.stringify(row) + "\n");
      await parseQoderNewIncremental({ sessionFiles: [file], sourceKey, cursorKey, queuePath, cursors });
      const model = `${sourceKey}-actual`;
      await fs.writeFile(file, [JSON.stringify({ type: "runtime-config", sessionId: sourceKey, model, timestamp: "2026-11-17T08:00:00Z" }), JSON.stringify(row)].join("\n") + "\n");
      installs.push({ sourceKey, cursorKey, projects, model });
    }
    await fs.writeFile(path.join(trackerDir, "cursors.json"), JSON.stringify(cursors));
    const env = { PATH: process.env.PATH, LANG: "en_US.UTF-8", TZ: "UTC", QODER_PROJECTS_DIR: installs[0].projects, QODER_CN_PROJECTS_DIR: installs[1].projects };
    const run = source => {
      const result = spawnSync(process.execPath, ["--require", preload, "bin/tracker.js", "sync", "--source", source, "--auto", "--from-notify"], { cwd: repo, env, encoding: "utf8", timeout: 60000 });
      assert.equal(result.status, 0, result.stderr || result.stdout);
    };
    for (const install of installs) run(install.sourceKey);
    const first = await fs.readFile(queuePath), state = JSON.parse(await fs.readFile(path.join(trackerDir, "cursors.json"), "utf8"));
    assert.ok(first.toString().startsWith(prefix));
    const latest = new Map(first.toString().trim().split("\n").map(JSON.parse).map(row => [[row.source, row.model, row.hour_start].join("|"), row]));
    assert.equal([...latest.values()].reduce((n, row) => n + row.total_tokens, 0), 33);
    for (const install of installs) {
      assert.equal(state[install.cursorKey].messages[`jsonl:${install.sourceKey}|m`].model, install.model);
      assert.equal([...latest.values()].filter(row => row.source === install.sourceKey).reduce((n, row) => n + row.total_tokens, 0), 12);
    }
    for (const install of installs) run(install.sourceKey);
    const second = await fs.readFile(queuePath), nextState = JSON.parse(await fs.readFile(path.join(trackerDir, "cursors.json"), "utf8"));
    assert.deepEqual(second, first, "Second sync must append no duplicate or correction snapshots");
    assert.deepEqual(nextState.acceptanceSentinel, { keep: true });
    console.log(JSON.stringify({ totalTokens: 33, qoderTokens: 12, qoderCnTokens: 12, secondRunAppendedBytes: second.length - first.length, originalPrefixKept: true, automaticUpload: false }));
  } finally { await fs.rm(home, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
