"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), os = require("node:os"), fs = require("node:fs/promises"), path = require("node:path");
const adapters = require("../src/lib/provider-switch/command-adapters"), files = require("../src/lib/provider-switch/command-files"), env = require("../src/lib/provider-switch/config-environments");
const row = { name: "team/review", description: "Review a change", prompt: "Review $1 with $2 and all $ARGUMENTS.", apps: ["claude", "pi"] };
test("native positional/all-argument conventions round-trip without giving unsupported clients positional placeholders", () => {
  assert.match(adapters.render(row, "claude"), /\$ARGUMENTS\[0\].*\$ARGUMENTS\[1\]/);
  assert.match(adapters.render(row, "pi"), /\$1 with \$2/);
  const parsed = adapters.parse(adapters.render(row, "claude"), "claude"); assert.equal(parsed.prompt, row.prompt);
  assert.equal(adapters.parse("---\ndescription: native\n---\n$0 $1 $ARGUMENTS[3] \\$2 \\$0", "claude").prompt, "$1 $2 $4 \\$2 $0");
  assert.equal(adapters.parse("---\ndescription: native\n---\n$@ $1 ${@:2}", "pi").prompt, "$ARGUMENTS $1 ${@:2}");
  for (const app of ["gemini", "qwen", "droid"]) assert.throws(() => adapters.render(row, app), /POSITIONAL_UNSUPPORTED/);
  assert.throws(() => adapters.target("pi", "nested/review"), /NAMESPACE_UNSUPPORTED/);
  assert.throws(() => adapters.adapter("codex"), /NATIVE_UNSUPPORTED/);
  assert.throws(() => adapters.target("claude", "../escape"), /INVALID_NAME/);
  assert.throws(() => adapters.target("pi", "parent//child"), /INVALID_NAME/);
});
test("Pi defaults, slicing, zero and unescaped substitution retain native behavior but refuse lossy cross-client projection", () => {
  for (const body of ["${1:-fallback}", "${ARGUMENTS:-all}", "${@:-all}", "${@:2:3}", "$0", "\\$1"]) {
    const imported = { name: "native", apps: [], ...adapters.parse(body, "pi") };
    assert.equal(adapters.render(imported, "pi"), body);
    assert.match(adapters.render({ ...imported, description: "Edited description" }, "pi"), new RegExp(body.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.throws(() => adapters.render(imported, "claude"), /ARGUMENTS_UNSUPPORTED/);
    assert.throws(() => adapters.render({ ...row, prompt: body }, "pi"), /ARGUMENTS_UNSUPPORTED/);
  }
  const native = { name: "native", apps: [], ...adapters.parse("$1 then $2", "opencode") };
  assert.equal(adapters.render(native, "opencode"), "$1 then $2");
  assert.throws(() => adapters.render(native, "pi"), /POSITIONAL_REMAINDER_UNSUPPORTED/);
  assert.throws(() => adapters.render(row, "opencode"), /POSITIONAL_REMAINDER_UNSUPPORTED/);
  assert.throws(() => adapters.target("gemini", "x".repeat(51)), /NATIVE_NAME_LIMIT/);
  for (const body of ['prompt = "Read @{file}"', 'prompt = "Read !{command}"']) {
    const native = { name: "native", apps: [], ...adapters.parse(body, "gemini") };
    assert.equal(adapters.render(native, "gemini"), body); assert.throws(() => adapters.render(native, "pi"), /INTERPOLATION_UNSUPPORTED/);
  }
  const model = { name: "native", apps: [], ...adapters.parse("---\nmodel: client-specific-model\n---\nRead $ARGUMENTS", "claude") };
  assert.throws(() => adapters.render(model, "pi"), /FIELDS_UNSUPPORTED/);
});
test("unchanged native files are byte-preserved and edits retain unknown Markdown frontmatter and TOML fields", () => {
  const raw = "---\r\ndescription: old\r\nunknown-options:\r\n  mode: exact\r\n  list: [one, two]\r\n# preserved note\r\n---\r\n\r\nReview $ARGUMENTS[0]\r\n";
  const native = { name: "nested/review", apps: [], ...adapters.parse(raw, "claude") };
  assert.equal(adapters.render(native, "claude"), raw);
  const edited = adapters.render({ ...native, description: "changed", prompt: "New $1" }, "claude"); assert.match(edited, /unknown-options:/); assert.match(edited, /# preserved note/); assert.match(edited, /description: changed/);
  const toml = 'description = "native"\nprompt = "Read {{args}}"\nunknown = ["keep", "all"]\n';
  const imported = { name: "read", apps: [], ...adapters.parse(toml, "gemini") }; assert.equal(imported.prompt, "Read $ARGUMENTS"); assert.equal(adapters.render(imported, "gemini"), toml);
  assert.deepEqual(require("smol-toml").parse(adapters.render({ ...imported, prompt: "Updated $ARGUMENTS" }, "gemini")).unknown, ["keep", "all"]);
  assert.match(adapters.render(imported, "pi"), /unknown:/); assert.doesNotMatch(adapters.render(imported, "pi"), /prompt:/);
  assert.throws(() => adapters.parse("---\ndescription: a\ndescription: b\n---\nbody", "claude"), /NATIVE_FORMAT/);
});
test("selected configuration roots scope native commands and unsupported home-only adapters stay unavailable", () => {
  env.run({ claude: "/tmp/native-claude", pi: "/tmp/native-pi" }, () => {
    assert.equal(adapters.target("claude", "namespace/review").path, "/tmp/native-claude/commands/namespace/review.md");
    assert.equal(adapters.target("pi", "review").path, "/tmp/native-pi/prompts/review.md");
    assert.equal(adapters.catalog().find(app => app.app === "qwen").supported, false);
    assert.equal(adapters.parse("Read {{args}}", "qwen").prompt, "Read $ARGUMENTS");
  });
});
test("native reads reject symlinks, special files, oversized content and path escapes before touching content", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-command-adapter-")); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const native = path.join(root, "commands"); await fs.mkdir(native); const target = path.join(native, "command.md"); await fs.writeFile(target, "Native body");
  assert.equal((await files.read(target, native)).content, "Native body"); await fs.symlink(target, path.join(native, "link.md"));
  const bom = "\uFEFF---\r\ndescription: BOM\r\n---\r\nBody\r\n"; await fs.writeFile(target, bom);
  const decoded = await files.read(target, native); assert.equal(decoded.content, bom); assert.equal(decoded.hash, adapters.hash(bom));
  assert.equal(adapters.render({ name: "bom", apps: [], ...adapters.parse(decoded.content, "claude") }, "claude"), bom);
  await assert.rejects(files.read(path.join(native, "link.md"), native), /SYMLINK/); await assert.rejects(files.read(path.join(root, "outside.md"), native), /PATH_ESCAPE/);
  await fs.writeFile(target, "x".repeat(100001)); await assert.rejects(files.read(target, native), /FILE_UNAVAILABLE/);
});
