"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { withHome } = require("./helpers/with-home");
const cloud = require("../src/lib/cloud-account");
const { createLocalApiHandler } = require("../src/lib/local-api");
const { resolveRuntimeConfig } = require("../src/lib/runtime-config");
async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-refresh-"));
  const restore = withHome(home), previousFetch = global.fetch;
  const previousBase = process.env.TOKENTRACKER_INSFORGE_BASE_URL;
  process.env.TOKENTRACKER_INSFORGE_BASE_URL = "https://refresh-fixture.invalid";
  cloud.invalidateCloudAccountPayloadCache({ sessionChanged: true });
  t.after(async () => {
    cloud.invalidateCloudAccountPayloadCache({ sessionChanged: true });
    global.fetch = previousFetch; restore();
    if (previousBase === undefined) delete process.env.TOKENTRACKER_INSFORGE_BASE_URL;
    else process.env.TOKENTRACKER_INSFORGE_BASE_URL = previousBase;
    await fs.rm(home, { recursive: true, force: true });
  });
  const file = path.join(home, ".tokentracker/tracker/relay-cookies.json");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ insforge_refresh_token: "insforge_refresh_token=old-grant; Path=/; HttpOnly", insforge_csrf_token: "insforge_csrf_token=kept-csrf; Path=/" }));
  const handler = createLocalApiHandler({ queuePath: path.join(home, "queue.jsonl") });
  const page = async (pathname = "/api/auth/refresh") => {
    const req = { method: "POST", headers: {}, async *[Symbol.asyncIterator]() {} };
    const res = { status: null, body: null, writeHead(status) { this.status = status; }, end(body) { this.body = body ? JSON.parse(body) : null; } };
    await handler(req, res, new URL("http://localhost" + pathname));
    return res;
  };
  return { file, page, runtime: resolveRuntimeConfig() };
}
const response = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
test("page refresh and background mint share one rotating grant and preserve user and CSRF", async t => {
  const x = await fixture(t);
  let calls = 0, finish;
  global.fetch = async (_url, options) => {
    calls++; assert.deepEqual(JSON.parse(options.body), { refresh_token: "old-grant" });
    return new Promise(resolve => { finish = resolve; });
  };
  const background = cloud.mintAccessToken({ ...x.runtime, refreshToken: "old-grant" });
  const pages = [x.page(), x.page()];
  await new Promise(resolve => setImmediate(resolve));
  finish(response({ accessToken: "new-access", refreshToken: "new-grant", csrfToken: "new-csrf", user: { id: "user-a" } }));
  const [minted, ...replies] = await Promise.all([background, ...pages]);
  assert.equal(calls, 1); assert.equal(minted.user.id, "user-a");
  assert.ok(replies.every(row => row.status === 200 && row.body.user.id === "user-a"));
  const saved = JSON.parse(await fs.readFile(x.file, "utf8"));
  assert.match(saved.insforge_refresh_token, /new-grant/);
  const cached = await x.page();
  assert.equal(calls, 1); assert.equal(cached.body.csrfToken, "new-csrf");
  assert.equal(cached.body.user.id, "user-a");
});
test("refresh errors do not turn transient outages into sign-out or erase cookies", async t => {
  for (const status of [401, 429, 503]) await t.test(String(status), async t => {
    const x = await fixture(t), before = await fs.readFile(x.file, "utf8");
    global.fetch = async () => response({ error: "fixture refusal" }, status);
    const reply = await x.page();
    assert.equal(reply.status, status === 401 ? 401 : 502);
    assert.equal(await fs.readFile(x.file, "utf8"), before);
  });
});
test("a backend switch while refreshing refuses the old result", async t => {
  const x = await fixture(t); let finish, calls = 0;
  global.fetch = async () => { calls++; return new Promise(resolve => { finish = resolve; }); };
  const pending = x.page(); await new Promise(resolve => setImmediate(resolve));
  process.env.TOKENTRACKER_INSFORGE_BASE_URL = "https://other-fixture.invalid";
  finish(response({ accessToken: "old-backend-access", refreshToken: "old-backend-grant" }));
  const reply = await pending;
  assert.equal(reply.status, 409); assert.equal(reply.body.code, "instance_changed"); assert.equal(calls, 1);
  assert.match(await fs.readFile(x.file, "utf8"), /old-grant/);
});
test("logout revokes an in-flight refresh without restoring its credentials", async t => {
  const x = await fixture(t); let finish;
  global.fetch = async url => String(url).endsWith("/logout") ? response({ ok: true })
    : new Promise(resolve => { finish = resolve; });
  const pending = x.page(); await new Promise(resolve => setImmediate(resolve));
  assert.equal((await x.page("/api/auth/logout")).status, 200);
  finish(response({ accessToken: "obsolete-access", refreshToken: "obsolete-grant" }));
  const reply = await pending;
  assert.equal(reply.status, 409); assert.equal(reply.body.code, "auth_session_changed");
  await assert.rejects(fs.access(x.file));
});
