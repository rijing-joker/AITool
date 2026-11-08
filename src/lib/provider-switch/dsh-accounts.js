"use strict";
// DSH Web/Desktop PKCE account protocol, cc-switch e49d12a (MIT).
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os"), http = require("node:http"), crypto = require("node:crypto");
const { withFileLock, writeFileAtomic } = require("../fs");
const dsh = require("./dsh"), { privateFile } = require("./agy-fs");
const ORIGIN = "https://platform.deepseek.com", ACCOUNT = "deepseek-account-platform/default", DEVICE = "deepseek-account-platform/device";
function createManager({ root = process.env.DSH_HOME?.trim() || path.join(os.homedir(), ".dsh"), fetchImpl = fetch, loginTimeoutMs = 600000 } = {}) {
  const file = path.join(root, ".credentials.yaml"); let flow = null;
  const read = async () => { await privateFile(file); return fs.readFile(file, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; }); };
  const headers = token => ({ "x-client-platform": "web", "x-client-bundle-id": "", "x-client-locale": "zh_CN", "x-client-timezone-offset": String(-new Date().getTimezoneOffset() * 60), ...(token ? { "x-dsh-auth-token": token } : {}) });
  const request = async (route, { token, body, signal } = {}) => {
    const response = await fetchImpl(ORIGIN + route, { method: body ? "POST" : "GET", headers: { ...headers(token), ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), redirect: "error", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000) });
    if (response.status === 401) throw Object.assign(new Error("DeepSeek login expired"), { expired: true });
    if (!response.ok) throw new Error(`DeepSeek HTTP ${response.status}`);
    const value = await response.json();
    if (value.code === 40003) throw Object.assign(new Error("DeepSeek login expired"), { expired: true });
    if (value.code !== 0 || (value.data?.biz_code != null && value.data.biz_code !== 0)) throw new Error("Unexpected DeepSeek account response");
    return value.data?.biz_data;
  };
  const mutate = (update, signal) => withFileLock(file, async () => {
    signal?.throwIfAborted(); const before = await read(), doc = dsh.credentialDocument(before || "");
    if (doc.records != null && (typeof doc.records !== "object" || Array.isArray(doc.records))) throw new Error("DSH credential records are invalid; nothing was changed");
    doc.records ||= {}; const result = update(doc);
    const content = require("./yaml-text").patch(before || "", doc);
    await require("./native-transaction").apply("dsh-account", [{ file: { path: file }, before, content }], { alreadyLocked: [file], writer: async (...args) => { signal?.throwIfAborted(); await writeFileAtomic(...args); signal?.throwIfAborted(); } });
    return result;
  });
  const grant = async () => dsh.credentialDocument(await read() || "").records?.[ACCOUNT]?.payload;
  const status = async () => {
    const value = await grant();
    return { signedIn: Boolean(value?.token), issuer: value?.issuer || null, supported: !value?.token || value.version === 1 && value.issuer?.replace(/\/$/, "") === ORIGIN };
  };
  const quota = async () => {
    const state = await status(), value = await grant();
    if (!state.signedIn) return { ...state, wallets: [], bonusWallets: [] };
    if (!state.supported) return { ...state, error: "Unsupported DSH account issuer; sign out locally and sign in again", wallets: [], bonusWallets: [] };
    const [profile, balance] = await Promise.allSettled([request("/auth-api/v0/users/current", { token: value.token }), request("/api/v0/users/get_user_summary", { token: value.token })]);
    const wallets = (rows, positive) => Array.isArray(rows) ? rows.filter(row => typeof row?.currency === "string" && typeof row?.balance === "string" && Number.isFinite(Number(row.balance)) && (!positive || Number(row.balance) > 0)).slice(0, 50).map(({ currency, balance }) => ({ currency, balance })) : [];
    const user = profile.status === "fulfilled" ? profile.value : null;
    const money = balance.status === "fulfilled" ? balance.value : null;
    const failures = [profile, balance].filter(row => row.status === "rejected");
    return { ...state, expired: failures.some(row => row.reason.expired), error: failures.map(row => row.reason.message).join("; ") || null, profile: user ? { id: user.id, name: user.id_profile?.name, contact: user.mobile || user.mobile_number || user.email } : null, wallets: wallets(money?.normal_wallets, false), bonusWallets: wallets(money?.bonus_wallets, true), usageUrl: ORIGIN + "/usage", topUpUrl: ORIGIN + "/top_up" };
  };
  const page = (text, expected) => { const url = new URL(text); if (url.origin !== ORIGIN || url.pathname !== expected || url.username || url.password || url.hash) throw new Error("Unexpected DeepSeek authorization URL"); return url.href; };
  const cancel = async id => {
    if (!flow || flow.id !== id) throw new Error("DSH login attempt is no longer available");
    if (flow.state !== "waiting") return;
    const previous = flow; previous.state = "cancelled"; previous.controller.abort(); clearTimeout(previous.timer); previous.server.close(); previous.server.closeAllConnections();
    if (previous.authorizeId) await request("/auth-api/v0/dsh/auth_cancel", { body: { authorize_id: previous.authorizeId, code_verifier: previous.verifier } }).catch(() => {});
  };
  const startLogin = async () => {
    if (flow?.state === "waiting") throw new Error("A DSH login is already waiting");
    const current = { id: crypto.randomUUID(), verifier: crypto.randomBytes(32).toString("base64url"), stateToken: crypto.randomBytes(32).toString("base64url"), state: "waiting", controller: new AbortController() };
    flow = current;
    current.server = http.createServer(async (req, res) => {
      if (req.url.length > 16384) { res.writeHead(413); res.end(); return; }
      const url = new URL(req.url, "http://127.0.0.1");
      if (req.method !== "GET" || url.pathname !== "/oauth/callback" || url.searchParams.getAll("state").length !== 1 || url.searchParams.get("state") !== current.stateToken || url.searchParams.getAll("code").length !== 1 || !url.searchParams.get("code") || current.state !== "waiting" || current.exchanging) { res.writeHead(400); res.end("Invalid callback"); return; }
      current.exchanging = true;
      try {
        const deviceId = await mutate(doc => { const stored = doc.records[DEVICE]?.payload?.id; const id = /^[a-f0-9-]{36}$/i.test(stored || "") ? stored : crypto.randomUUID(); doc.records[DEVICE] = { kind: "grant", payload: { id } }; return id; }, current.controller.signal);
        const result = await request("/auth-api/v0/dsh/auth_exchange", { signal: current.controller.signal, body: { code: url.searchParams.get("code"), code_verifier: current.verifier, redirect_uri: current.redirectUri, device_id: deviceId, device_model: os.hostname(), os_version: `${os.type()} ${os.release()}` } });
        if (!/^[\x21-\x7e]{1,16384}$/.test(result?.token || "")) throw new Error("DeepSeek returned no valid account token");
        await mutate(doc => { doc.records[ACCOUNT] = { kind: "grant", payload: { version: 1, token: result.token, issuer: ORIGIN } }; }, current.controller.signal);
        current.state = "complete";
        if (result.authorized_url) { let completion; try { completion = page(result.authorized_url, "/dsh/authorized"); } catch {} if (completion) res.writeHead(302, { Location: completion }); }
        res.end("DeepSeek sign-in complete. Return to AiTool.");
      } catch (error) { current.state = current.controller.signal.aborted ? "cancelled" : "failed"; current.error = error.message; res.writeHead(400); res.end("Sign-in could not complete. Return to AiTool and retry."); }
      finally { clearTimeout(current.timer); current.server.close(); }
    });
    current.server.maxHeadersCount = 32; current.server.requestTimeout = 10000; current.server.headersTimeout = 10000;
    await new Promise((resolve, reject) => { current.server.once("error", reject); current.server.listen(0, "127.0.0.1", resolve); });
    current.redirectUri = `http://127.0.0.1:${current.server.address().port}/oauth/callback`;
    current.timer = setTimeout(() => { void cancel(current.id).catch(() => {}); }, loginTimeoutMs); current.timer.unref();
    try {
      const init = await request("/auth-api/v0/dsh/auth_init", { signal: current.controller.signal, body: { code_challenge: crypto.createHash("sha256").update(current.verifier).digest("base64url"), code_challenge_method: "S256", state: current.stateToken, redirect_uri: current.redirectUri, locale: "zh_CN", login_source: "web" } });
      current.authorizeId = init?.authorize_id;
      if (typeof current.authorizeId !== "string" || !current.authorizeId) throw new Error("DeepSeek returned no authorization ID");
      current.authUrl = page(init.authorize_url, "/dsh/authorize");
      return { flowId: current.id, authUrl: current.authUrl, expiresIn: loginTimeoutMs / 1000 };
    } catch (error) { await cancel(current.id); current.state = "failed"; current.error = error.message; throw error; }
  };
  const pollLogin = id => { if (flow?.id !== id) throw new Error("DSH login attempt is no longer available"); return { state: flow.state, error: flow.error || null }; };
  const signOut = async () => {
    if (flow?.state === "waiting") await cancel(flow.id);
    const previous = await mutate(doc => { const value = doc.records[ACCOUNT]?.payload; delete doc.records[ACCOUNT]; return value; });
    if (previous?.issuer?.replace(/\/$/, "") === ORIGIN && previous.token) await request("/auth-api/v0/users/logout", { token: previous.token, body: {} }).catch(() => {});
    return status();
  };
  return { status, quota, startLogin, pollLogin, cancel, signOut };
}
const instances = new Map();
function manager() {
  const root = require("./paths").appDirectory("dsh");
  if (!instances.has(root)) instances.set(root, createManager({ root }));
  return instances.get(root);
}
module.exports = { ORIGIN, ACCOUNT, DEVICE, createManager, manager };
