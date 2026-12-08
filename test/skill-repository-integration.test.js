"use strict";
const { test, after } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "aitool-skill-forges-"));
process.env.HOME = home; process.env.USERPROFILE = home;
const manager = require("../src/lib/skills-manager"), repositories = require("../src/lib/skill-repository");
const originalFetch = global.fetch, SHA = "a".repeat(40), NEXT = "b".repeat(40);
let current = SHA, failFile = false, onRead = null;
const calls = [];
global.fetch = async (raw, init) => {
  const url = new URL(raw); calls.push({ url, init });
  if (url.pathname.includes("/commits/")) return new Response(JSON.stringify(url.pathname.includes("repository/") ? { id: current } : { sha: current }));
  if (url.pathname.endsWith("/repository/tree")) return new Response(JSON.stringify([{ path: "SKILL.md", type: "blob", id: current, mode: "100644" }, { path: "icon.png", type: "blob", id: current, mode: "100644" }]), { headers: { "x-next-page": "" } });
  if (url.pathname.includes("/git/trees/")) return new Response(JSON.stringify({ tree: [{ path: "SKILL.md", type: "blob", sha: current, mode: "100644" }, { path: "icon.png", type: "blob", sha: current, mode: "100644" }] }));
  if (onRead) { const fn = onRead; onRead = null; fn(); }
  if (failFile) return new Response("", { status: 503 });
  if (decodeURIComponent(url.pathname).endsWith("icon.png") || url.pathname.endsWith("icon.png/raw")) return new Response(Buffer.from([0, 255, 128]));
  return new Response(`---\nname: Shared review\ndescription: ${url.host}\n---\n\n${url.searchParams.get("ref") || url.pathname.split("/")[3]}\n`);
};
after(() => { global.fetch = originalFetch; fs.rmSync(home, { recursive: true, force: true }); });
const registryFile = path.join(home, ".tokentracker/skills/registry.json");
fs.mkdirSync(path.dirname(registryFile), { recursive: true }); fs.writeFileSync(registryFile, JSON.stringify({ repos: [], skills: [] }));
const readRegistry = () => JSON.parse(fs.readFileSync(registryFile));
const source = (forge, host = "forge.test:8443") => ({ forge, host, namespace: forge === "gitlab" ? "team/nested" : "o", repository: "review", ref: "release/x" });

test("legacy GitHub discovery and updates fall back to master while explicit main stays exact", async t => {
  const saved = readRegistry();
  const fetch = global.fetch;
  t.after(() => {
    global.fetch = fetch;
    fs.writeFileSync(registryFile, JSON.stringify(saved));
  });
  const legacy = { owner: "o", name: "legacy", branch: "main" };
  fs.writeFileSync(registryFile, JSON.stringify({ ...saved, repos: [legacy] }));
  manager.addRepo({ forge: "github", namespace: "o", repository: "explicit", ref: "main" });

  let commit = SHA;
  const urls = [];
  global.fetch = async raw => {
    const url = new URL(raw);
    urls.push(url);
    if (url.pathname.endsWith("/commits/main")) return new Response(null, { status: 404 });
    if (url.pathname.endsWith("/commits/master")) return Response.json({ sha: commit });
    if (url.pathname.includes("/git/trees/")) {
      return Response.json({ tree: [{ path: "SKILL.md", type: "blob", mode: "100644", sha: commit }] });
    }
    assert.equal(url.host, "raw.githubusercontent.com");
    assert.equal(url.pathname, `/o/legacy/${commit}/SKILL.md`);
    return new Response(`---\nname: Legacy\n---\n\n${commit}\n`);
  };

  const discovered = await manager.discoverSkills({ force: true });
  assert.equal(discovered.skills.length, 1);
  assert.equal(discovered.errors.length, 1);
  assert.equal(discovered.errors[0].source, "https://github.com/o/explicit");
  assert.equal(discovered.skills[0].repositorySource.ref, "master");
  assert.ok(urls.some(url => url.pathname === "/repos/o/legacy/commits/master"));
  assert.ok(!urls.some(url => url.pathname === "/repos/o/explicit/commits/master"));

  const installed = await manager.installSkill(discovered.skills[0], ["claude"]);
  const registry = readRegistry();
  const old = registry.skills.find(row => row.id === installed.id);
  delete old.repositorySource;
  delete old.repoForge;
  delete old.repoHost;
  old.repoBranch = "main";
  fs.writeFileSync(registryFile, JSON.stringify(registry));

  commit = NEXT;
  assert.equal((await manager.checkUpdates({ force: true })).updates[installed.id], true);
  assert.equal((await manager.updateSkills([installed.id])).updated, 1);
  const updated = readRegistry().skills.find(row => row.id === installed.id);
  assert.equal(updated.repositorySource.ref, "master");
  assert.equal(updated.repositorySource.commit, NEXT);
  assert.deepEqual(updated.targets, ["claude"]);
  assert.ok(urls.filter(url => url.pathname.includes("/git/trees/")).every(url => /\/[ab]{40}$/.test(url.pathname)));
});

test("actual manager discovery/install/update/restore preserve forge identity and old GitHub IDs", async () => {
  manager.addRepo({ owner: "o", name: "review", branch: "release/x" });
  manager.addRepo(source("gitea")); manager.addRepo(source("gitlab", "gitlab.test"));
  const discoveries = await manager.discoverSkills({ force: true }); assert.equal(discoveries.skills.length, 3); assert.deepEqual(discoveries.errors, []);
  const installed = [];
  for (const skill of discoveries.skills) installed.push(await manager.installSkill(skill, ["claude"]));
  assert.equal(new Set(installed.map(row => row.directory)).size, 3);
  assert.ok(installed.some(row => row.id === "o/review:."));
  for (const row of installed) {
    assert.equal(row.repositorySource.commit, SHA); assert.ok(row.readmeUrl.includes(SHA));
    assert.deepEqual(fs.readFileSync(path.join(home, ".tokentracker/skills/managed", row.directory, "icon.png")), Buffer.from([0, 255, 128]));
  }
  const gitea = installed.find(row => row.repoForge === "gitea");
  const registry = readRegistry(); registry.skills.find(row => row.id === gitea.id).note = "Keep this note"; fs.writeFileSync(registryFile, JSON.stringify(registry));
  current = NEXT;
  assert.equal((await manager.checkUpdates({ force: true })).updates[gitea.id], true);
  onRead = () => manager.setSkillTargets(gitea.id, ["codex"]);
  const result = await manager.updateSkills([gitea.id]); assert.equal(result.updated, 1);
  const updated = readRegistry().skills.find(row => row.id === gitea.id);
  assert.equal(updated.repositorySource.commit, NEXT); assert.equal(updated.note, "Keep this note"); assert.deepEqual(updated.targets, ["codex"]); assert.equal(updated.id, gitea.id);
  manager.uninstallSkill(gitea.id); manager.restoreSkill(gitea.id);
  const restored = readRegistry().skills.find(row => row.id === gitea.id); assert.equal(restored.repoHost, "forge.test:8443"); assert.deepEqual(restored.targets, ["codex"]);
  manager.removeRepo(source("gitea")); assert.equal(manager.listRepos().length, 2); assert.ok(manager.listRepos().some(row => row.host === "github.com"));
  assert.ok(calls.every(({ init }) => !init.headers.Authorization));
  assert.ok(calls.filter(({ url }) => url.pathname.includes("/git/trees/")).every(({ url }) => /\/[ab]{40}$/.test(url.pathname)));
});

test("failed updates and source changes during download keep the existing copy and registry", async () => {
  const row = readRegistry().skills.find(row => row.repoForge === "gitlab");
  const file = path.join(home, ".tokentracker/skills/managed", row.directory, "SKILL.md"), before = fs.readFileSync(file);
  failFile = true;
  assert.equal((await manager.updateSkills([row.id])).failed, 1);
  assert.deepEqual(fs.readFileSync(file), before); assert.equal(readRegistry().skills.find(s => s.id === row.id).repositorySource.commit, SHA);
  failFile = false;
  onRead = () => { const registry = readRegistry(); registry.skills.find(s => s.id === row.id).repositorySource.ref = "outside-change"; fs.writeFileSync(registryFile, JSON.stringify(registry)); };
  const conflict = await manager.updateSkills([row.id]); assert.equal(conflict.failed, 1); assert.match(conflict.results[0].error, /source changed/);
  assert.deepEqual(fs.readFileSync(file), before); assert.equal(readRegistry().skills.find(s => s.id === row.id).repositorySource.ref, "outside-change");
});

test("partial discovery failures include a retry reason and never poison the success cache", async () => {
  manager.addRepo(source("forgejo", "offline.test"));
  const underlying = global.fetch;
  global.fetch = (url, init) => new URL(url).host === "offline.test" ? Promise.resolve(new Response("", { status: 503 })) : underlying(url, init);
  try {
    const result = await manager.discoverSkills({ force: true }); assert.equal(result.errors.length, 1); assert.match(result.errors[0].error, /503/);
    const retry = await manager.discoverSkills(); assert.equal(retry.cached, false); assert.ok(retry.skills.length);
  } finally { global.fetch = underlying; }
});
