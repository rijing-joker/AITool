"use strict";
// cc-switch agy_account, 0a41250dc03a (MIT). Installed Google application
// client identity matches agy. Stored credentials never enter cloud sync.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const http = require("node:http");
const os = require("node:os");
const { execFile } = require("node:child_process");
const paths = require("./paths");
const nativeCredentials = require("./agy-native-credentials");
const { createStore, fail } = require("./agy-account-store");
const CLIENT_ID = "1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com";
const CLIENT_SECRET = ["GOCSPX-", "K58FWR486LdLJ1mLB8sXC4z6qDAf"].join("");
const scopes = ["openid", "cloud-platform", "userinfo.email", "userinfo.profile", "cclog", "experimentsandconfigs", "aicode"].map(s => s === "openid" ? s : `https://www.googleapis.com/auth/${s}`);
const encode = nativeCredentials.encodeMac, decode = nativeCredentials.decode;
function identity(credential) {
  try { const value = JSON.parse(Buffer.from(credential.id_token.split(".")[1], "base64url")); return typeof value.sub === "string" && value.sub ? value : null; } catch { return null; }
}
const fingerprint = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const refreshDigest = value => fingerprint(value?.token?.refresh_token || "");
const emailOf = value => typeof value === "string" ? value.trim().toLowerCase() : "";
function knownIdentity(credential, store) {
  const claims = identity(credential);
  if (claims) return claims;
  if (!credential?.token?.access_token || !credential.token.refresh_token) return null;
  const rows = [...Object.values(store.accounts || {}), ...Object.values(store.dismissedIdentities || {})];
  const digest = refreshDigest(credential), stamp = fingerprint(credential);
  let matches = rows.filter(row => row.nativeFingerprint === stamp || row.nativeRefreshDigest === digest ||
    (row.credential && refreshDigest(row.credential) === digest));
  const email = emailOf(credential.id_token_email);
  if (!matches.length && email) matches = rows.filter(row => emailOf(row.email) === email);
  return matches.length === 1 ? { sub: matches[0].id, email: matches[0].email, name: matches[0].name } : null;
}
function validStoredAccount(row) {
  if (!row || typeof row.id !== "string" || !row.id || !row.credential?.token) return false;
  if (["access_token", "refresh_token"].some(key => typeof row.credential.token[key] !== "string" || !row.credential.token[key] || row.credential.token[key].length > 32768)) return false;
  const claims = identity(row.credential);
  if (claims) return claims.sub === row.id;
  return Boolean(row.credential.token.access_token && row.credential.token.refresh_token &&
    emailOf(row.email) && emailOf(row.email) === emailOf(row.credential.id_token_email));
}
// Google's retrieveUserQuotaSummary decides what it returns from the
// User-Agent: anything without "antigravity" gets 403, but a plain
// "(antigravity)" marker only receives the Claude and GPT groups — the
// Gemini group is returned to "antigravity/cli/<version>" clients from 1.2.0
// on (cc-switch b5aa7fb). Probe the local CLI once per process; when it
// cannot be found or read, assume a current version rather than losing the
// Gemini tier.
const FALLBACK_AGY_CLI_VERSION = "1.5.5";
let agyCliVersionPromise = null;
function probeAgyCliVersion({ exec = execFile } = {}) {
  agyCliVersionPromise ||= new Promise(resolve => {
    exec("agy", ["--version"], { timeout: 5000, maxBuffer: 16384 }, (error, stdout) => {
      const match = error ? null : String(stdout).match(/(\d+\.\d+\.\d+)/);
      resolve(match ? match[1] : FALLBACK_AGY_CLI_VERSION);
    });
  });
  return agyCliVersionPromise;
}
function createManager({ root = paths.providerSwitchRoot(), login = nativeCredentials.createAdapter(), supported = login.supported === true, fetchImpl = fetch, now = Date.now, versionOf = probeAgyCliVersion, current: checkScope = async () => {}, nativeRoot, protect = login.protect || (async directory => fs.chmod(directory, 0o700)), fault } = {}) {
  let pending = Promise.resolve(); let flow, epoch = 0, closed = false;
  const rawLogin = login, checkOpen = () => { if (closed) throw fail("AGY_ACCOUNT_CLOSED"); };
  const rawProtect = protect; protect = async directory => { checkOpen(); await rawProtect(directory); checkOpen(); };
  login = { ...rawLogin, read: async () => { checkOpen(); return rawLogin.read(); }, write: async raw => { checkOpen(); return rawLogin.write(raw); }, ...(rawLogin.replace ? { replace: async (expected, raw) => { checkOpen(); return rawLogin.replace(expected, raw); } } : {}) };
  const assertCurrent = async root => { checkOpen(); await checkScope(root); checkOpen(); };
  const requests = new Set();
  const serial = action => { const next = pending.catch(() => {}).then(() => { checkOpen(); return action(); }); pending = next; return next; };
  const registry = createStore({ root, current: assertCurrent, protect, validate: value => {
    if (!value || value.version !== 1 || !value.accounts || typeof value.accounts !== "object" || Array.isArray(value.accounts) || Object.keys(value.accounts).length > 64 || Object.entries(value.accounts).some(([key, row]) => key !== row.id || !validStoredAccount(row) || row.id.length > 256 || /[\x00-\x1f\x7f]/.test(row.id)) || value.dismissed && (!Array.isArray(value.dismissed) || value.dismissed.length > 1024 || value.dismissed.some(id => typeof id !== "string" || id.length > 256))) throw fail("AGY_ACCOUNT_STORE_INVALID");
  } });
  const load = registry.load, save = registry.save;
  const publicRow = row => ({ id: row.id, email: row.email || null, name: row.name || null, requiresReauth: row.requiresReauth === true });
  const upsert = (store, credential, claims = identity(credential), native = false) => {
    if (!claims) throw new Error("Antigravity login has no account identity");
    const row = { id: claims.sub, email: claims.email, name: claims.name, credential, requiresReauth: false };
    if (native) Object.assign(row, { nativeFingerprint: fingerprint(credential), nativeRefreshDigest: refreshDigest(credential) });
    if (store.dismissedIdentities) delete store.dismissedIdentities[row.id];
    Object.defineProperty(store.accounts, row.id, { value: row, writable: true, enumerable: true, configurable: true }); store.dismissed = (store.dismissed || []).filter(id => id !== row.id); return row;
  };
  const capture = async (store, switching = false, supplied) => {
    const raw = supplied === undefined ? await login.read() : supplied; if (!raw) return null;
    let value; try { value = decode(raw); } catch {}
    const claims = knownIdentity(value, store);
    if (claims && validStoredAccount({ id: claims.sub, email: claims.email, credential: value })) {
      if (!(store.dismissed || []).includes(claims.sub)) {
        const previous = Object.hasOwn(store.accounts, claims.sub) ? store.accounts[claims.sub] : null;
        if (previous && fingerprint(previous.credential) === fingerprint(value)) {
          previous.nativeFingerprint = fingerprint(value); previous.nativeRefreshDigest = refreshDigest(value);
        }
        if (!previous || (previous.nativeFingerprint !== fingerprint(value) && fingerprint(previous.credential) !== fingerprint(value)))
          upsert(store, value, claims, true);
      }
      return claims.sub;
    }
    // Do not overwrite an unknown keychain format or make a plaintext copy.
    if (switching) throw new Error("Cannot decode the current Antigravity login; sign in with a supported client before switching");
    return null;
  };
  const requirePlatform = () => { if (!supported) throw fail(login.reason || "AGY_NATIVE_UNSUPPORTED"); };
  const switcher = require("./agy-account-switch").createSwitcher({ root, nativeRoot, login, registry, capture, identity: knownIdentity, fingerprint, refreshDigest, current: assertCurrent, protect, fault });
  async function jsonResponse(url, options, maximum = 262144) {
    const controller = new AbortController(); requests.add(controller);
    try {
    const signal = AbortSignal.any([AbortSignal.timeout(20000), controller.signal, ...(options.signal ? [options.signal] : [])]);
    signal.throwIfAborted();
    const response = await fetchImpl(url, { ...options, redirect: "error", signal });
    let raw;
    if (response.body?.getReader) {
      const reader = response.body.getReader(); const chunks = []; let size = 0;
      try { for (;;) { const item = await reader.read(); if (item.done) break; size += item.value.byteLength; if (size > maximum) throw new Error("Antigravity response is too large"); chunks.push(Buffer.from(item.value)); } }
      catch (error) { await reader.cancel().catch(() => {}); throw error; }
      finally { reader.releaseLock(); }
      raw = Buffer.concat(chunks).toString("utf8");
    } else { raw = await response.text(); if (Buffer.byteLength(raw) > maximum) throw new Error("Antigravity response is too large"); }
    signal.throwIfAborted();
    let body; try { body = JSON.parse(raw); } catch { throw Object.assign(new Error("Invalid Antigravity response"), { status: response.status }); }
    return { response, body };
    } finally { requests.delete(controller); }
  }
  const token = async (fields, signal) => {
    const { response, body } = await jsonResponse("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...fields }), headers: { "content-type": "application/x-www-form-urlencoded" }, signal }, 65536);
    if (!response.ok || typeof body.access_token !== "string" || !body.access_token) { const error = new Error(body.error === "invalid_grant" ? "Antigravity login expired; sign in again" : "Antigravity token exchange failed"); error.code = body.error === "invalid_grant" ? "REAUTH" : "TOKEN"; throw error; }
    return body;
  };
  const newCredential = tokens => ({ token: { access_token: tokens.access_token, refresh_token: tokens.refresh_token, token_type: tokens.token_type || "Bearer", expires_in: tokens.expires_in || 3599, expiry: new Date(now() + (tokens.expires_in || 3599) * 1000).toISOString() }, auth_method: "consumer", id_token: tokens.id_token });
  const status = () => serial(async () => {
    const store = await load(); let raw = null, readError = null;
    if (supported) try { raw = await login.read(); } catch (error) { readError = error.code || "AGY_NATIVE_READ"; }
    const owner = supported && !readError ? await capture(store, false, raw) : null;
    if (supported && !readError) await save(store);
    const available = supported && !readError;
    return { supported: available, platform: login.platform || process.platform, backend: login.backend || "injected", reason: readError || (supported ? null : login.reason || "AGY_NATIVE_UNSUPPORTED"), currentAccountId: owner, currentUnknown: Boolean(available && raw && !owner), nativeRevision: available ? switcher.nativeRevision(raw) : null, revision: registry.expected(store).revision, scope: registry.scope, recovery: await switcher.inventory(), accounts: Object.values(store.accounts).map(publicRow) };
  });
  // Cancel reads before enqueuing a mutation, including quota jobs that
  // have not entered the serial queue yet. A later query gets a fresh signal.
  let quotaScope = new AbortController();
  const mutateAccounts = action => {
    const previous = quotaScope;
    quotaScope = new AbortController();
    const result = serial(action);
    previous.abort();
    return result;
  };
  const switchAccount = (id, options) => mutateAccounts(async () => {
    requirePlatform();
    try { return await switcher.switchAccount(id, options); }
    catch (error) { if (error.code === "AGY_ACCOUNT_REAUTH") error.message = "Antigravity login expired; sign in again"; throw error; }
  });
  const remove = (id, options = {}) => mutateAccounts(async () => { const store = await load(); registry.expected(store, options); const row = Object.hasOwn(store.accounts, id) ? store.accounts[id] : null;
    if (row) { store.dismissedIdentities ||= {}; Object.defineProperty(store.dismissedIdentities, id, { value: { id, email: row.email,
      nativeFingerprint: row.nativeFingerprint || fingerprint(row.credential), nativeRefreshDigest: row.nativeRefreshDigest || refreshDigest(row.credential) }, writable: true, enumerable: true, configurable: true }); }
    delete store.accounts[id]; store.dismissed = [...new Set([...(store.dismissed || []), id])]; await save(store); });
  const captureCurrent = (options = {}) => mutateAccounts(async () => {
    const generation = epoch;
    requirePlatform(); const store = await load(), raw = await login.read();
    registry.expected(store, options);
    if (options.nativeRevision !== undefined && options.nativeRevision !== switcher.nativeRevision(raw)) throw fail("AGY_ACCOUNT_NATIVE_CHANGED");
    if (!raw) throw new Error("Antigravity has no current login");
    const credential = decode(raw);
    let claims = knownIdentity(credential, store);
    if (!claims && credential?.token?.access_token && emailOf(credential.id_token_email)) {
      const { response, body } = await jsonResponse("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${credential.token.access_token}` } }, 65536);
      if (response.ok && typeof body.sub === "string" && body.sub && emailOf(body.email) === emailOf(credential.id_token_email)) claims = body;
    }
    if (generation !== epoch) throw new DOMException("Sign-in cancelled", "AbortError");
    if (!claims || !credential?.token?.refresh_token || await login.read() !== raw) throw new Error("Antigravity login changed or could not be identified; retry");
    upsert(store, credential, claims, true); await save(store, () => { if (generation !== epoch) throw new DOMException("Sign-in cancelled", "AbortError"); }); return { currentAccountId: claims.sub };
  });
  const quota = (id, options = {}) => {
    const signal = options.signal ? AbortSignal.any([quotaScope.signal, options.signal]) : quotaScope.signal;
    return serial(() => readQuota(id, { ...options, signal }));
  };
  async function readQuota(id, options) {
    options.signal.throwIfAborted();
    const generation = epoch;
    const active = () => { options.signal?.throwIfAborted(); if (generation !== epoch) throw new DOMException("Query cancelled", "AbortError"); };
    const store = await load(); registry.expected(store, options); const row = Object.hasOwn(store.accounts, id) ? store.accounts[id] : null; if (!row) throw new Error("Account not found");
    const refresh = async () => {
      try {
        const tokens = await token({ grant_type: "refresh_token", refresh_token: row.credential.token.refresh_token }, options.signal);
        active();
        if (tokens.id_token && identity({ id_token: tokens.id_token })?.sub !== row.id) throw Object.assign(new Error("Antigravity refresh returned another identity; sign in again"), { code: "REAUTH" });
        row.credential.token.access_token = tokens.access_token; row.credential.token.expiry = new Date(now() + (tokens.expires_in || 3599) * 1000).toISOString();
        if (tokens.refresh_token) row.credential.token.refresh_token = tokens.refresh_token;
        if (tokens.id_token) row.credential.id_token = tokens.id_token;
        row.requiresReauth = false; await save(store, active);
      }
      catch (error) { if (error.code === "REAUTH") { active(); row.requiresReauth = true; await save(store, active); } throw error; }
    };
    if (!(Date.parse(row.credential.token.expiry) > now() + 120000)) await refresh();
    const agyVersion = await versionOf();
    active();
    const post = (method, body) => jsonResponse(`https://daily-cloudcode-pa.googleapis.com/v1internal:${method}`, { method: "POST", headers: { Authorization: `Bearer ${row.credential.token.access_token}`, "User-Agent": `aitool (antigravity/cli/${agyVersion})`, "content-type": "application/json" }, body: JSON.stringify(body), signal: options.signal });
    let result;
    try { result = await require("./agy-quota").readQuota(post); }
    catch (error) {
      active();
      if (error.status !== 401) throw error;
      await refresh();
      result = await require("./agy-quota").readQuota(post);
    }
    active();
    return result;
  }
  const cancel = id => { if (flow && (!id || flow.id === id)) { clearTimeout(flow.timer); flow.controller.abort(); flow.server?.closeAllConnections(); flow.server?.close(); flow = null; } };
  async function startLoginInternal(options = {}) {
    requirePlatform();
    const initial = await load(); registry.expected(initial, options); await assertCurrent(root);
    cancel();
    const state = crypto.randomBytes(24).toString("hex"); const verifier = crypto.randomBytes(32).toString("base64url");
    const current = { id: state, status: "pending", server: null, timer: null, controller: new AbortController() }; flow = current;
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      if (req.method !== "GET" || url.pathname !== "/oauth-callback" || url.searchParams.get("state") !== state) { res.writeHead(400); res.end("Expired sign-in link"); return; }
      if (current.status !== "pending") { res.writeHead(409); res.end(); return; }
      current.status = "working"; server.close();
      try {
        const code = url.searchParams.get("code"); if (!code || code.length > 8192 || url.searchParams.has("error")) throw new Error("Sign-in cancelled");
        const tokens = await token({ grant_type: "authorization_code", code, redirect_uri: redirect, code_verifier: verifier }, current.controller.signal);
        if (!tokens.refresh_token || !identity({ id_token: tokens.id_token })) throw new Error("Sign-in response has no renewable identity");
        if (flow !== current || current.controller.signal.aborted) throw new Error("Sign-in cancelled");
        await serial(async () => { const active = () => { if (flow !== current || current.controller.signal.aborted) throw new DOMException("Sign-in cancelled", "AbortError"); }; active(); upsert(initial, newCredential(tokens)); await save(initial, active); });
        current.status = "success"; clearTimeout(current.timer); if (!res.destroyed) res.end("Signed in. Return to AiTool.");
      } catch { if (current.status !== "expired") current.status = "error"; clearTimeout(current.timer); if (!res.destroyed) { res.writeHead(400); res.end("Sign-in did not complete. Return to AiTool."); } }
    });
    server.maxHeadersCount = 32; server.requestTimeout = 10000; server.headersTimeout = 10000; current.server = server;
    try { await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); }); } catch (error) { cancel(); throw error; } server.unref();
    const redirect = `http://127.0.0.1:${server.address().port}/oauth-callback`;
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    for (const [key, value] of Object.entries({ client_id: CLIENT_ID, redirect_uri: redirect, response_type: "code", scope: scopes.join(" "), state, code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", access_type: "offline", prompt: "select_account consent" })) url.searchParams.set(key, value);
    current.timer = setTimeout(() => { if (flow === current) { current.status = "expired"; current.controller.abort(); server.closeAllConnections(); server.close(); } }, 600000); current.timer.unref();
    return { flowId: state, authUrl: url.toString(), expiresIn: 600 };
  }
  const close = () => { closed = true; epoch++; quotaScope.abort(); cancel(); for (const controller of requests) controller.abort(); return rawLogin.close?.(); };
  const inventory = () => serial(async () => { const store = await load(); return { revision: registry.expected(store).revision, scope: registry.scope, accounts: Object.values(store.accounts).map(publicRow) }; });
  return { status, inventory, switchAccount, remove, quota, captureCurrent, startLogin: options => serial(() => startLoginInternal(options)), cancel, close, recover: options => mutateAccounts(async () => { requirePlatform(); return switcher.recover(options); }), pollLogin: id => { if (!flow || flow.id !== id) throw new Error("Sign-in link expired"); return { status: flow.status }; } };
}
const managers = new Map();
function manager() {
  const root = paths.providerSwitchRoot(), environments = require("./config-environments");
  if (!managers.has(root)) {
    const login = nativeCredentials.createAdapter(), gemini = environments.directory("gemini");
    const nativeScope = !gemini || path.normalize(gemini) === path.join(os.homedir(), ".gemini");
    if (!nativeScope) Object.assign(login, { supported: false, reason: "AGY_ACCOUNT_SCOPE_UNSUPPORTED" });
    const current = async expected => { const selected = environments.run(await environments.read(), paths.providerSwitchRoot); if (selected !== expected) throw fail("AGY_ACCOUNT_SCOPE_CHANGED"); };
    managers.set(root, createManager({ root, login, supported: login.supported, nativeRoot: path.join(os.homedir(), ".aitool", "provider-switch", "agy-native-switch"), current }));
    if (managers.size > 32) { const oldest = managers.keys().next().value; managers.get(oldest).close(); managers.delete(oldest); }
  }
  return managers.get(root);
}
function closeAll() { const closing = [...managers.values()].map(value => value.close()); managers.clear(); return Promise.allSettled(closing); }
function cancelFlow(id) { for (const value of managers.values()) value.cancel(id); }
module.exports = { createManager, identity, encode, decode, probeAgyCliVersion, manager, closeAll, cancelFlow };
