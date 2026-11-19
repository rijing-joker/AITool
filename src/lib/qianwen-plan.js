"use strict";
// Magpie 81c666e1c23ec2ca550bd404a0d7891a862569c6 qianwen_plan/alibaba_usage (MIT).
const crypto = require("node:crypto");
const { request, number, timestamp, deadline, fail } = require("./cloud-plan-http");
const AUTH = "https://t.qianwenai.com/cli/device/";
const MINT = "https://cli.qianwenai.com/data/v2/api.json";
const USAGE_API = "zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/usage";
const USAGE = "https://cs-data.qianwenai.com/cli/api.json?" + new URLSearchParams({ action: "BroadScopeAspnGateway", product: "sfm_bailian", api: USAGE_API });
const UA = "qianwen-cli/1.10.0";
const string = value => typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : "";
function token(value) { if (typeof value !== "string" || !value || value.length > 4096 || /[\s\x00-\x1f\x7f]/.test(value)) throw fail("CLOUD_PLAN_CREDENTIAL"); return value; }
function parseUsage(body) {
  const envelope = body?.data;
  if (envelope?.success === false) throw fail(/NotLogined|NeedLogin|NotLogin/i.test(String(envelope.errorCode || "")) ? "AUTH_EXPIRED" : "CLOUD_PLAN_UNKNOWN");
  let node = envelope?.DataV2;
  for (let i = 0; i < 2 && node?.data && typeof node.data === "object" && !Array.isArray(node.data); i++) node = node.data;
  if (!node || typeof node !== "object" || Array.isArray(node)) throw fail("CLOUD_PLAN_UNKNOWN");
  const tiers = [];
  for (const [key, value] of Object.entries(node).slice(0, 256)) {
    const match = key.match(/^per(\d+)(Hour|Day|Week|Month)Percentage$/), fraction = number(value);
    if (!match || fraction === null) continue;
    const count = Number(match[1]); if (!Number.isSafeInteger(count) || count < 1 || count > 366 || fraction < 0 || fraction > 1) throw fail("CLOUD_PLAN_UNKNOWN");
    const unit = match[2], id = count === 5 && unit === "Hour" ? "five_hour" : count === 1 ? { Hour: "hourly", Day: "daily", Week: "weekly", Month: "monthly" }[unit] : "custom";
    tiers.push({ id, nativeWindow: match[1] + unit, count, periodUnit: unit.toLowerCase(), usedPercent: fraction * 100, resetsAt: timestamp(node['per' + count + unit + 'ResetTime']), ...(unit !== "Month" ? { windowSeconds: count * { Hour: 3600, Day: 86400, Week: 604800 }[unit] } : {}) });
  }
  if (!tiers.length || tiers.length > 32) throw fail("CLOUD_PLAN_UNKNOWN");
  tiers.sort((a, b) => a.count * { hour: 1, day: 24, week: 168, month: 720 }[a.periodUnit] - b.count * { hour: 1, day: 24, week: 168, month: 720 }[b.periodUnit]);
  return { status: "active", plan: "Qwen AI Token Plan", tiers };
}
async function query({ accessToken, expiresAt, fetchImpl = fetch, signal } = {}) {
  token(accessToken); const expiry = timestamp(expiresAt);
  if (expiresAt != null && (!expiry || Date.parse(expiry) <= Date.now())) throw fail("AUTH_EXPIRED");
  const scoped = deadline(signal), headers = { authorization: 'Bearer ' + accessToken, 'user-agent': UA, 'content-type': 'application/json' };
  const minted = await request(MINT, { method: 'POST', headers, body: JSON.stringify({ product: 'ModelStudioRegional', action: 'GenerateCLIAccessToken', region: 'cn-beijing', params: {}, version: '2026-02-10' }) }, { fetchImpl, signal: scoped });
  const root = minted.body, consoleToken = root.data?.cliAccessToken;
  if (root.code !== "200" || root.successResponse !== true || typeof consoleToken !== "string" || consoleToken === accessToken) throw fail(/NeedLogin|NotLogin/.test(String(root.code || "")) ? "AUTH_EXPIRED" : "CLOUD_PLAN_UNKNOWN");
  token(consoleToken);
  const form = new URLSearchParams({ region: 'cn-beijing', params: JSON.stringify({ Api: USAGE_API, V: '1.0', Data: { cornerstoneParam: { protocol: 'V2', console: 'ONE_CONSOLE', productCode: 'p_efm', switchUserType: 3, consoleSite: 'QIANWENAI' } } }) });
  const usage = await request(USAGE, { method: 'POST', headers: { authorization: 'Bearer ' + consoleToken, 'content-type': 'application/x-www-form-urlencoded', accept: '*/*', 'user-agent': UA }, body: form.toString() }, { fetchImpl, signal: scoped });
  return parseUsage(usage.body);
}
async function start({ fetchImpl = fetch, signal } = {}) {
  const clientId = crypto.randomUUID(), verifier = crypto.randomBytes(32).toString('base64url'), challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const url = AUTH + 'code?' + new URLSearchParams({ client_id: clientId, code_challenge: challenge, code_challenge_method: 'S256' });
  const { body } = await request(url, { method: 'POST', headers: { 'user-agent': UA } }, { fetchImpl, signal });
  const data = body.Data; if (body.Success !== true || !data || typeof data.Token !== "string" || !data.Token || data.Token.length > 4096 || typeof data.VerificationUrl !== "string" || data.VerificationUrl.length > 4096) throw fail("CLOUD_PLAN_LOGIN");
  let verification;
  try { verification = new URL(data.VerificationUrl); } catch { throw fail('CLOUD_PLAN_ORIGIN'); }
  if (verification.protocol !== 'https:' || verification.hostname !== 'account.qianwenai.com' || verification.username || verification.password || verification.port && verification.port !== '443') throw fail('CLOUD_PLAN_ORIGIN');
  const life = number(data.ExpiresIn), interval = number(data.Interval);
  if (!(life > 0 && life <= 900) || !(interval > 0 && interval <= 60)) throw fail('CLOUD_PLAN_LOGIN');
  return { clientId, verifier, token: data.Token, url: verification.href, expiresAt: Date.now() + life * 1000, intervalMs: interval * 1000 };
}
async function poll(flow, { fetchImpl = fetch, signal } = {}) {
  if (!flow || flow.expiresAt <= Date.now()) throw fail('CLOUD_PLAN_LOGIN_EXPIRED');
  const url = AUTH + 'token?' + new URLSearchParams({ client_id: flow.clientId, token: flow.token, code_verifier: flow.verifier });
  const { body } = await request(url, { method: 'POST', headers: { 'user-agent': UA } }, { fetchImpl, signal, allowStatuses: [400], loginStatusText: true });
  const status = (string(body.Data?.Status) || string(body.status) || string(body.error) || 'authorization_pending').toLowerCase();
  if (status === 'authorization_pending' || status === 'slow_down') return { status };
  if (status === 'expired_token' || status === 'expired') throw fail('CLOUD_PLAN_LOGIN_EXPIRED');
  if (status === 'access_denied') throw fail('CLOUD_PLAN_LOGIN_DENIED');
  if (status !== 'complete') throw fail('CLOUD_PLAN_LOGIN');
  const native = body.Data?.Credentials, alternate = body.credentials;
  const accessToken = token(string(native?.AccessToken) || string(alternate?.access_token));
  const expiryValue = native?.ExpireTime ?? alternate?.expire_time, expiresAt = timestamp(expiryValue);
  if (expiryValue != null && !expiresAt) throw fail('CLOUD_PLAN_LOGIN');
  if (expiresAt && Date.parse(expiresAt) <= Date.now()) throw fail('AUTH_EXPIRED');
  const user = native?.User && typeof native.User === 'object' ? native.User : alternate?.user;
  return { status, credential: accessToken, expiresAt, userId: string(user?.Id ?? user?.id).slice(0, 256), email: string(user?.Email ?? user?.email).slice(0, 320) };
}
module.exports = { query, parseUsage, start, poll, token, MINT, USAGE, AUTH };
