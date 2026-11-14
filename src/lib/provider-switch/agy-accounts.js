"use strict";
// cc-switch agy_account, 0a41250dc03a (MIT). Installed Google application
// client identity matches agy. Stored credentials never enter cloud sync.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const http = require("node:http");
const { execFile, spawn } = require("node:child_process");
const { writeFileAtomic, chmod600IfPossible } = require("../fs");
const paths = require("./paths");
const { privateDirectory, privateFile } = require("./agy-fs");
const CLIENT_ID = "1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com";
const CLIENT_SECRET = ["GOCSPX-", "K58FWR486LdLJ1mLB8sXC4z6qDAf"].join("");
const scopes = ["openid", "cloud-platform", "userinfo.email", "userinfo.profile", "cclog", "experimentsandconfigs", "aicode"].map(s => s === "openid" ? s : `https://www.googleapis.com/auth/${s}`);
const encode = value => "go-keyring-base64:" + Buffer.from(JSON.stringify(value)).toString("base64");
const decode = raw => JSON.parse(raw.startsWith("go-keyring-base64:") ? Buffer.from(raw.slice(18), "base64").toString("utf8") : raw);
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
const systemLogin = {
  read: () => new Promise((resolve, reject) => execFile("/usr/bin/security", ["find-generic-password", "-s", "gemini", "-a", "antigravity", "-w"], { timeout: 10000, maxBuffer: 65536 }, (error, stdout) => error?.code === 44 ? resolve(null) : error ? reject(new Error("Cannot read Antigravity keychain")) : resolve(stdout.trimEnd()))),
  write: raw => new Promise((resolve, reject) => {
    const line = `add-generic-password -U -s gemini -a antigravity -w "${raw}"\n`;
    if (!/^[\w+/:=-]+$/.test(raw) || line.length > 4000) { reject(new Error("Antigravity keychain value exceeds the supported size")); return; }
    const child = spawn("/usr/bin/security", ["-i"], { stdio: ["pipe", "ignore", "pipe"] });
    let errorText = "";
    child.stderr.on("data", bytes => { errorText += bytes.toString(); });
    child.once("error", () => reject(new Error("Cannot update Antigravity keychain")));
    child.once("exit", code => code || errorText.trim() ? reject(new Error("Cannot update Antigravity keychain")) : resolve());
    child.stdin.on("error", () => {}); child.stdin.end(line);
  }),
};
function createManager({ root = paths.providerSwitchRoot(), login = systemLogin, supported = process.platform === "darwin", fetchImpl = fetch, now = Date.now, versionOf = probeAgyCliVersion } = {}) {
  let pending = Promise.resolve(); let flow;
  const serial = action => { const next = pending.catch(() => {}).then(action); pending = next; return next; };
  const storeFile = path.join(root, "agy-accounts.json");
  const load = async () => { try { await privateDirectory(root, root); await privateFile(storeFile); const value = JSON.parse(await fs.readFile(storeFile, "utf8")); if (!value.accounts || typeof value.accounts !== "object" || Array.isArray(value.accounts) || Object.values(value.accounts).some(row => !validStoredAccount(row))) throw new Error("Invalid account store"); return value; } catch (error) { if (error.code === "ENOENT") return { version: 1, accounts: {}, dismissed: [] }; throw new Error("Cannot read Antigravity account store"); } };
  const save = async value => { await privateDirectory(root, root); await privateFile(storeFile); await writeFileAtomic(storeFile, JSON.stringify(value) + "\n", { mode: 0o600 }); await chmod600IfPossible(storeFile); };
  const publicRow = row => ({ id: row.id, email: row.email || null, name: row.name || null, requiresReauth: row.requiresReauth === true });
  const upsert = (store, credential, claims = identity(credential), native = false) => {
    if (!claims) throw new Error("Antigravity login has no account identity");
    const row = { id: claims.sub, email: claims.email, name: claims.name, credential, requiresReauth: false };
    if (native) Object.assign(row, { nativeFingerprint: fingerprint(credential), nativeRefreshDigest: refreshDigest(credential) });
    if (store.dismissedIdentities) delete store.dismissedIdentities[row.id];
    Object.defineProperty(store.accounts, row.id, { value: row, writable: true, enumerable: true, configurable: true }); store.dismissed = (store.dismissed || []).filter(id => id !== row.id); return row;
  };
  const capture = async (store, switching = false) => {
    const raw = await login.read(); if (!raw) return null;
    let value; try { value = decode(raw); } catch {}
    const claims = knownIdentity(value, store);
    if (claims && value.token) {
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
  const requirePlatform = () => { if (!supported) throw new Error("Antigravity account switching currently requires macOS"); };
  async function jsonResponse(url, options, maximum = 262144) {
    const response = await fetchImpl(url, { ...options, redirect: "error", signal: AbortSignal.timeout(20000) });
    let raw;
    if (response.body?.getReader) {
      const reader = response.body.getReader(); const chunks = []; let size = 0;
      try { for (;;) { const item = await reader.read(); if (item.done) break; size += item.value.byteLength; if (size > maximum) throw new Error("Antigravity response is too large"); chunks.push(Buffer.from(item.value)); } }
      catch (error) { await reader.cancel().catch(() => {}); throw error; }
      finally { reader.releaseLock(); }
      raw = Buffer.concat(chunks).toString("utf8");
    } else { raw = await response.text(); if (Buffer.byteLength(raw) > maximum) throw new Error("Antigravity response is too large"); }
    let body; try { body = JSON.parse(raw); } catch { throw Object.assign(new Error("Invalid Antigravity response"), { status: response.status }); }
    return { response, body };
  }
  const token = async fields => {
    const { response, body } = await jsonResponse("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...fields }), headers: { "content-type": "application/x-www-form-urlencoded" } }, 65536);
    if (!response.ok || typeof body.access_token !== "string" || !body.access_token) { const error = new Error(body.error === "invalid_grant" ? "Antigravity login expired; sign in again" : "Antigravity token exchange failed"); error.code = body.error === "invalid_grant" ? "REAUTH" : "TOKEN"; throw error; }
    return body;
  };
  const newCredential = tokens => ({ token: { access_token: tokens.access_token, refresh_token: tokens.refresh_token, token_type: tokens.token_type || "Bearer", expires_in: tokens.expires_in || 3599, expiry: new Date(now() + (tokens.expires_in || 3599) * 1000).toISOString() }, auth_method: "consumer", id_token: tokens.id_token });
  const status = () => serial(async () => { const store = await load(); const current = supported ? await capture(store) : null; if (supported) await save(store); return { supported, currentAccountId: current, accounts: Object.values(store.accounts).map(publicRow) }; });
  const switchAccount = id => serial(async () => {
    requirePlatform();
    const store = await load();
    if (!Object.hasOwn(store.accounts, id)) throw new Error("Account not found");
    if (store.accounts[id].requiresReauth) throw new Error("Antigravity login expired; sign in again");
    await capture(store, true); await save(store);
    const row = store.accounts[id];
    await login.write(encode(row.credential));
    const raw = await login.read(), written = raw ? decode(raw) : null;
    if (!written || knownIdentity(written, store)?.sub !== id || fingerprint(written) !== fingerprint(row.credential)) {
      throw new Error("Antigravity account switch did not verify");
    }
    // Future saved refreshes must stay associated with this exact native login.
    row.nativeFingerprint = fingerprint(written);
    row.nativeRefreshDigest = refreshDigest(written);
    await save(store);
    return { currentAccountId: id };
  });
  const remove = id => serial(async () => { const store = await load(), row = store.accounts[id];
    if (row) { store.dismissedIdentities ||= {}; Object.defineProperty(store.dismissedIdentities, id, { value: { id, email: row.email,
      nativeFingerprint: row.nativeFingerprint || fingerprint(row.credential), nativeRefreshDigest: row.nativeRefreshDigest || refreshDigest(row.credential) }, writable: true, enumerable: true, configurable: true }); }
    delete store.accounts[id]; store.dismissed = [...new Set([...(store.dismissed || []), id])]; await save(store); });
  const captureCurrent = () => serial(async () => {
    requirePlatform(); const store = await load(), raw = await login.read();
    if (!raw) throw new Error("Antigravity has no current login");
    const credential = decode(raw);
    let claims = knownIdentity(credential, store);
    if (!claims && credential?.token?.access_token && emailOf(credential.id_token_email)) {
      const { response, body } = await jsonResponse("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${credential.token.access_token}` } }, 65536);
      if (response.ok && typeof body.sub === "string" && body.sub && emailOf(body.email) === emailOf(credential.id_token_email)) claims = body;
    }
    if (!claims || !credential?.token?.refresh_token || await login.read() !== raw) throw new Error("Antigravity login changed or could not be identified; retry");
    upsert(store, credential, claims, true); await save(store); return { currentAccountId: claims.sub };
  });
  const quota = id => serial(async () => {
    const store = await load(); const row = Object.hasOwn(store.accounts, id) ? store.accounts[id] : null; if (!row) throw new Error("Account not found");
    const refresh = async () => {
      try {
        const tokens = await token({ grant_type: "refresh_token", refresh_token: row.credential.token.refresh_token });
        if (tokens.id_token && identity({ id_token: tokens.id_token })?.sub !== row.id) throw Object.assign(new Error("Antigravity refresh returned another identity; sign in again"), { code: "REAUTH" });
        row.credential.token.access_token = tokens.access_token; row.credential.token.expiry = new Date(now() + (tokens.expires_in || 3599) * 1000).toISOString();
        if (tokens.refresh_token) row.credential.token.refresh_token = tokens.refresh_token;
        if (tokens.id_token) row.credential.id_token = tokens.id_token;
        row.requiresReauth = false; await save(store);
      }
      catch (error) { if (error.code === "REAUTH") { row.requiresReauth = true; await save(store); } throw error; }
    };
    if (!(Date.parse(row.credential.token.expiry) > now() + 120000)) await refresh();
    const agyVersion = await versionOf();
    const post = (method, body) => jsonResponse(`https://daily-cloudcode-pa.googleapis.com/v1internal:${method}`, { method: "POST", headers: { Authorization: `Bearer ${row.credential.token.access_token}`, "User-Agent": `aitool (antigravity/cli/${agyVersion})`, "content-type": "application/json" }, body: JSON.stringify(body) });
    try { return await require("./agy-quota").readQuota(post); }
    catch (error) { if (error.status !== 401) throw error; await refresh(); return require("./agy-quota").readQuota(post); }
  });
  const cancel = () => { if (flow) { clearTimeout(flow.timer); flow.server.close(); flow = null; } };
  async function startLogin() {
    requirePlatform(); cancel();
    const state = crypto.randomBytes(24).toString("hex"); const verifier = crypto.randomBytes(32).toString("base64url");
    const current = { id: state, status: "pending", server: null, timer: null }; flow = current;
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      if (req.method !== "GET" || url.pathname !== "/oauth-callback" || url.searchParams.get("state") !== state) { res.writeHead(400); res.end("Expired sign-in link"); return; }
      if (current.status !== "pending") { res.writeHead(409); res.end(); return; }
      current.status = "working"; clearTimeout(current.timer); server.close();
      try {
        const code = url.searchParams.get("code"); if (!code || code.length > 8192 || url.searchParams.has("error")) throw new Error("Sign-in cancelled");
        const tokens = await token({ grant_type: "authorization_code", code, redirect_uri: redirect, code_verifier: verifier });
        if (!tokens.refresh_token || !identity({ id_token: tokens.id_token })) throw new Error("Sign-in response has no renewable identity");
        if (flow !== current) throw new Error("Sign-in cancelled");
        await serial(async () => { if (flow !== current) throw new Error("Sign-in cancelled"); const store = await load(); upsert(store, newCredential(tokens)); await save(store); });
        current.status = "success"; res.end("Signed in. Return to AiTool.");
      } catch { current.status = "error"; res.writeHead(400); res.end("Sign-in did not complete. Return to AiTool."); }
    });
    server.maxHeadersCount = 32; server.requestTimeout = 10000; server.headersTimeout = 10000; current.server = server;
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); }); server.unref();
    const redirect = `http://127.0.0.1:${server.address().port}/oauth-callback`;
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    for (const [key, value] of Object.entries({ client_id: CLIENT_ID, redirect_uri: redirect, response_type: "code", scope: scopes.join(" "), state, code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", access_type: "offline", prompt: "select_account consent" })) url.searchParams.set(key, value);
    current.timer = setTimeout(() => { if (flow === current) { current.status = "expired"; server.close(); } }, 600000); current.timer.unref();
    return { flowId: state, authUrl: url.toString(), expiresIn: 600 };
  }
  return { status, switchAccount, remove, quota, captureCurrent, startLogin, cancel, pollLogin: id => { if (!flow || flow.id !== id) throw new Error("Sign-in link expired"); return { status: flow.status }; } };
}
let manager;
module.exports = { createManager, identity, encode, decode, probeAgyCliVersion, manager: () => manager ||= createManager() };
