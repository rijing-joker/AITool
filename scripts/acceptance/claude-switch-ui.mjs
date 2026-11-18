// Built dashboard and real isolated provider API. Native CLI behavior has its
// own acceptance; this harness freezes the cleanup timer only for screenshots.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'dashboard/package.json'));
const { chromium } = require('playwright');
const originalHome = os.homedir, home = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-claude-switch-ui-'));
os.homedir = () => home;
const { handleProviderSwitchApiRequest, switchProvider } = require(path.join(root, 'src/lib/provider-switch/api'));
require(path.join(root, 'src/lib/provider-switch/catalog')).setCodexOfficialModelsForTests([]);
const store = require(path.join(root, 'src/lib/provider-switch/store'));
const profiles = require(path.join(root, 'src/lib/provider-switch/profiles'));
const retractions = require(path.join(root, 'src/lib/provider-switch/claude-env-retraction'));
const out = path.join(root, '.impeccable/review/20261118/claude-retraction');
await fs.mkdir(out, { recursive: true });
const captures = [], errors = [];
let page, ctx;
const json = (res, value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost'), p = url.pathname;
  try {
    if (p.startsWith('/_vercel/')) { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end('/* synthetic */'); return; }
    if (p === '/api/local-auth') return json(res, { token: 'synthetic-auth' });
    if (p.startsWith('/api/provider-switch/')) {
      if (p.endsWith('/switch') && req.method === 'POST') await new Promise(resolve => setTimeout(resolve, 800));
      if (await handleProviderSwitchApiRequest(req, res, url, { isAuthorizedLocalMutation: () => true })) {
        if (p.endsWith('/switch') && req.method === 'POST') retractions.__test.stopTimer(ctx);
        return;
      }
    }
    if (p === '/api/proxy/pricing') return json(res, { ok: true, models: {} });
    if (p.startsWith('/api/')) return json(res, { ok: true, providers: [], records: [], keys: [], tags: [], results: [], initialization: { phase: 'ready' } });
    if (p.startsWith('/functions/')) return json(res, { ok: true, data: [], rows: [], total_tokens: 0, total_cost_usd: 0 });
    const dist = path.join(root, 'dashboard/dist'), file = path.resolve(dist, '.' + p);
    if (!file.startsWith(dist + path.sep)) return json(res, { error: 'Forbidden' }, 403);
    const stat = await fs.stat(file).catch(() => null), target = stat?.isFile() ? file : path.join(dist, 'index.html');
    const type = target.endsWith('.js') ? 'text/javascript' : target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : 'text/html';
    res.writeHead(200, { 'content-type': type }); res.end(await fs.readFile(target));
  } catch (error) { if (!res.destroyed) json(res, { ok: false, error: error.message }, 400); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.AITOOL_ACCEPTANCE_CHROME || path.join(originalHome(), '.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell');
const browser = await chromium.launch({ headless: true, executablePath });
const dictionaries = Object.fromEntries(await Promise.all(['zh', 'zh-TW'].map(async locale => [locale, { ...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/core.json`))), ...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/dashboard.json`))) }])));
try {
  for (const locale of ['zh', 'zh-TW']) for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
    if (ctx) retractions.__test.stopTimer(ctx);
    await fs.rm(home, { recursive: true, force: true }); await fs.mkdir(home);
    await fs.mkdir(path.join(home, '.claude')); await fs.writeFile(path.join(home, '.claude/settings.json'), '{}');
    const a = await store.createProvider('claude', { name: 'Synthetic current provider', category: 'custom', settingsConfig: { env: { ANTHROPIC_AUTH_TOKEN: 'fixture-A', ANTHROPIC_BASE_URL: 'http://127.0.0.1:19191', ANTHROPIC_MODEL: 'claude-opus-4-6', ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-opus-4-6' } } });
    await store.createProvider('claude', { name: 'Synthetic target provider', category: 'custom', settingsConfig: { env: { ANTHROPIC_AUTH_TOKEN: 'fixture-B' } } });
    await switchProvider({ app: 'claude', id: a.id }); ctx = retractions.__test.context();
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'reduce' });
    await context.addInitScript(({ locale, theme }) => { localStorage.setItem('tokentracker-locale', locale); localStorage.setItem('tokentracker-theme', theme); }, { locale, theme });
    await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message));
    const t = key => { assert.ok(dictionaries[locale][key], key); return dictionaries[locale][key]; };
    const capture = async (name, target = null) => {
      await page.evaluate(() => { document.scrollingElement.scrollTo(0, 0); document.getElementById('app-main-content')?.scrollTo(0, 0); });
      if (target) await target.scrollIntoViewIfNeeded();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const file = path.join(out, `${name}-${locale}-${theme}-${width}.png`); await page.screenshot({ path: file, fullPage: true, animations: 'disabled' }); captures.push({ name, locale, theme, width, file });
    };
    await page.goto(base + '/provider-switch'); await page.getByText('Synthetic target provider', { exact: true }).waitFor();
    const buttons = page.getByRole('button', { name: t('pswitch.action.switch'), exact: true });
    for (const button of await buttons.all()) if (await button.isEnabled()) { await button.click(); break; }
    const dialog = page.getByRole('dialog'); await dialog.getByRole('button', { name: t('pswitch.action.switch'), exact: true }).click();
    await capture('switching');
    await page.getByText(t('pswitch.claude.model_restart'), { exact: false }).waitFor(); await capture('restart');
    const closeNotice = page.getByRole('button', { name: t('pswitch.action.close'), exact: true }).first();
    const hitArea = await closeNotice.boundingBox(); assert.ok(hitArea.width >= 40 && hitArea.height >= 40, 'notice touch target');
    for (let i = 0; i < 100 && !await closeNotice.evaluate(el => el === document.activeElement); i++) await page.keyboard.press('Tab');
    assert.equal(await closeNotice.evaluate(el => el === document.activeElement && el.matches(':focus-visible')), true, 'notice close keyboard focus');
    await capture('restart-focused');
    const doc = await retractions.__test.readJournal(ctx), entry = Object.values(doc.entries)[0];
    assert.equal(entry.phase, 'committed'); assert.equal(entry.keys.length, 2);
    const live = JSON.parse(await fs.readFile(ctx.file, 'utf8')); live.env.ANTHROPIC_AUTH_TOKEN = 'outside-edit'; await fs.writeFile(ctx.file, JSON.stringify(live));
    assert.equal((await retractions.__test.cleanup(ctx, entry.generation, entry.writtenAt + 10001)).reason, 'file-changed');
    await page.reload(); await page.getByText(t('pswitch.claude.cleanup_review'), { exact: true }).waitFor(); await capture('review');
    assert.equal(JSON.parse(await fs.readFile(ctx.file, 'utf8')).env.ANTHROPIC_AUTH_TOKEN, 'outside-edit');

    // Prepare explicit empty snapshots, then apply them through both actual
    // UI paths. Restart evidence must survive the profile/bundle responses.
    const disconnected = await fetch(base + '/api/provider-switch/switch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ app: 'claude', id: '', disconnect: true }) });
    assert.equal(disconnected.status, 200);
    await profiles.createProfile({ name: 'Synthetic empty single profile', app: 'claude' });
    await profiles.createProfile({ name: 'Synthetic empty bundle', apps: ['claude', 'codex'] });
    await switchProvider({ app: 'claude', id: a.id }); retractions.__test.stopTimer(ctx);
    await page.reload(); await page.getByRole('button', { name: 'Synthetic empty single profile', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: t('pswitch.profile.apply'), exact: true }).click();
    const profileNotice = page.getByText(t('pswitch.claude.model_restart'), { exact: false }); await profileNotice.waitFor(); await capture('profile-restart');
    retractions.__test.stopTimer(ctx);
    await switchProvider({ app: 'claude', id: a.id }); retractions.__test.stopTimer(ctx);
    await page.reload(); await page.getByRole('button', { name: 'Synthetic empty bundle', exact: true }).click();
    await page.getByRole('button', { name: t('pswitch.profile.bundle_preview'), exact: true }).click();
    await page.getByRole('button', { name: t('pswitch.profile.bundle_apply'), exact: true }).click();
    const bundleNotice = page.getByText(t('pswitch.claude.model_restart'), { exact: false }); await bundleNotice.waitFor(); await capture('bundle-restart', bundleNotice);
    retractions.__test.stopTimer(ctx);
    await context.close();
  }
  assert.equal(errors.length, 0, JSON.stringify(errors));
  await fs.writeFile(path.join(out, 'results.json'), JSON.stringify({ captures, errors, synthetic: true, realProviderApi: true, timerFrozenForRendering: true }, null, 2));
  await fs.copyFile(path.join(out, 'restart-zh-light-1440.png'), path.join(out, 'desktop.png')); await fs.copyFile(path.join(out, 'review-zh-dark-390.png'), path.join(out, 'mobile.png'));
  console.log(JSON.stringify({ captures: captures.length, output: out }));
} catch (error) { await page?.screenshot({ path: path.join(out, 'failed.png'), fullPage: true }).catch(() => {}); throw error; }
finally { if (ctx) retractions.__test.stopTimer(ctx); await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); os.homedir = originalHome; await fs.rm(home, { recursive: true, force: true }); }
