// Real provider API, private native configuration and production UI; no model
// service or cloud login is invoked during this editor acceptance.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), require = createRequire(path.join(root, 'dashboard/package.json'));
const { chromium } = require('playwright'), originalHome = os.homedir(), home = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-kimi-options-ui-'));
os.homedir = () => home; process.env.HOME = home; process.env.USERPROFILE = home;
for (const [key, suffix] of Object.entries({ CODEX_HOME: '.codex', PI_CODING_AGENT_DIR: '.pi/agent', DSH_HOME: '.dsh', KIMI_CODE_HOME: '.kimi-code', TOKENTRACKER_GROK_HOME: '.grok', TOKENTRACKER_ANTIGRAVITY_HOME: '.antigravity', ZCODE_HOME: '.zcode', TOKENTRACKER_OPENCLAW_HOME: '.openclaw' })) process.env[key] = path.join(home, suffix);
delete process.env.KIMI_MODEL_THINKING_EFFORT;
const kimi = require(path.join(root, 'src/lib/provider-switch/kimi'));
const configFile = path.join(home, '.kimi-code/config.toml'), queuePath = path.join(home, '.tokentracker/tracker/queue.jsonl');
await fs.mkdir(path.dirname(queuePath), { recursive: true }); await fs.writeFile(queuePath, ''); await fs.mkdir(path.dirname(configFile), { recursive: true });
const handler = require(path.join(root, 'src/lib/local-api')).createLocalApiHandler({ queuePath });
const out = path.join(root, '.impeccable/review/20261118/kimi-options'); await fs.mkdir(out, { recursive: true });
const captures = [], errors = [], calls = [];
const model = { provider: 'fixture', model: 'fixture-model', max_context_size: 8192, capabilities: ['thinking'], support_efforts: ['medium', 'high'], off_effort: 'none' };
const baseDoc = { providers: { fixture: { type: 'openai', base_url: 'https://fixture.invalid/v1', api_key: 'fixture-private-key' } }, models: { main: model, worker: model }, default_model: 'main', thinking: { enabled: true, effort: 'high', keep: 'native' }, secondary_model: { default_model: 'worker', models: { main: 'primary', worker: 'review' }, default_effort: 'high', future_setting: 'retain' } };
let delayed = false, outsideEdit = false;
const json = (res, data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost'), p = url.pathname;
  try {
    if (p.startsWith('/_vercel/')) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(''); }
    if (p.startsWith('/api/provider-switch/') || p === '/api/local-auth') {
      if (p.endsWith('/kimi/runtime-options')) { calls.push(req.method); if (delayed) await new Promise(resolve => setTimeout(resolve, 800)); if (outsideEdit && req.method === 'PUT') { outsideEdit = false; await fs.appendFile(configFile, '\n# outside native edit\n'); } }
      return handler(req, res, url);
    }
    if (p.startsWith('/api/')) return json(res, { ok: true, records: [], keys: [], tags: [], initialization: { phase: 'ready' } });
    if (p.startsWith('/functions/')) return json(res, { ok: true, rows: [], data: [] });
    const dist = path.join(root, 'dashboard/dist'), file = path.resolve(dist, '.' + p);
    if (!file.startsWith(dist + path.sep)) return json(res, { error: 'Forbidden' }, 403);
    const stat = await fs.stat(file).catch(() => null), target = stat?.isFile() ? file : path.join(dist, 'index.html');
    res.writeHead(200, { 'content-type': target.endsWith('.js') ? 'text/javascript' : target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : 'text/html' }); res.end(await fs.readFile(target));
  } catch (error) { if (!res.writableEnded) json(res, { error: error.message }, 500); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const origin = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.AITOOL_ACCEPTANCE_CHROME || path.join(originalHome, '.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell');
const browser = await chromium.launch({ headless: true, executablePath });
const dictionaries = Object.fromEntries(await Promise.all(['zh', 'zh-TW'].map(async locale => [locale, Object.assign({}, ...await Promise.all(['core', 'dashboard', 'marketing'].map(async namespace => JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/${namespace}.json`))))))])));
try {
  for (const locale of ['zh', 'zh-TW']) for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
    await fs.writeFile(configFile, kimi.serializeDocument(baseDoc), { mode: 0o600 }); delayed = false; outsideEdit = false;
    const context = await browser.newContext({ viewport: { width, height: 1400 }, reducedMotion: 'reduce' });
    await context.addInitScript(({ locale, theme }) => { localStorage.setItem('tokentracker-locale', locale); localStorage.setItem('tokentracker-theme', theme); }, { locale, theme });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message));
    const t = key => { const value = dictionaries[locale][key] || ({ 'pswitch.tab.kimi': 'Kimi Code', 'pswitch.tab.codex': 'Codex CLI' })[key]; assert.ok(value, key); return value; };
    const capture = async (name, focused) => {
      await page.evaluate(() => { document.scrollingElement.scrollTo(0, 0); document.getElementById('app-main-content')?.scrollTo(0, 0); });
      if (focused) await focused.scrollIntoViewIfNeeded();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const file = path.join(out, `${name}-${locale}-${theme}-${width}.png`); await page.screenshot({ path: file, fullPage: true, animations: 'disabled' }); captures.push({ name, locale, theme, width, file });
    };
    await page.goto(origin + '/provider-switch'); delayed = true;
    await page.getByRole('tab', { name: t('pswitch.tab.kimi'), exact: true }).click();
    const panel = page.locator('details').filter({ hasText: t('pswitch.kimi.options.title') });
    await panel.locator('summary').click(); await panel.getByText(t('shared.loading'), { exact: true }).waitFor(); await capture('loading'); delayed = false;
    const thinking = panel.getByRole('combobox', { name: t('pswitch.kimi.options.thinking'), exact: true });
    await thinking.waitFor(); await capture('pool');
    await thinking.click(); await page.getByRole('option', { name: t('pswitch.kimi.options.off'), exact: true }).click();
    const effort = panel.getByRole('combobox', { name: t('pswitch.kimi.options.main_effort'), exact: true }); assert.equal(await effort.isDisabled(), true); await capture('disabled');
    await panel.getByRole('button', { name: t('shared.cancel'), exact: true }).click();
    await panel.getByLabel('worker', { exact: true }).uncheck();
    assert.equal(await panel.getByRole('button', { name: t('pswitch.kimi.options.save'), exact: true }).isDisabled(), true); await capture('invalid-pool');
    await panel.getByLabel('worker', { exact: true }).check();
    const emptyPurpose = panel.getByLabel(t('pswitch.kimi.options.description').replace('{{model}}', 'worker'));
    assert.equal(await emptyPurpose.inputValue(), '');
    assert.equal(await panel.getByText(t('pswitch.kimi.options.purpose'), { exact: true }).count(), 2); await capture('empty-purpose');
    await panel.getByRole('button', { name: t('shared.cancel'), exact: true }).click();
    const purpose = panel.getByLabel(t('pswitch.kimi.options.description').replace('{{model}}', 'worker'));
    await purpose.fill('new reviewed purpose');
    assert.equal(await page.getByLabel(t('config_directory.path'), { exact: true }).isDisabled(), true);
    await page.getByRole('tab', { name: t('pswitch.tab.codex'), exact: true }).click();
    const guard = page.getByRole('dialog'); await guard.waitFor(); await capture('unsaved-guard');
    await guard.getByRole('button', { name: t('shared.unsaved.keep_editing'), exact: true }).click();
    assert.equal(await purpose.inputValue(), 'new reviewed purpose'); delayed = true;
    await panel.getByRole('button', { name: t('pswitch.kimi.options.save'), exact: true }).click(); await panel.getByText(t('pswitch.action.saving'), { exact: true }).first().waitFor(); await capture('saving'); delayed = false;
    await panel.getByText(t('pswitch.kimi.options.saved'), { exact: true }).waitFor();
    assert.equal(kimi.parseDocument(await fs.readFile(configFile, 'utf8')).secondary_model.models.worker, 'new reviewed purpose'); await capture('saved');
    await purpose.fill('retained conflict draft'); outsideEdit = true;
    await panel.getByRole('button', { name: t('pswitch.kimi.options.save'), exact: true }).click();
    await panel.getByRole('alert').waitFor(); assert.equal(await purpose.inputValue(), 'retained conflict draft'); assert.equal(await panel.getByRole('button', { name: t('pswitch.action.reload'), exact: true }).isDisabled(), true); await capture('conflict'); await capture('conflict-focused', panel.getByRole('alert'));
    assert.ok((await fs.readFile(configFile, 'utf8')).includes('# outside native edit'));
    await panel.getByRole('button', { name: t('shared.cancel'), exact: true }).click(); delayed = true; await panel.getByRole('button', { name: t('pswitch.action.reload'), exact: true }).click();
    await panel.getByText(t('shared.loading'), { exact: true }).waitFor(); assert.equal(await panel.getByText(t('pswitch.action.saving'), { exact: true }).count(), 0); await capture('reload'); delayed = false;
    await panel.getByRole('button', { name: t('pswitch.kimi.options.reset'), exact: true }).click(); await capture('inheritance'); await capture('actions-focused', panel.getByRole('button', { name: t('pswitch.action.reload'), exact: true }));
    await panel.getByRole('button', { name: t('pswitch.kimi.options.save'), exact: true }).click(); await panel.getByText(t('pswitch.kimi.options.saved'), { exact: true }).waitFor();
    const doc = kimi.parseDocument(await fs.readFile(configFile, 'utf8')); assert.equal(doc.thinking.enabled, undefined); assert.equal(doc.thinking.effort, undefined); assert.equal(doc.thinking.keep, 'native'); assert.equal(doc.secondary_model.future_setting, 'retain'); assert.deepEqual(JSON.parse(JSON.stringify(doc.providers)), baseDoc.providers);
    for (let i = 0; i < 100 && !await thinking.evaluate(el => el === document.activeElement); i++) await page.keyboard.press('Tab');
    assert.equal(await thinking.evaluate(el => el === document.activeElement && el.matches(':focus-visible')), true); await capture('keyboard');
    const noOff = structuredClone(baseDoc); delete noOff.models.main.off_effort;
    await fs.writeFile(configFile, kimi.serializeDocument(noOff));
    await panel.getByRole('button', { name: t('pswitch.action.reload'), exact: true }).click();
    await panel.getByText(t('pswitch.kimi.options.error.always'), { exact: true }).waitFor(); await capture('off-unavailable');
    await fs.writeFile(configFile, '');
    await panel.getByRole('button', { name: t('pswitch.action.reload'), exact: true }).click();
    await panel.getByText(t('pswitch.kimi.options.main').replace('{{model}}', t('shared.placeholder.short')), { exact: true }).waitFor();
    const poolToggle = panel.getByLabel(t('pswitch.kimi.options.pool'), { exact: true }); await poolToggle.check();
    await panel.getByText(t('pswitch.kimi.options.empty'), { exact: true }).waitFor(); await capture('empty-pool');
    await context.close();
  }
  assert.deepEqual(errors, []); await fs.writeFile(path.join(out, 'results.json'), JSON.stringify({ captures, errors, calls, evidence: 'actual authenticated provider API and native private fixtures; no inference or login' }, null, 2));
  console.log(JSON.stringify({ captures: captures.length, errors, calls: calls.length, out }));
} catch (error) { const page = browser.contexts().at(-1)?.pages().at(-1); if (page) { await page.screenshot({ path: path.join(out, 'failed-run.png'), fullPage: true }); await fs.writeFile(path.join(out, 'failed-run.txt'), JSON.stringify({ error: error.message, errors, body: await page.locator('body').innerText() }, null, 2)); } throw error; }
finally { await browser.close(); await handler.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(home, { recursive: true, force: true }); }
