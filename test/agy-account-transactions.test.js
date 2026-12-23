"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const accounts = require("../src/lib/provider-switch/agy-accounts"), native = require("../src/lib/provider-switch/agy-native-credentials"), windows = require("../src/lib/provider-switch/agy-windows-credentials");
const credential = (id, large = false) => ({ id_token: "h." + Buffer.from(JSON.stringify({ sub: id, email: id + "@example.test", ...(large ? { padding: "x".repeat(3000) } : {}) })).toString("base64url") + ".s", token: { access_token: "fixture-access-" + id, refresh_token: "fixture-refresh-" + id, expiry: "2099-01-01T00:00:00Z" }, writer_id: "fixture-native" });
async function fixture(t, { large = false, fault, fetchImpl } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-agy-account-transaction-"));
  let raw = windows.encode(credential("a")); const calls = [];
  const login = native.createAdapter({ platform: "win32", verifiedWindows: true, windowsRunner: async request => {
    calls.push(request.operation);
    if (request.operation === "read") return raw;
    if (request.operation === "protect") return;
    if (Object.hasOwn(request, "expected") && request.expected !== raw) throw Object.assign(new Error("AGY_WINDOWS_CONFLICT"), { code: "AGY_WINDOWS_CONFLICT" });
    raw = request.value;
  } });
  const options = { root, login, supported: true, fault, fetchImpl, versionOf: async () => "1.5.14-fixture" };
  let manager = accounts.createManager(options);
  t.after(() => { manager.close(); return fs.rm(root, { recursive: true, force: true }); });
  await manager.status(); const file = path.join(root, "agy-accounts.json"), state = JSON.parse(await fs.readFile(file));
  state.accounts.b = { id: "b", email: "b@example.test", credential: credential("b", large), requiresReauth: false };
  await fs.writeFile(file, JSON.stringify(state), { mode: 0o600 });
  return { root, file, options, calls, login, manager, raw: () => raw, set: value => { raw = value; }, restart: () => { manager.close(); manager = accounts.createManager({ ...options, fault: undefined }); return manager; } };
}
const revisions = status => ({ revision: status.revision, scope: status.scope, nativeRevision: status.nativeRevision });
test("Windows switching verifies the slim native credential, keeps full saved identity and survives restart", async t => {
  const f = await fixture(t, { large: true }), status = await f.manager.status();
  await f.manager.switchAccount("b", revisions(status));
  const written = windows.decode(f.raw()); assert.equal(written.id_token, undefined); assert.equal(written.id_token_email, "b@example.test");
  assert.equal((await f.manager.status()).currentAccountId, "b");
  assert.equal((await f.restart().status()).currentAccountId, "b");
  const saved = JSON.parse(await fs.readFile(f.file)); assert.ok(saved.accounts.b.credential.id_token.length > 2560);
  assert.equal(f.calls.filter(call => call === "write").length, 1);
  assert.equal(JSON.stringify(status).includes("fixture-access"), false);
  assert.equal((await fs.stat(f.file)).mode & 0o777, 0o600);
});
test("stale store and native fingerprints refuse switching before the native write", async t => {
  const f = await fixture(t), status = await f.manager.status();
  const saved = JSON.parse(await fs.readFile(f.file)); saved.external = true; await fs.writeFile(f.file, JSON.stringify(saved));
  await assert.rejects(f.manager.switchAccount("b", revisions(status)), { code: "AGY_ACCOUNT_STORE_CHANGED" });
  const fresh = await f.manager.status(); f.set(windows.encode(credential("outside")));
  await assert.rejects(f.manager.switchAccount("b", revisions(fresh)), { code: "AGY_ACCOUNT_NATIVE_CHANGED" });
  assert.equal(f.calls.filter(call => call === "write").length, 0); assert.equal(windows.decode(f.raw()).token.access_token, "fixture-access-outside");
});
test("an interrupted written switch is recoverable after restart without repeating its native write", async t => {
  const f = await fixture(t, { fault: phase => { if (phase === "written") throw new Error("fixture interruption"); } });
  await assert.rejects(f.manager.switchAccount("b", revisions(await f.manager.status())), { code: "AGY_ACCOUNT_RECOVERY_REQUIRED" });
  const manager = f.restart(), status = await manager.status(); assert.equal(status.currentAccountId, "b"); assert.ok(status.recovery);
  assert.equal(JSON.stringify(status.recovery).includes("fixture-access"), false);
  await assert.rejects(manager.recover({ recoveryRevision: "stale", nativeRevision: status.nativeRevision }), { code: "AGY_ACCOUNT_RECOVERY_CHANGED" });
  await manager.recover({ recoveryRevision: status.recovery.revision, nativeRevision: status.nativeRevision });
  assert.equal((await manager.status()).recovery, null); assert.equal(f.calls.filter(call => call === "write").length, 1);
});
test("recovery preserves a newer native login and can explicitly keep it while ending the receipt", async t => {
  const f = await fixture(t, { fault: phase => { if (phase === "written") throw new Error("fixture interruption"); } });
  await assert.rejects(f.manager.switchAccount("b", revisions(await f.manager.status())));
  const manager = f.restart(); f.set(windows.encode(credential("outside"))); const before = f.raw(), status = await manager.status();
  const input = { recoveryRevision: status.recovery.revision, nativeRevision: status.nativeRevision };
  await assert.rejects(manager.recover(input), { code: "AGY_ACCOUNT_RECOVERY_CONFLICT" }); assert.equal(f.raw(), before);
  await manager.recover({ ...input, keepCurrent: true }); assert.equal(f.raw(), before); assert.equal((await manager.status()).recovery, null);
  assert.equal(f.calls.filter(call => call === "write").length, 1);
});
test("late quota refresh cannot overwrite an outside store edit or the current native login", async t => {
  let file;
  const f = await fixture(t, { fetchImpl: async url => {
    assert.equal(String(url), "https://oauth2.googleapis.com/token");
    const state = JSON.parse(await fs.readFile(file)); state.external = "kept"; await fs.writeFile(file, JSON.stringify(state));
    return new Response(JSON.stringify({ access_token: "fixture-late-renewal", expires_in: 3600 }));
  } }); file = f.file;
  const state = JSON.parse(await fs.readFile(file)); state.accounts.b.credential.token.expiry = "2000-01-01"; await fs.writeFile(file, JSON.stringify(state));
  const before = f.raw(); await assert.rejects(f.manager.quota("b"), { code: "AGY_ACCOUNT_STORE_CHANGED" });
  const saved = JSON.parse(await fs.readFile(file)); assert.equal(saved.external, "kept"); assert.equal(saved.accounts.b.credential.token.access_token, "fixture-access-b"); assert.equal(f.raw(), before);
  assert.equal(f.calls.filter(call => call === "write").length, 0);
});
test("saved-account quota and removal stay independent of a pending native recovery", async t => {
  const f = await fixture(t, { fault: phase => { if (phase === "written") throw new Error("fixture interruption"); }, fetchImpl: async url => new Response(JSON.stringify(String(url).includes("loadCodeAssist") ? { currentTier: { id: "free" } } : { groups: [] })) });
  await assert.rejects(f.manager.switchAccount("b", revisions(await f.manager.status())));
  const before = f.raw(), reads = f.calls.filter(call => call === "read").length, writes = f.calls.filter(call => call === "write").length;
  await f.manager.quota("a"); await f.manager.remove("a"); assert.equal(f.raw(), before);
  assert.equal(f.calls.filter(call => call === "read").length, reads); assert.equal(f.calls.filter(call => call === "write").length, writes);
  assert.ok((await f.manager.status()).recovery);
});
test("unverified Windows status never accesses native credentials or starts discovery/network", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-agy-unverified-")); t.after(() => fs.rm(root, { recursive: true, force: true }));
  let calls = 0; const login = native.createAdapter({ platform: "win32", windowsRunner: async () => { calls++; } });
  const manager = accounts.createManager({ root, login, fetchImpl: async () => { calls++; }, versionOf: async () => { calls++; } });
  const status = await manager.status(); assert.equal(status.supported, false); assert.equal(status.reason, "AGY_WINDOWS_UNVERIFIED"); assert.equal(calls, 0);
  await assert.rejects(manager.switchAccount("a"), { code: "AGY_WINDOWS_UNVERIFIED" }); assert.equal(calls, 0);
});
test("manager instances follow request configuration scopes instead of retaining the first root", () => {
  const scopes = require("../src/lib/provider-switch/config-environments");
  const first = scopes.run({ claude: "/fixture/agy-account-a" }, accounts.manager), second = scopes.run({ claude: "/fixture/agy-account-b" }, accounts.manager);
  assert.notEqual(first, second); assert.equal(first, scopes.run({ claude: "/fixture/agy-account-a" }, accounts.manager)); accounts.closeAll();
});
test("scope changes reject a late saved refresh without touching either native login or original store", async t => {
  const f = await fixture(t), state = JSON.parse(await fs.readFile(f.file)); state.accounts.b.credential.token.expiry = "2000-01-01"; await fs.writeFile(f.file, JSON.stringify(state));
  let selected = f.root; const before = await fs.readFile(f.file), raw = f.raw();
  const manager = accounts.createManager({ ...f.options, fault: undefined, current: async root => { if (selected !== root) throw Object.assign(new Error("AGY_ACCOUNT_SCOPE_CHANGED"), { code: "AGY_ACCOUNT_SCOPE_CHANGED" }); }, fetchImpl: async () => { selected = "/fixture/another-scope"; return new Response(JSON.stringify({ access_token: "late-scope-token", expires_in: 3600 })); } });
  await assert.rejects(manager.quota("b"), { code: "AGY_ACCOUNT_SCOPE_CHANGED" }); assert.deepEqual(await fs.readFile(f.file), before); assert.equal(f.raw(), raw);
});
test("canceling an OAuth exchange blocks late persistence and an old cancellation cannot cancel a new flow", async t => {
  const f = await fixture(t); let release, started;
  const gate = new Promise(resolve => { release = resolve; }), seen = new Promise(resolve => { started = resolve; });
  const manager = accounts.createManager({ ...f.options, fault: undefined, fetchImpl: async () => { started(); await gate; return new Response(JSON.stringify({ access_token: "fixture-oauth", refresh_token: "fixture-grant", id_token: credential("new").id_token })); } });
  t.after(() => manager.close()); const before = await fs.readFile(f.file), flow = await manager.startLogin();
  const auth = new URL(flow.authUrl), callback = new URL(auth.searchParams.get("redirect_uri")); callback.searchParams.set("state", auth.searchParams.get("state")); callback.searchParams.set("code", "fixture-code");
  const result = fetch(callback).catch(() => null); await seen; manager.cancel(flow.flowId); release(); await result; await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(await fs.readFile(f.file), before);
  const newer = await manager.startLogin(); manager.cancel(flow.flowId); assert.equal(manager.pollLogin(newer.flowId).status, "pending"); manager.cancel(newer.flowId);
});
test("an unavailable native read still exposes private recovery and permits saved-account quota", async t => {
  const f = await fixture(t, { fault: phase => { if (phase === "written") throw new Error("fixture interruption"); } });
  await assert.rejects(f.manager.switchAccount("b", revisions(await f.manager.status())));
  let reads = 0;
  const manager = accounts.createManager({ ...f.options, fault: undefined, login: { ...f.login, read: async () => { reads++; throw Object.assign(new Error("unavailable"), { code: "AGY_NATIVE_READ" }); } }, fetchImpl: async () => new Response(JSON.stringify({ groups: [] })) });
  const status = await manager.status(); assert.equal(status.supported, false); assert.equal(status.reason, "AGY_NATIVE_READ"); assert.ok(status.recovery); assert.equal(status.accounts.length, 2);
  await manager.quota("a"); assert.equal(reads, 1); assert.equal(f.calls.filter(call => call === "write").length, 1);
});
test("closing a manager cancels pending refresh and prevents a queued native switch from starting", async t => {
  const f = await fixture(t), state = JSON.parse(await fs.readFile(f.file)); state.accounts.a.credential.token.expiry = "2000-01-01"; await fs.writeFile(f.file, JSON.stringify(state));
  let started, release; const seen = new Promise(resolve => { started = resolve; }), gate = new Promise(resolve => { release = resolve; });
  const manager = accounts.createManager({ ...f.options, fault: undefined, fetchImpl: async () => { started(); await gate; return new Response(JSON.stringify({ access_token: "late-closed", expires_in: 3600 })); } });
  const before = await fs.readFile(f.file), query = manager.quota("a"); await seen;
  const switching = manager.switchAccount("b"); const queryRejected = assert.rejects(query), switchRejected = assert.rejects(switching, { code: "AGY_ACCOUNT_CLOSED" });
  await manager.close(); release(); await Promise.all([queryRejected, switchRejected]);
  assert.deepEqual(await fs.readFile(f.file), before); assert.equal(f.calls.filter(call => call === "write").length, 0);
});

test("switching AGY accounts aborts both in-flight and queued quota jobs before a native write", async t => {
  const seen = Promise.withResolvers();
  let calls = 0;
  const f = await fixture(t, { fetchImpl: async (_, { signal }) => {
    calls++;
    seen.resolve(signal);
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  } });
  const status = await f.manager.status();
  const first = assert.rejects(f.manager.quota("a"), { name: "AbortError" });
  const signal = await seen.promise;
  const second = assert.rejects(f.manager.quota("b"), { name: "AbortError" });
  const switchAccount = f.manager.switchAccount("b", revisions(status));
  assert.equal(signal.aborted, true);
  await Promise.all([first, second, switchAccount]);
  assert.equal(calls, 1);
  assert.equal((await f.manager.status()).currentAccountId, "b");
  assert.equal(f.calls.filter(op => op === "write").length, 1);
});
