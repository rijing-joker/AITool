// Production Dashboard and real authenticated APIs. Windows native storage is
// an injected bare-JSON/CAS fixture; Google requests use loopback responses.
// This does not establish Windows hardware or real Google account acceptance.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), require = createRequire(path.join(root, 'dashboard/package.json'));
const { chromium } = require('playwright'), accounts = require(path.join(root, 'src/lib/provider-switch/agy-accounts')), native = require(path.join(root, 'src/lib/provider-switch/agy-native-credentials')), windows = require(path.join(root, 'src/lib/provider-switch/agy-windows-credentials')), api = require(path.join(root, 'src/lib/provider-switch/agy-account-api'));
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-agy-accounts-ui-')), out = path.resolve(process.argv[2] || path.join(root, '.impeccable/review/20261118/agy-accounts'));
await fs.mkdir(out, { recursive: true });
const captures = [], requests = [], nativeCalls = [], googleCalls = [], errors = [], assertions = [];
const credentialCalls = () => nativeCalls.filter(call => ['read', 'write'].includes(call.operation)).length;
let fixture, origin, browser, page, googleMode = 'current', delayToken = false, delayNative = false;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const credential = (id, large = false) => ({ id_token: 'h.' + Buffer.from(JSON.stringify({ sub: id, email: id + '@example.test', ...(large ? { padding: 'x'.repeat(3000) } : {}) })).toString('base64url') + '.s', auth_method: 'consumer', token: { access_token: 'fixture-access-' + id, refresh_token: 'fixture-refresh-' + id, expiry: '2099-01-01T00:00:00Z' }, writer_id: 'fixture-native' });
const account = (id, large = false) => ({ id, email: id + '@example.test', credential: credential(id, large), requiresReauth: false });
const json = (res, body, status = 200) => { if (!res.destroyed) { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); } };
const authorized = req => req.headers['x-tokentracker-local-auth'] === 'fixture-private-local-auth';
const fetchFixture = async (url, options) => {
  const target = new URL(url); assert.ok(['oauth2.googleapis.com', 'openidconnect.googleapis.com', 'daily-cloudcode-pa.googleapis.com'].includes(target.hostname)); assert.equal(target.protocol, 'https:'); assert.equal(options.redirect, 'error');
  return fetch(origin + '/_google?' + new URLSearchParams({ host: target.hostname, path: target.pathname }), { ...options, redirect: 'error' });
};
function service(f, fault) {
  return accounts.createManager({ root: f.root, login: f.login, supported: f.supported, nativeRoot: f.nativeRoot, current: async expected => { if (expected !== fixture.root) throw Object.assign(new Error('AGY_ACCOUNT_SCOPE_CHANGED'), { code: 'AGY_ACCOUNT_SCOPE_CHANGED' }); }, fetchImpl: fetchFixture, versionOf: async () => '1.5.14-fixture', fault });
}
async function fresh({ supported = true, blank = false, unknown = false } = {}) {
  await fixture?.service.close();
  const directory = await fs.mkdtemp(path.join(temporary, 'scope-'));
  const f = { root: directory, nativeRoot: path.join(directory, 'native-switch'), supported, raw: windows.encode(unknown ? { id_token_email: 'a@example.test', auth_method: 'consumer', token: credential('a').token } : credential('a')) };
  f.login = native.createAdapter({ platform: 'win32', verifiedWindows: supported, windowsRunner: async request => {
    nativeCalls.push({ operation: request.operation, scope: path.basename(f.root) });
    if (request.operation === 'read') { if (f.failRead) throw Object.assign(new Error('fixture native read unavailable'), { code: 'AGY_NATIVE_READ' }); return f.raw; }
    if (request.operation === 'protect') { await fs.chmod(request.directory, 0o700); return; }
    if (delayNative) await pause(1200);
    if (Object.hasOwn(request, 'expected') && request.expected !== f.raw) throw Object.assign(new Error('AGY_WINDOWS_CONFLICT'), { code: 'AGY_WINDOWS_CONFLICT' });
    f.raw = request.value;
  } });
  await fs.writeFile(path.join(directory, 'agy-accounts.json'), JSON.stringify({ version: 1, accounts: blank ? {} : { a: account('a'), b: account('b', true) }, dismissed: [] }), { mode: 0o600 });
  fixture = f; f.service = service(f); googleMode = 'current'; delayToken = false; delayNative = false; return f;
}
async function edit(action) { const file = path.join(fixture.root, 'agy-accounts.json'), state = JSON.parse(await fs.readFile(file)); action(state); await fs.writeFile(file, JSON.stringify(state), { mode: 0o600 }); }
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, origin || 'http://127.0.0.1'), p = url.pathname;
  try {
    if (p.startsWith('/_vercel/')) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(''); }
    if (p === '/api/local-auth') return json(res, { token: 'fixture-private-local-auth' });
    if (p === '/_google') {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const nativePath = url.searchParams.get('path'); googleCalls.push({ path: nativePath, bytes: Buffer.byteLength(raw), mode: googleMode });
      if (nativePath === '/v1/userinfo') return json(res, { sub: 'a', email: 'a@example.test', name: 'Fixture A', hidden: 'fixture-private-discarded' });
      if (nativePath === '/token') {
        const form = new URLSearchParams(raw); assert.ok(form.get('client_id')); assert.ok(['refresh_token', 'authorization_code'].includes(form.get('grant_type')));
        if (delayToken) await pause(4200);
        if (googleMode === 'expired') return json(res, { error: 'invalid_grant', hidden: 'fixture-private-discarded' }, 400);
        const id = form.get('grant_type') === 'authorization_code' ? 'd' : 'b';
        if (id === 'd') { assert.ok(form.get('code_verifier')); assert.ok(form.get('redirect_uri').startsWith('http://127.0.0.1:')); }
        return json(res, { access_token: 'fixture-renewed-' + id, refresh_token: 'fixture-refresh-new-' + id, expires_in: 3600, id_token: credential(id).id_token });
      }
      if (nativePath.endsWith(':loadCodeAssist')) return json(res, { currentTier: { id: 'fixture-tier', name: 'Fixture Plan' }, cloudaicompanionProject: 'fixture-project' });
      assert.ok(nativePath.endsWith(':retrieveUserQuotaSummary'));
      return json(res, { hidden: 'fixture-private-discarded', groups: [{ displayName: 'Fixture native windows', buckets: [{ bucketId: 'fixture-hour', remainingFraction: 0, resetTime: '2099-01-01T00:00:00Z' }, { bucketId: 'fixture-unknown', remainingFraction: null, resetTime: null }] }] });
    }
    if (p === '/api/provider-switch/agy/accounts' || p.startsWith('/api/provider-switch/agy/accounts/')) {
      requests.push({ method: req.method, path: p, authenticated: authorized(req) });
      return api.handle(req, res, url, { isAuthorizedLocalMutation: authorized, readJsonBody: async request => { let raw = ''; for await (const chunk of request) { raw += chunk; assert.ok(Buffer.byteLength(raw) <= 16384); } return JSON.parse(raw); } }, fixture.service);
    }
    if (p === '/api/provider-switch/status') return json(res, { ok: true, apps: [{ app: 'agy', current: null, providers: [] }], visibleApps: Object.fromEntries(['claude','codex','gemini','agy','grokbuild','opencode','openclaw','hermes','pi','mcode','kimi','omp','dsh','copilot'].map(app => [app, app === 'agy'])), storagePath: fixture.root });
    if (p === '/api/provider-switch/environments') return json(res, { roots: {}, apps: ['gemini'], revision: 'fixture-environment' });
    if (p === '/api/provider-switch/failover') return json(res, { failover: { config: { enabled: false, autoSwitch: false }, apps: {}, suggestions: [], cooldowns: [], actions: [] } });
    if (p.includes('/diagnostics')) return json(res, { diagnostics: [] });
    if (p.includes('/backups')) return json(res, { backups: [] });
    if (p === '/api/provider-switch/profiles') return json(res, { profiles: [], currentIds: {} });
    if (p.includes('/universal')) return json(res, { providers: [] });
    if (p.includes('/client-options')) return json(res, { ok: true, args: {}, fields: [], options: {}, settings: {}, profiles: [], revision: 'fixture' });
    if (p.startsWith('/api/') || p.startsWith('/functions/')) return json(res, {});
    const dist = path.join(root, 'dashboard/dist'), file = path.resolve(dist, '.' + decodeURIComponent(p)); assert.ok(file.startsWith(dist + path.sep));
    const stat = await fs.stat(file).catch(() => null), target = stat?.isFile() ? file : path.join(dist, 'index.html');
    res.writeHead(200, { 'content-type': target.endsWith('.js') ? 'text/javascript' : target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : 'text/html' }); res.end(await fs.readFile(target));
  } catch (error) { if (!res.headersSent) json(res, { ok: false, error: error.message }, 500); else res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); origin = 'http://127.0.0.1:' + server.address().port;
const dictionaries = Object.fromEntries(await Promise.all(['zh', 'zh-TW'].map(async locale => [locale, Object.assign({}, ...await Promise.all(['core', 'dashboard'].map(async name => JSON.parse(await fs.readFile(path.join(root, 'dashboard/src/content/i18n', locale, name + '.json'))))))])));
try {
  const cache = path.join(os.homedir(), '.cache/ms-playwright'), executablePath = process.env.AITOOL_ACCEPTANCE_CHROME || (await fs.readdir(cache)).filter(name => /^chromium_headless_shell-/.test(name)).sort().reverse().map(name => path.join(cache, name, 'chrome-headless-shell-linux64/chrome-headless-shell'))[0];
  browser = await chromium.launch({ executablePath });
  for (const locale of ['zh', 'zh-TW']) for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
    await fresh({ supported: false });
    const context = await browser.newContext({ viewport: { width, height: 1100 }, reducedMotion: 'reduce', isMobile: width === 390, hasTouch: width === 390 });
    await context.addInitScript(({ locale, theme }) => { localStorage.setItem('tokentracker-locale', locale); localStorage.setItem('tokentracker-theme', theme); }, { locale, theme });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.stack || error.message));
    page.on('console', message => { if (message.type() === 'error' && /TypeError|ReferenceError|Cannot read/.test(message.text())) { errors.push(message.text()); console.error(message.text()); } });
    const t = key => { const value = dictionaries[locale]['pswitch.agy.account.' + key]; assert.ok(value, key); return value; };
    const panel = page.locator('h2').filter({ hasText: t('title') }).locator('xpath=../..');
    const button = key => panel.getByRole('button', { name: t(key), exact: true });
    const row = id => panel.getByRole('listitem').filter({ hasText: id + '@example.test' });
    const capture = async name => {
      await page.evaluate(() => { document.scrollingElement.scrollTo(0, 0); document.getElementById('app-main-content')?.scrollTo(0, 0); }); await panel.evaluate(node => node.scrollIntoView({ block: 'start' })); await pause(180);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal page overflow');
      const file = path.join(out, `${name}-${locale}-${theme}-${width}.png`); await page.screenshot({ path: file, fullPage: true, animations: 'disabled' }); captures.push({ name, locale, theme, width, file });
    };
    const reload = async () => { await button('reload').click(); await page.waitForFunction(label => [...document.querySelectorAll('button')].some(node => node.textContent.trim() === label && !node.disabled), t('reload')); };
    const open = async () => { await page.goto(origin + '/provider-switch'); await panel.waitFor(); await page.waitForFunction(label => [...document.querySelectorAll('button')].some(node => node.textContent.trim() === label && !node.disabled), t('reload')); };
    const calls = credentialCalls(), remote = googleCalls.length; await open(); assert.equal(credentialCalls(), calls); assert.equal(googleCalls.length, remote); await capture('unverified');
    assert.ok(await button('capture').isDisabled()); assert.ok(await row('b').getByRole('button', { name: t('quota'), exact: true }).isEnabled());
    const original = fixture.raw; await row('a').getByRole('button', { name: t('quota'), exact: true }).click(); await panel.getByText('Fixture Plan', { exact: true }).waitFor(); await capture('unverified-quota'); assert.equal(fixture.raw, original); assert.equal(credentialCalls(), calls);
    await row('b').getByRole('button', { name: t('remove'), exact: true }).click(); await page.getByRole('dialog').waitFor(); assert.ok((await page.getByRole('dialog').innerText()).includes('b@example.test')); await capture('remove-confirm'); await page.getByRole('dialog').getByRole('button', { name: t('remove'), exact: true }).click(); await row('b').waitFor({ state: 'hidden' }); await capture('unverified-removed'); assert.equal(fixture.raw, original); assert.equal(credentialCalls(), calls);
    await fresh({ blank: true, unknown: true }); const beforeUnknown = googleCalls.length; await open(); await panel.getByText(t('unknown'), { exact: true }).waitFor(); await capture('unknown'); assert.equal(googleCalls.length, beforeUnknown);
    await button('capture').click(); await row('a').waitFor(); await capture('captured');
    await edit(state => { state.accounts.b = account('b', true); }); await reload(); await row('b').waitFor(); fixture.raw = windows.encode(credential('c'));
    await row('b').getByRole('button', { name: t('switch'), exact: true }).click(); await panel.getByRole('alert').filter({ hasText: t('error.changed') }).waitFor(); await capture('native-changed'); assert.equal(windows.decode(fixture.raw).token.access_token, 'fixture-access-c'); await reload();
    delayNative = true; const writtenBefore = nativeCalls.filter(call => call.operation === 'write').length; await row('b').getByRole('button', { name: t('switch'), exact: true }).click(); await panel.getByText(t('switching'), { exact: true }).waitFor(); await capture('switching'); delayNative = false;
    await row('b').getByRole('button', { name: t('current'), exact: true }).waitFor(); await capture('switched'); assert.equal(nativeCalls.filter(call => call.operation === 'write').length, writtenBefore + 1); assert.equal(windows.decode(fixture.raw).id_token, undefined); assert.ok(JSON.parse(await fs.readFile(path.join(fixture.root, 'agy-accounts.json'))).accounts.b.credential.id_token.length > 2560);
    await edit(state => { state.accounts.b.credential.token.expiry = '2000-01-01'; }); await reload(); googleMode = 'expired'; const nativeBeforeQuota = credentialCalls(); await row('b').getByRole('button', { name: t('quota'), exact: true }).click(); await panel.getByRole('alert').filter({ hasText: t('error.expired') }).waitFor(); await capture('expired'); assert.equal(credentialCalls(), nativeBeforeQuota); await reload(); await row('b').getByText(t('reauth'), { exact: true }).waitFor(); await capture('needs-reauth'); googleMode = 'current';
    await fixture.service.close(); fixture.service = service(fixture, phase => { if (phase === 'written') throw new Error('isolated written-switch interruption'); });
    await row('a').getByRole('button', { name: t('switch'), exact: true }).click(); await panel.getByRole('region', { name: t('recovery_title'), exact: true }).waitFor(); await capture('pending-signal'); assert.ok(await button('recover').isDisabled());
    await fixture.service.close(); fixture.service = service(fixture); await reload(); await button('recover').waitFor(); await capture('recovery'); await button('recover').focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab'); await capture('recovery-focus');
    fixture.raw = windows.encode(credential('c')); await reload(); await button('recover').click(); await panel.getByRole('alert').filter({ hasText: t('error.conflict') }).waitFor(); await capture('recovery-conflict');
    const outside = fixture.raw, beforeKeep = nativeCalls.filter(call => call.operation === 'write').length; await button('keep_current').click(); await page.getByRole('dialog').waitFor(); await capture('keep-dialog'); await page.getByRole('dialog').getByRole('button', { name: t('keep_current'), exact: true }).click(); await panel.getByRole('region', { name: t('recovery_title'), exact: true }).waitFor({ state: 'hidden' }); await capture('kept-current'); assert.equal(fixture.raw, outside); assert.equal(nativeCalls.filter(call => call.operation === 'write').length, beforeKeep);
    const beforeLogin = googleCalls.length; await button('add').click(); await panel.getByText(t('waiting'), { exact: true }).waitFor(); await capture('login-pending'); assert.equal(googleCalls.length, beforeLogin); await panel.getByRole('button', { name: dictionaries[locale]['shared.cancel'], exact: true }).click(); await panel.getByText(t('waiting'), { exact: true }).waitFor({ state: 'hidden' }); await capture('login-canceled');
    await button('add').click(); const link = new URL(await panel.getByRole('link', { name: t('browser'), exact: true }).getAttribute('href')), callback = new URL(link.searchParams.get('redirect_uri')); callback.searchParams.set('state', link.searchParams.get('state')); callback.searchParams.set('code', 'fixture-approved-code');
    delayToken = true; const approving = fetch(callback); await panel.getByText(t('saving'), { exact: true }).waitFor(); await capture('login-saving'); delayToken = false; assert.equal((await approving).status, 200); await row('d').waitFor(); await capture('account-added'); assert.equal(fixture.raw, outside);
    await fixture.service.close(); fixture.service = service(fixture, phase => { if (phase === 'written') throw new Error('isolated second interruption'); }); await row('a').getByRole('button', { name: t('switch'), exact: true }).click(); await panel.getByRole('region', { name: t('recovery_title'), exact: true }).waitFor();
    const oldRoot = fixture.root; await fixture.service.close(); fixture.root = await fs.mkdtemp(path.join(temporary, 'another-scope-')); await fs.writeFile(path.join(fixture.root, 'agy-accounts.json'), JSON.stringify({ version: 1, accounts: {}, dismissed: [] }), { mode: 0o600 }); fixture.service = service(fixture); await open(); await panel.getByText(t('recovery_other_scope'), { exact: true }).waitFor(); assert.ok(await button('recover').isDisabled()); await capture('other-scope');
    await fixture.service.close(); fixture.root = oldRoot; fixture.service = service(fixture); await open(); await button('recover').click(); await panel.getByRole('region', { name: t('recovery_title'), exact: true }).waitFor({ state: 'hidden' });
    await edit(state => { state.accounts.b.requiresReauth = false; state.accounts.b.credential.token.refresh_token = 'fixture-oversized-' + 'x'.repeat(3000); }); await reload();
    const beforeSize = fixture.raw, sizeWrites = nativeCalls.filter(call => call.operation === 'write').length;
    await row('b').getByRole('button', { name: t('switch'), exact: true }).click(); await panel.getByRole('alert').filter({ hasText: t('error.size') }).waitFor(); await capture('credential-size'); assert.equal(fixture.raw, beforeSize); assert.equal(nativeCalls.filter(call => call.operation === 'write').length, sizeWrites);
    await edit(state => { state.accounts.b.credential.token.refresh_token = 'fixture-refresh-b'; }); await reload();
    fixture.failRead = true; await reload(); await panel.getByText(t('error.unavailable'), { exact: true }).waitFor(); assert.ok(await button('capture').isDisabled()); assert.ok(await row('b').getByRole('button', { name: t('quota'), exact: true }).isEnabled()); await capture('native-unavailable'); fixture.failRead = false; await reload();
    await edit(state => { for (let i = Object.keys(state.accounts).length; i < 64; i++) { const id = 'fixture-user-' + i + '-' + 'long-name-'.repeat(10); state.accounts[id] = account(id); } }); await reload(); assert.equal((await fixture.service.inventory()).accounts.length, 64); await capture('large');
    const last = panel.getByRole('listitem').last(); await last.getByRole('button', { name: t('quota'), exact: true }).focus(); await capture('large-last');
    await last.getByRole('button', { name: t('remove'), exact: true }).click(); await page.getByRole('dialog').waitFor(); assert.ok((await page.getByRole('dialog').innerText()).includes('fixture-user-63-')); await capture('long-remove-confirm'); await page.getByRole('dialog').getByRole('button', { name: dictionaries[locale]['shared.cancel'], exact: true }).click();
    assert.ok(await last.evaluate(node => { const box = node.getBoundingClientRect(), list = node.parentElement.getBoundingClientRect(); return box.top >= list.top - 1 && box.bottom <= list.bottom + 1; }));
    assertions.push({ locale, theme, width, productionBuild: true, realAccountHandlers: true, injectedWindowsBackend: true, noStatusNetwork: true, nativeLoginPreservedByQuotaRemovalLogin: true, outsideRecoveryPreserved: true, windowsHardwareVerified: false });
    await context.close();
  }
  assert.deepEqual(errors, []); assert.ok(requests.every(row => row.authenticated));
} catch (error) { console.error(error); if (page) await page.screenshot({ path: path.join(out, 'failure.png'), fullPage: true }); process.exitCode = 1; }
finally {
  await fs.writeFile(path.join(out, 'results.json'), JSON.stringify({ captures, requests, nativeCalls, googleCalls, errors, assertions, syntheticData: true, windowsHardwareVerified: false }, null, 2));
  await fixture?.service.close(); await browser?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(temporary, { recursive: true, force: true });
}
