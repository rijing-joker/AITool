"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const repo = require("../src/lib/skill-repository");
const SHA = "a".repeat(40), NEXT = "b".repeat(40);
const json = (data, headers) => new Response(JSON.stringify(data), { headers });

test("legacy GitHub identities survive and ports/forges isolate new identities", () => {
  const legacy = repo.normalizeRepository({ owner: "Owner", name: "skills", branch: "feature/slash" });
  assert.equal(repo.skillKey(legacy, "review"), "Owner/skills:review");
  assert.equal(legacy.ref, "feature/slash");
  const a = repo.normalizeRepository({ url: "https://forge.example:8443/Owner/skills", forge: "gitea" });
  const b = repo.normalizeRepository({ url: "https://forge.example/Owner/skills", forge: "gitea" });
  assert.notEqual(repo.identity(a), repo.identity(b));
  assert.notEqual(repo.identity(a), repo.identity(legacy));
});

test("URL parsing supports nested GitLab, known Codeberg and explicit self-host types", () => {
  const a = repo.normalizeRepository({ url: "https://gitlab.com/group/nested/skills/-/tree/feature/x/prompts", ref: "feature/x" });
  assert.equal(a.namespace, "group/nested"); assert.equal(a.directory, "prompts");
  assert.equal(repo.normalizeRepository("https://codeberg.org/user/skills").forge, "forgejo");
  assert.equal(repo.normalizeRepository({ url: "https://github.com/o/skills/blob/feature/x/review/SKILL.md", ref: "feature/x" }).directory, "review");
  assert.equal(repo.normalizeRepository({ url: "https://gitlab.com/group/skills/-/blob/main/SKILL.md", ref: "main" }).directory, ".");
  assert.throws(() => repo.normalizeRepository("https://gitlab.example/group/nested/skills"), /Select the hosting type/);
  assert.equal(repo.normalizeRepository({ url: "https://gitlab.example/group/nested/skills", forge: "gitlab" }).namespace, "group/nested");
  assert.throws(() => repo.normalizeRepository({ url: "https://github.com/owner/skills", forge: "gitlab" }), /does not match/);
});

test("URLs and direct fields reject credentials, unsafe paths, protocols and malformed hosts", () => {
  for (const url of ["http://github.com/o/r", "https://key@github.com/o/r", "https://github.com/o/r?token=x", "https://github.com/o/r#x", "https://github.com/o/r/../tree/main", "https://github.com/o/r/tree/%2e%2e", "https://github.com/o/r/tree/a%2fb"]) assert.throws(() => repo.normalizeRepository(url), undefined, url);
  for (const host of ["good.example/secret", "key@good.example", "good.example?x=1", "good.example\\bad"]) assert.throws(() => repo.normalizeRepository({ forge: "gitea", host, owner: "o", name: "r" }));
  assert.throws(() => repo.normalizeRepository({ owner: "o", name: "r", directory: "../x" }));
  assert.throws(() => repo.normalizeRepository({ owner: "o", name: "r", ref: "--exec" }));
});

test("longest valid slash ref is fixed before directory and marker reads", async () => {
  const calls = [];
  const operation = repo.createOperation({ transport: async url => {
    const u = new URL(url); calls.push(u);
    if (u.pathname.includes("/commits/")) return u.pathname.endsWith("feature%2Fx") ? json({ sha: SHA }) : new Response("", { status: 404 });
    if (u.pathname.includes("/git/trees/")) return json({ tree: [{ type: "blob", path: "skills/review/SKILL.md", sha: NEXT }, { type: "blob", path: "other/SKILL.md", sha: NEXT }] });
    assert.equal(u.pathname.split("/")[3], SHA); return new Response("# fixed");
  } });
  const snapshot = await operation.tree({ url: "https://github.com/o/r/tree/feature/x/skills" });
  assert.equal(snapshot.source.ref, "feature/x"); assert.equal(snapshot.source.directory, "skills");
  assert.equal(snapshot.tree.length, 1); assert.ok(calls.at(-1).pathname.endsWith(SHA));
  assert.equal((await operation.bytes(snapshot.source, snapshot.tree[0].path)).toString(), "# fixed");
  assert.ok(repo.docUrl(snapshot.source, snapshot.tree[0].path).includes(`/blob/${SHA}/`));
  await assert.rejects(operation.bytes(snapshot.source, "other/SKILL.md"), /outside/);
});

test("GitLab pagination stays on the same commit, includes binary files and forbids redirect credentials", async () => {
  const calls = [], binary = Buffer.from([0, 255, 128]);
  const operation = repo.createOperation({ transport: async (url, init) => {
    const u = new URL(url); calls.push(u); assert.equal(init.redirect, "error"); assert.equal(init.headers.Authorization, undefined);
    if (u.pathname.includes("repository/commits/")) return json({ id: SHA });
    if (u.pathname.endsWith("repository/tree")) {
      assert.equal(u.searchParams.get("ref"), SHA);
      return u.searchParams.get("page") === "1" ? json([{ type: "blob", path: "SKILL.md", id: NEXT }], { "x-next-page": "2" }) : json([{ type: "blob", path: "icon.png", id: NEXT }], { "x-next-page": "" });
    }
    assert.equal(u.searchParams.get("ref"), SHA); return new Response(binary);
  } });
  const snapshot = await operation.tree({ url: "https://gitlab.example/team/nested/skills", forge: "gitlab", ref: "release/a" });
  assert.equal(snapshot.tree.length, 2); assert.ok(calls[0].pathname.includes("team%2Fnested%2Fskills"));
  assert.deepEqual(await operation.bytes(snapshot.source, "icon.png"), binary);
});

test("Gitea and Forgejo read commit-scoped tree and raw content on their own origin", async () => {
  for (const forge of ["gitea", "forgejo"]) {
    const operation = repo.createOperation({ transport: async url => {
      const u = new URL(url); assert.equal(u.host, "forge.example:8443");
      if (u.pathname.includes("/commits/")) { assert.ok(u.pathname.includes("/git/commits/")); return json({ sha: SHA }); }
      if (u.pathname.includes("/git/trees/")) { assert.ok(u.pathname.endsWith(SHA)); return json({ tree: [{ type: "blob", path: "SKILL.md", sha: NEXT }] }); }
      assert.equal(u.searchParams.get("ref"), SHA); return new Response("---\nname: root\n---\n");
    } });
    const snapshot = await operation.tree({ url: "https://forge.example:8443/o/skills", forge, ref: "release/v2" });
    assert.match((await operation.bytes(snapshot.source, "SKILL.md")).toString(), /root/);
  }
});

test("incomplete, duplicate, unsafe, over-cap trees and endless pagination fail closed", async () => {
  for (const treeData of [{ tree: [], truncated: true }, { tree: [{ path: "../x" }] }, { tree: [{ path: "x" }, { path: "x" }] }, { tree: [{ path: "a" }, { path: "b" }] }]) {
    const operation = repo.createOperation({ limits: { entries: 1 }, transport: async url => url.includes("/commits/") ? json({ sha: SHA }) : json(treeData) });
    await assert.rejects(operation.tree({ owner: "o", name: "r", ref: "main" }));
  }
  const operation = repo.createOperation({ limits: { pages: 2 }, transport: async url => url.includes("/commits/") ? json({ id: SHA }) : json([{ path: `p${new URL(url).searchParams.get("page")}`, id: NEXT, type: "blob" }], { "x-next-page": String(Number(new URL(url).searchParams.get("page")) + 1) }) });
  await assert.rejects(operation.tree({ forge: "gitlab", host: "gitlab.com", owner: "o", name: "r", ref: "main" }), /pagination/);
});

test("streamed size and aggregate budgets stop oversized or repeated downloads", async () => {
  const operation = repo.createOperation({ limits: { fileBytes: 4, totalBytes: 6 }, transport: async () => new Response(Buffer.from([0, 1, 2, 3])) });
  const source = { owner: "o", name: "r", commit: SHA };
  await operation.bytes(source, "a"); await assert.rejects(operation.bytes(source, "b"), /size limit/);
  const large = repo.createOperation({ limits: { fileBytes: 2 }, transport: async () => new Response(Buffer.alloc(3)) });
  await assert.rejects(large.bytes(source, "a"), /size limit/);
  const stale = repo.createOperation({ limits: { operationMs: -1 }, transport: async () => { throw new Error("must not fetch"); } });
  await assert.rejects(stale.bytes(source, "a"), /timed out/);
});

test("explicit refs do not silently fall back; 429/403 and missing commit remain actionable", async () => {
  let calls = 0;
  const operation = repo.createOperation({ transport: async () => { calls++; return new Response("", { status: 404 }); } });
  await assert.rejects(operation.tree({ forge: "github", owner: "o", name: "r", ref: "typo" }), /404/); assert.equal(calls, 1);
  for (const status of [429, 403]) {
    const limited = repo.createOperation({ transport: async () => new Response("", { status, headers: { "x-ratelimit-remaining": "0" } }) });
    await assert.rejects(limited.resolve({ owner: "o", name: "r" }), error => error.code === "RATE_LIMITED");
  }
  const mutable = repo.createOperation({ transport: async () => json({ sha: "main" }) });
  await assert.rejects(mutable.resolve({ owner: "o", name: "r", ref: "main" }), /immutable/);
});
