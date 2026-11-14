"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const importer = require("../src/lib/provider-switch/role-import"), library = require("../src/lib/provider-switch/library-distribution");
const md = prompt => `---\nname: review-code\ndescription: Review code carefully\nmodel: vendor-model\ntools: [shell]\n---\n${prompt}\n`;
async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-role-import-"));
  t.after(() => fs.rm(home, { recursive: true, force: true })); t.mock.method(os, "homedir", () => home);
  const source = path.join(home, "source"); await fs.mkdir(source);
  await fs.writeFile(path.join(source, "role.md"), md("First prompt")); return { home, source };
}
const take = preview => importer.importSelection({ token: preview.token, selected: preview.candidates.map(row => row.path) });

test("local role imports stay in the library and update unchanged roles while preserving edits", async t => {
  const { home, source } = await fixture(t);
  let preview = await importer.probe({ source });
  assert.equal(preview.candidates[0].prompt, "First prompt");
  assert.deepEqual((await take(preview)).added, ["review-code"]);
  let row = (await library.readStore()).subagents[0];
  assert.deepEqual(row.apps, []); assert.equal(row.model, undefined); assert.equal(row.tools, undefined);
  await assert.rejects(fs.stat(path.join(home, ".claude/agents")), { code: "ENOENT" });
  assert.equal((await fs.stat(library.storeFile())).mode & 0o777, 0o600);
  assert.equal((await importer.probe({ source })).candidates[0].state, "have");
  await fs.writeFile(path.join(source, "role.md"), md("Updated prompt"));
  preview = await importer.probe({ source }); assert.equal(preview.candidates[0].state, "update");
  assert.deepEqual((await take(preview)).updated, ["review-code"]);
  const store = await library.readStore(); store.subagents[0].prompt = "My manual change";
  await fs.writeFile(library.storeFile(), JSON.stringify(store));
  preview = await importer.probe({ source }); assert.equal(preview.candidates[0].state, "edited");
  assert.deepEqual((await take(preview)).kept, ["review-code"]);
  assert.equal((await library.readStore()).subagents[0].prompt, "My manual change");
});

test("role previews reject source and registry changes, forged selections and reused tokens", async t => {
  const { source } = await fixture(t);
  let preview = await importer.probe({ source });
  await assert.rejects(importer.importSelection({ token: preview.token, selected: ["../private.md"] }), /Select/);
  await fs.writeFile(path.join(source, "role.md"), md("Changed after preview"));
  await assert.rejects(take(preview), error => error.status === 409);
  preview = await importer.probe({ source }); await take(preview);
  await assert.rejects(take(preview), error => error.status === 409);
  preview = await importer.probe({ source });
  const state = await library.readStore(); state.projects.push({ dir: "/fixture" }); await fs.writeFile(library.storeFile(), JSON.stringify(state));
  await assert.rejects(take(preview), error => error.status === 409);
});

test("role import skips skills and symlinks, reports duplicate names and avoids existing name collisions", async t => {
  const { home, source } = await fixture(t);
  await fs.mkdir(path.join(source, "nested")); await fs.writeFile(path.join(source, "nested/duplicate.md"), md("duplicate"));
  await fs.mkdir(path.join(source, "skill")); await fs.writeFile(path.join(source, "skill/SKILL.md"), md("skill"));
  await fs.writeFile(path.join(source, "skill/agent.md"), md("skill agent"));
  await fs.writeFile(path.join(home, "outside.md"), md("outside")); await fs.symlink(path.join(home, "outside.md"), path.join(source, "symlink.md"));
  await fs.mkdir(path.dirname(library.storeFile()), { recursive: true });
  await fs.writeFile(library.storeFile(), JSON.stringify({ subagents: [{ name: "review-code", description: "Mine", prompt: "Mine", apps: [], mcp: [], skills: [] }], projects: [], owned: {} }));
  const preview = await importer.probe({ source });
  assert.equal(preview.candidates.length, 1); assert.equal(preview.candidates[0].name, "review-code-2");
  assert.equal(preview.left[0].reason, "duplicate"); await take(preview);
  assert.equal((await library.readStore()).subagents[0].prompt, "Mine");
});

test("GitHub role reads are pinned to the reviewed commit and ignore symlink blobs", async t => {
  await fixture(t); const revision = "a".repeat(40), requests = [];
  const fetchImpl = async (url, options) => {
    requests.push(url); assert.equal(options.redirect, "error");
    if (url.endsWith("/repos/fixture/roles")) return new Response(JSON.stringify({ default_branch: "main" }));
    if (url.endsWith("/commits/main")) return new Response(JSON.stringify({ sha: revision }));
    if (url.includes("/git/trees/")) return new Response(JSON.stringify({ tree: [{ type: "blob", mode: "100644", path: "agents/review.md" }, { type: "blob", mode: "120000", path: "agents/link.md" }] }));
    assert.equal(url, `https://raw.githubusercontent.com/fixture/roles/${revision}/agents/review.md`);
    return new Response(md("Pinned remote prompt"));
  };
  const preview = await importer.probe({ source: "fixture/roles" }, { fetchImpl });
  assert.equal(preview.revision, revision); assert.equal(preview.candidates.length, 1);
  await take(preview); assert.equal(requests.length, 4);
  assert.throws(() => importer.repository("https://user:secret@github.com/fixture/roles"), /credentials/);
});
