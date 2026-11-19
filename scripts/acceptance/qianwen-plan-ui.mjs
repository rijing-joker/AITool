// Production Dashboard + authenticated APIs + private synthetic accounts.
// Official URLs are checked, then forwarded to a loopback response fixture.
// No cloud account, inference, native login or real credentials are used.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), require = createRequire(path.join(root, 'dashboard/package.json'));
const { chromium } = require('playwright'), accounts = require(path.join(root, 'src/lib/provider-switch/cloud-plan-accounts')), api = require(path.join(root, 'src/lib/provider-switch/cloud-plan-api')), providerApi = require(path.join(root, 'src/lib/provider-switch/ollama-provider-api')), quota = require(path.join(root, 'src/lib/provider-switch/quota')), qianwen = require(path.join(root, 'src/lib/qianwen-plan')), ollama = require(path.join(root, 'src/lib/ollama-cloud-quota')), environments = require(path.join(root, 'src/lib/provider-switch/config-environments')), paths = require(path.join(root, 'src/lib/provider-switch/paths'));
const { withFileLock } = require(path.join(root, 'src/lib/fs'));
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-cloud-plan-ui-')), out = path.join(root, '.impeccable/review/20261118/qianwen-plans'); await fs.mkdir(out, { recursive: true });
let fixture, origin, loginMode = 'pending', loginDelay = false, mode = 'current', delayRead = false, delayRemote = false, conflict = false, browser, page, releaseHeldLock;
const captures = [], requests = [], upstreams = [], errors = [], assertions = [];
const pause = ms => new Promise(done => setTimeout(done, ms));
const json = (res, value, status = 200) => { if (!res.destroyed) { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(value)); } };
const isAuthorizedLocalMutation = req => req.headers['x-tokentracker-local-auth'] === 'fixture-private-local-auth';
const fetchFixture = async (url, options) => {
  const target = new URL(url); assert.ok(['t.qianwenai.com','cli.qianwenai.com','cs-data.qianwenai.com'].includes(target.hostname)); assert.equal(target.protocol, 'https:'); assert.equal(options.redirect, 'manual');
  if (target.pathname.endsWith('/device/code')) { fixture.challenge = target.searchParams.get('code_challenge'); fixture.clientId = target.searchParams.get('client_id'); assert.equal(target.searchParams.get('code_challenge_method'), 'S256'); }
  if (target.pathname.endsWith('/device/token')) { assert.equal(target.searchParams.get('client_id'), fixture.clientId); assert.equal(crypto.createHash('sha256').update(target.searchParams.get('code_verifier')).digest('base64url'), fixture.challenge); }
  return fetch(origin + '/_qwen?' + new URLSearchParams({ path: target.pathname }), { method: options.method, headers: options.headers, body: options.body, signal: options.signal });
};
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1'), p = url.pathname;
  try {
    if (p === '/_qwen') {
      const nativePath = url.searchParams.get('path'); upstreams.push({ path: nativePath, mode, loginMode });
      if (nativePath.endsWith('/device/code')) { if (loginDelay) await pause(1500); return json(res, { Success: true, Data: { Token: 'fixture-private-device', VerificationUrl: 'https://account.qianwenai.com/sso/OIDCAuth?auth_token=fixture', ExpiresIn: loginMode === 'expire' ? 3 : 300, Interval: 1 } }); }
      if (nativePath.endsWith('/device/token')) {
        if (loginMode === 'complete') return json(res, { Data: { Status: 'complete', Credentials: { AccessToken: 'fixture-qwen-access', ExpireTime: '2099-01-01T00:00:00Z', User: { Id: 'fixture-user', Email: 'fixture-qwen@example.test' } } } });
        if (loginMode === 'denied') return json(res, { error: 'access_denied' }, 400);
        return json(res, { Data: { Status: 'authorization_pending' } });
      }
      if (delayRemote) await pause(1200);
      if (mode === 'expired') return json(res, {}, 401);
      if (nativePath === '/data/v2/api.json') { assert.match(req.headers.authorization, /^Bearer fixture-(?:qwen-access|manual-access|updated-access)$/); return json(res, { code: '200', successResponse: true, data: { cliAccessToken: 'fixture-console-token' } }); }
      assert.equal(req.headers.authorization, 'Bearer fixture-console-token');
      return json(res, mode === 'unknown' ? {} : { data: { success: true, DataV2: { data: { data: { per2HourPercentage: mode === 'zero' ? 0 : 0.25, per1WeekPercentage: mode === 'zero' ? 0 : 0.3, per1WeekResetTime: '2026-11-23 00:00:00', per1MonthPercentage: mode === 'zero' ? 0 : 0.7, per1MonthResetTime: '2026-12-01 00:00:00' } } } } });
    }
    if (p.startsWith('/_vercel/')) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(''); }
    if (p === '/api/local-auth') return json(res, { token: 'fixture-private-local-auth' });
    if (p === '/api/cloud-plans' || p.startsWith('/api/cloud-plans/')) {
      requests.push({ method: req.method, path: p, authenticated: isAuthorizedLocalMutation(req) });
      if (delayRead && req.method === 'GET') await pause(1200);
      if (conflict && req.method === 'POST' && p === '/api/cloud-plans') { conflict = false; const file = path.join(fixture.directory, 'cloud-plan-accounts.json'), value = JSON.parse(await fs.readFile(file)); value.fixtureRevision = crypto.randomUUID(); await fs.writeFile(file, JSON.stringify(value)); }
      return api.handle(req, res, url, { isAuthorizedLocalMutation }, fixture.service);
    }
    if (p === '/api/provider-switch/ollama-quota') {
      requests.push({ method: req.method, path: p, authenticated: isAuthorizedLocalMutation(req) });
      return environments.run(fixture.roots, () => providerApi.handle(req, res, url, { isAuthorizedLocalMutation }, { store: { isSupportedApp: app => app === 'claude', getProvider: async () => fixture.provider }, fetchImpl: fetchFixture, currentRoot: paths.providerSwitchRoot }));
    }
    const provider = environments.run(fixture?.roots || {}, () => fixture?.provider ? { ...fixture.provider, quotaProvider: 'ollama_cloud', quotaKind: 'plan', quotaRevision: quota.providerRevision('claude', fixture.provider) } : null);
    if (p === '/api/provider-switch/status') return json(res, { apps: [{ app: 'claude', current: null, providers: provider ? [provider] : [] }], visibleApps: { claude: true }, storagePath: fixture.directory });
    if (p === '/api/provider-switch/providers') return json(res, { ok: true, app: 'claude', providers: provider ? [provider] : [] });
    if (p === '/api/provider-switch/environments') return json(res, { roots: fixture.roots, apps: ['claude'], revision: 'fixture-environment' });
    if (p === '/api/provider-switch/failover') return json(res, { failover: { config: { enabled: false, autoSwitch: false }, apps: {}, suggestions: [], cooldowns: [], actions: [] } });
    if (p.endsWith('/env-conflicts')) return json(res, {});
    if (p.endsWith('/claude/cache-ttl')) return json(res, { ok: true, values: { promptCacheTtl: null, subagentPromptCacheTtl: null }, environment: {}, revision: 'fixture' });
    if (p.endsWith('/claude/language')) return json(res, { ok: true, language: null, revision: 'fixture' });
    if (p.includes('/diagnostics')) return json(res, { diagnostics: [] });
    if (p.includes('/client-options')) return json(res, { ok: true, args: {}, fields: [], options: {}, settings: {}, profiles: [], revision: 'fixture' });
    if (p === '/functions/tokentracker-usage-limits') return json(res, { fetched_at: new Date().toISOString(), ...Object.fromEntries(['claude','codex','cursor','gemini','kimi','kiro','grok','copilot','antigravity','zcode','opencodeGo','commandCode','qoder','qoderCn','codingPlan','agentPlan','devin','workbuddy','workbuddyAi'].map(id => [id, { configured: false }])) });
    if (p === '/functions/tokentracker-subscription-manager') return json(res, { subscriptions: [] });
    if (p.startsWith('/api/')) return json(res, { ok: true, apps: [], accounts: [], groups: [], providers: [], profiles: [], currentIds: {}, records: [], keys: [], tags: [], results: [], initialization: { phase: 'ready' }, backups: [], client: { daemon: false, others: false }, roots: {}, fields: {}, revision: 'fixture' });
    if (p.startsWith('/functions/')) return json(res, { ok: true, data: [], rows: [] });
    const dist = path.join(root, 'dashboard/dist'), file = path.resolve(dist, '.' + p); if (!file.startsWith(dist + path.sep)) return json(res, {}, 403);
    const stat = await fs.stat(file).catch(() => null), target = stat?.isFile() ? file : path.join(dist, 'index.html');
    res.writeHead(200, { 'content-type': target.endsWith('.js') ? 'text/javascript' : target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : 'text/html' }); res.end(await fs.readFile(target));
  } catch (error) { json(res, { ok: false, error: error.code || 'fixture-failure' }, 500); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done)); origin = 'http://127.0.0.1:' + server.address().port;
const dictionaries = Object.fromEntries(await Promise.all(['zh', 'zh-TW'].map(async locale => [locale, Object.assign({}, ...await Promise.all(['core', 'dashboard'].map(async name => JSON.parse(await fs.readFile(path.join(root, 'dashboard/src/content/i18n', locale, name + '.json'))))))])));
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.AITOOL_ACCEPTANCE_CHROME || path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell') });
  for (const locale of ['zh', 'zh-TW']) for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
    const directory = path.join(temporary, locale + '-' + theme + '-' + width); await fs.mkdir(directory);
    fixture = { directory, roots: { claude: path.join(directory, 'claude') }, service: accounts.createService({ root: directory, qianwenQuery: options => qianwen.query({ ...options, fetchImpl: fetchFixture }), loginStart: options => qianwen.start({ ...options, fetchImpl: fetchFixture }), loginPoll: (flow, options) => qianwen.poll(flow, { ...options, fetchImpl: fetchFixture }) }) };
    mode = 'current'; loginMode = 'pending'; delayRead = false; delayRemote = false; conflict = false;
    const context = await browser.newContext({ viewport: { width, height: 1100 }, reducedMotion: 'reduce' }); await context.addInitScript(({ locale, theme }) => { localStorage.setItem('tokentracker-locale', locale); localStorage.setItem('tokentracker-theme', theme); }, { locale, theme });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort()); page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.stack || error.message));
    const t = (key, params = {}) => { assert.ok(dictionaries[locale][key], key); return dictionaries[locale][key].replace(/\{\{(\w+)\}\}/g, (match, key) => params[key] ?? match); };
    const panel = page.locator('details').filter({ has: page.locator('h2').filter({ hasText: t('cloud_plans.title') }) });
    const button = key => panel.getByRole('button', { name: t('cloud_plans.' + key), exact: true });
    const settled = async () => { await page.waitForFunction(label => [...document.querySelectorAll('button')].some(node => node.textContent.trim() === label && !node.disabled), t('cloud_plans.refresh')); };
    const capture = async (name, focus = panel) => { await page.evaluate(() => { document.scrollingElement.scrollTo(0, 0); document.getElementById('app-main-content')?.scrollTo(0, 0); }); await focus.evaluate(node => node.scrollIntoView({ block: 'start' })); if (name.startsWith('provider-')) await page.evaluate(() => document.getElementById('app-main-content')?.scrollBy(0, -80)); await pause(250); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no page overflow'); const file = path.join(out, name + '-' + locale + '-' + theme + '-' + width + '.png'); await page.screenshot({ path: file, fullPage: true, animations: 'disabled' }); captures.push({ name, locale, theme, width, file }); };
    const before = requests.length, upstreamBefore = upstreams.length; await page.goto(origin + '/limits'); await panel.waitFor(); assert.equal(requests.length, before); assert.equal(upstreams.length, upstreamBefore); await capture('collapsed');
    await panel.locator(':scope > summary').click(); await settled(); await capture('empty');
    const newQwen = async () => { await button('add').click(); await panel.getByRole('combobox', { name: t('cloud_plans.kind') }).click(); await page.getByRole('option', { name: t('cloud_plans.qianwen'), exact: true }).click(); await panel.getByLabel(t('cloud_plans.label')).fill('Fixture Qwen account ' + 'long-name '.repeat(5)); };
    const loginButton = key => panel.getByRole('button', { name: t('cloud_plans.' + key), exact: true });
    const startLogin = async () => { await loginButton('login_start').click(); await panel.getByRole('link', { name: t('cloud_plans.login_open') }).waitFor(); };
    await newQwen(); const label = panel.getByLabel(t('cloud_plans.label')); await capture('draft', label);
    loginDelay = true; await loginButton('login_start').click(); await panel.getByRole('button', { name: t('cloud_plans.login_starting') }).waitFor(); await capture('login-starting', label); loginDelay = false;
    const approval = panel.getByRole('link', { name: t('cloud_plans.login_open') }); await approval.waitFor(); assert.equal(new URL(await approval.getAttribute('href')).origin, 'https://account.qianwenai.com'); await capture('login-waiting', approval);
    await approval.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab'); assert.ok(await approval.evaluate(node => node.matches(':focus-visible'))); await capture('login-keyboard', approval);
    await page.locator('a[href="/provider-switch"]').first().evaluate(node => node.click()); const guard = page.getByRole('dialog'); await guard.waitFor(); await capture('login-navigation-guard', guard); await guard.getByRole('button', { name: t('shared.unsaved.keep_editing'), exact: true }).click();
    await loginButton('login_cancel').click(); await panel.getByText(t('cloud_plans.login_canceled'), { exact: true }).waitFor(); assert.equal((await fixture.service.list()).accounts.length, 0); await capture('login-canceled', label);
    const storeFile = path.join(directory, 'cloud-plan-accounts.json');
    let unlock, locked; const acquired = new Promise(done => { locked = done; });
    const holding = withFileLock(storeFile, async () => { locked(); await new Promise(done => { unlock = done; }); });
    await acquired;
    releaseHeldLock = unlock;
    loginMode = 'complete'; await startLogin(); await panel.getByText(t('cloud_plans.login_saving'), { exact: true }).waitFor(); await capture('login-saving', panel.locator('form'));
    assert.equal(await loginButton('login_cancel').isDisabled(), true); unlock(); await holding; releaseHeldLock = null;
    await panel.getByText(t('cloud_plans.login_saved'), { exact: true }).waitFor(); await settled(); await capture('login-saved');
    const saved = JSON.parse(await fs.readFile(storeFile)); assert.equal(saved.accounts.length, 1); assert.equal(saved.accounts[0].credential, 'fixture-qwen-access'); assert.equal(saved.accounts[0].refreshToken, undefined); assert.equal((await fs.stat(storeFile)).mode & 0o777, 0o600); assert.equal((await fs.stat(directory)).mode & 0o777, 0o700);
    const row = panel.locator('li').first(); delayRemote = true; await button('query').click(); await panel.getByText(t('cloud_plans.phase.querying'), { exact: true }).waitFor(); await capture('querying', row); delayRemote = false; await settled(); await capture('windows', row);
    assert.equal((await fixture.service.list()).accounts[0].lastResult.tiers.find(tier => tier.id === 'monthly').usedPercent, 70);
    for (const state of ['zero', 'expired', 'unknown']) {
      mode = state; await button('query').click(); await settled();
      if (state !== 'zero') { await row.getByRole('alert').waitFor(); const metadata = (await fixture.service.list()).accounts[0]; const date = await page.evaluate(({ at, locale }) => new Date(at).toLocaleString(locale), { at: metadata.queriedAt, locale }); await row.getByText(t('cloud_plans.stale', { date }), { exact: true }).waitFor(); }
      await capture(state, row);
      if (state === 'expired') { const count = upstreams.length; await page.reload(); await panel.waitFor(); await panel.locator(':scope > summary').click(); await settled(); assert.equal(upstreams.length, count); await row.getByRole('alert').waitFor(); await capture('reopened-expired', row); }
    }
    mode = 'current'; await button('query').click(); await settled(); await button('edit').click(); const key = panel.getByLabel(t('cloud_plans.qianwen_token')); await key.fill('fixture-updated-access'); conflict = true; await button('connect').click(); await panel.getByRole('alert').waitFor(); assert.equal(await key.inputValue(), 'fixture-updated-access'); assert.equal(JSON.parse(await fs.readFile(storeFile)).accounts[0].credential, 'fixture-qwen-access'); await capture('manual-conflict', key);
    await panel.getByRole('button', { name: t('shared.cancel'), exact: true }).click(); const discard = page.getByRole('dialog'); await discard.getByRole('button', { name: t('shared.unsaved.discard'), exact: true }).click(); await button('refresh').click(); await settled(); await button('remove').click(); const removal = page.getByRole('dialog'); await removal.waitFor(); await capture('remove-confirm', removal); await removal.getByRole('button', { name: t('cloud_plans.remove'), exact: true }).click(); await settled(); await panel.getByText(t('cloud_plans.removed'), { exact: true }).waitFor(); await capture('removed');
    await newQwen(); loginMode = 'denied'; await startLogin(); await panel.getByText(t('cloud_plans.login_denied'), { exact: true }).waitFor(); await capture('login-denied', panel.locator('form'));
    loginMode = 'expire'; await startLogin(); await panel.getByText(t('cloud_plans.login_expired'), { exact: true }).waitFor(); await capture('login-expired', panel.locator('form'));
    loginMode = 'pending'; await startLogin(); await fs.writeFile(storeFile, JSON.stringify({ version: 1, accounts: [], outside: true })); loginMode = 'complete'; await panel.getByText(t('cloud_plans.error.changed'), { exact: true }).waitFor(); await capture('login-conflict', panel.locator('form')); assert.equal((await fixture.service.list()).accounts.length, 0);
    await panel.getByRole('button', { name: t('shared.cancel'), exact: true }).click(); const cancelDraft = page.getByRole('dialog'); await cancelDraft.getByRole('button', { name: t('shared.unsaved.discard'), exact: true }).click(); await button('refresh').click(); await settled();
    await newQwen(); loginMode = 'complete'; await startLogin(); await panel.getByText(t('cloud_plans.login_saved'), { exact: true }).waitFor(); await settled(); await capture('retry-saved');
    assertions.push({ locale, theme, width, collapsedLocalOnly: true, officialURLChecked: true, pkceBinding: true, privatePersistence: true, explicitQuery: true, zeroAndCustomWindows: true, staleDisclosure: true, credentialsConflict: true, loginCancelDenialExpiry: true, logout: true, keyboard: true }); await fixture.service.close(); await context.close();
  }
  assert.deepEqual(errors, []); assert.ok(requests.every(row => row.authenticated));
  const sources = ['src/lib/cloud-plan-http.js','src/lib/qianwen-plan.js','src/lib/provider-switch/qianwen-login.js','src/lib/provider-switch/cloud-plan-accounts.js','src/lib/provider-switch/cloud-plan-api.js','src/lib/local-api.js','dashboard/src/lib/cloud-plan-api.ts','dashboard/src/pages/qianwen-plan-login.jsx','dashboard/src/pages/cloud-plan-panel.jsx','dashboard/src/pages/LimitsPage.jsx','dashboard/src/ui/components/ConfirmModal.jsx','dashboard/src/ui/components/UnsavedChangesGuard.jsx','dashboard/src/content/copy.csv','dashboard/src/content/i18n/zh/dashboard.json','dashboard/src/content/i18n/zh-TW/dashboard.json'];
  const sourceHashes = {}; for (const file of sources) sourceHashes[file] = crypto.createHash('sha256').update(await fs.readFile(path.join(root, file))).digest('hex'); for (const capture of captures) capture.sha256 = crypto.createHash('sha256').update(await fs.readFile(capture.file)).digest('hex');
  await fs.writeFile(path.join(out, 'results.json'), JSON.stringify({ captures, requests, upstreams, errors, assertions, sourceHashes, evidence: 'production Dashboard, real authenticated HTTP APIs, private synthetic credentials and loopback official-response fixtures; no real Qwen cloud accounts or billing' }, null, 2)); console.log(JSON.stringify({ captures: captures.length, requests: requests.length, upstreams: upstreams.length, errors, out }));
} catch (error) { if (page && !page.isClosed()) { await page.screenshot({ path: path.join(out, 'failed-run.png'), fullPage: true }); await fs.writeFile(path.join(out, 'failed-run.txt'), JSON.stringify({ error: error.stack, errors, body: await page.locator('body').innerText() }, null, 2)); } throw error; }
finally { releaseHeldLock?.(); await fixture?.service.close(); await browser?.close(); server.closeAllConnections(); await new Promise(done => server.close(done)); await fs.rm(temporary, { recursive: true, force: true }); }
