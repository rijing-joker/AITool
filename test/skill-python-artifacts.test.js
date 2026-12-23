"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const skills = require("../src/lib/skills-manager");
const files = require("../src/lib/skill-dependencies");

test("Python runtime output does not change Skill source identity, but source in a .pyc directory does", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "skill-artifacts-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "source"), dest = path.join(root, "copy");
  const tree = [];
  const write = name => {
    const file = path.join(source, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, name);
    tree.push({ type: "blob", path: "skill/" + name, sha: name });
  };
  write("SKILL.md");
  write("scripts/run.py");
  const fingerprint = () => [skills.hashDirectory(source), skills.sourceSignatureFromTree(tree, "skill"), files.inspect(source).sourceHash];
  const expected = fingerprint();
  for (const name of ["X.PYO", "scripts/x.pyc", "scripts/__pycache__/x", ".pytest_cache/v/cache", ".ruff_cache/x", ".mypy_cache/a"]) write(name);
  assert.deepEqual(fingerprint(), expected);
  assert.notEqual(skills.sourceSignatureFromTree(tree, "skill", { previous: true }), expected[1]);
  write("samples.pyc/example.json");
  for (const [i, hash] of fingerprint().entries()) assert.notEqual(hash, expected[i]);
  fs.cpSync(source, dest, { recursive: true, filter: files.copySourceEntry });
  assert.deepEqual(fs.readdirSync(dest).sort(), ["SKILL.md", "samples.pyc", "scripts"]);
  assert.deepEqual(fs.readdirSync(path.join(dest, "scripts")), ["run.py"]);
  assert.ok(fs.existsSync(path.join(dest, "samples.pyc/example.json")));
});
