"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("proxy check-config is read-only, returns the native verdict and omits private fields", { skip: process.platform === "win32" }, (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "check-config-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const root = path.join(home, ".aitool", "proxy");
  const bin = path.join(root, "bin", "cli-proxy-api");
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  const run = (mode) => spawnSync(process.execPath, [path.resolve(__dirname, "../bin/tracker.js"), "proxy", "check-config"],
    { env: { ...process.env, HOME: home, TEST_VERDICT: mode }, encoding: "utf8", timeout: 15000 });
  fs.writeFileSync(bin, `#!/usr/bin/env node
    const [flag, config, file] = process.argv.slice(2);
    if (flag !== "-check-config" || config !== "-config" || file !== ${JSON.stringify(path.join(root, "config.yaml"))}) process.exit(2);
    const valid = process.env.TEST_VERDICT === "valid";
    if (process.env.TEST_VERDICT === "old") { console.error("private"); process.exit(2); }
    const issue = { stage: "load", code: "config_read_failed", message: "private", field: "private" };
    console.log(JSON.stringify({ valid, errors: valid ? [] : [issue], warnings: [issue], summary: { host: "private" } }));
    process.exitCode = valid ? 0 : 1;
  `, { mode: 0o700 });
  for (const mode of ["valid", "invalid", "old"]) {
    const result = run(mode);
    assert.equal(result.status, mode === "valid" ? 0 : 1, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /private(?:$|["\s])/m);
    if (mode === "old") assert.match(result.stderr, /8\.1\.34/);
    else {
      const diagnostic = { stage: "load", code: "config_read_failed" };
      assert.deepEqual(JSON.parse(result.stdout), {
        valid: mode === "valid", errors: mode === "valid" ? [] : [diagnostic], warnings: [diagnostic],
      });
    }
    assert.deepEqual(fs.readdirSync(root), ["bin"]);
  }
});
