// Built dashboard, real health API and loopback SSE fixtures; no live accounts.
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
const originalHome = os.homedir(), home = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-health-ui-'));
os.homedir = () => home;
const { handleProxyApiRequest } = require(path.join(root, 'src/lib/proxy/api'));
const out = path.join(root, '.impeccable/review/20261118/health');
await fs.mkdir(out, { recursive: true });
const modelNames = ['gemini-fixture-healthy', 'gemini-fixture-reasoning-budget', 'gemini-fixture-failed-long-model-identity-for-mobile', 'gemini-fixture-empty'];
let retry = false, calls = 0, page;
const captures = [], errors = [];
const json = (res, value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
const body = async req => { const chunks = []; for await (const chunk of req) chunks.push(chunk); return JSON.parse(Buffer.concat(chunks).toString() || '{}'); };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost'), p = url.pathname;
  try {
    if (/^\/fixture\/v1beta\/models\//.test(p)) {
      const data = await body(req); calls++;
      assert.equal(data.generationConfig.maxOutputTokens, 256);
      assert.equal(req.headers['x-goog-api-key'], 'fixture-key');
      const model = decodeURIComponent(p.split('/').at(-1).split(':')[0]);
      await new Promise(resolve => setTimeout(resolve, 900));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const event = value => res.write(`data: ${JSON.stringify(value)}\n\n`);
      if (model.includes('healthy') || retry) event({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] });
      else if (model.includes('budget')) { event({ candidates: [{ content: { parts: [{ thought: true, text: 'reason' }] }, finishReason: 'MAX_TOKENS' }] }); event({ usageMetadata: { thoughtsTokenCount: 256, totalTokenCount: 260 } }); }
      else if (model.includes('failed')) event({ error: { message: 'synthetic-secret-that-must-not-be-visible' } });
      else event({ candidates: [{ finishReason: 'STOP', content: { parts: [] } }] });
      res.end(); return;
    }
    if (p.startsWith('/_vercel/')) { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end('/* synthetic */'); return; }
    if (p === '/api/local-auth') return json(res, { token: 'synthetic-auth' });
    if (p === '/api/proxy/provider-health-probe') return handleProxyApiRequest(req, res, url, { isAuthorizedLocalMutation: () => true });
    if (p === '/api/proxy/management-request') {
      const { request } = await body(req);
      const group = { name: 'Synthetic Gemini health', 'base-url': base + '/fixture', models: modelNames.map(name => ({ name })), keys: [{ 'api-key': 'fixture-key' }] };
      return json(res, { ok: true, etag: '"fixture"', value: request.path.endsWith('/api-call') ? { status_code: 200, body: JSON.stringify({ models: modelNames.map(name => ({ name: 'models/' + name })) }) } : request.path === '/config/api-keys/gemini' ? [group] : request.path.startsWith('/config/api-keys/') ? [] : {} });
    }
    if (p === '/api/proxy/opencode-free') return json(res, { enabled: false, selectedModels: [], catalog: { models: [], updatedAt: null } });
    if (p === '/api/proxy/status') return json(res, { ok: true, core: { installed: true, running: true, version: 'fixture', port: 8318, host: '127.0.0.1' }, bridge: { running: true } });
    if (p === '/api/proxy/privacy') return json(res, { ok: true, enabled: false });
    if (p.startsWith('/api/')) return json(res, { ok: true, providers: [], records: [], keys: [], tags: [], results: [], plugins: [], models: [], initialization: { phase: 'ready' }, fields: {}, revision: 'fixture' });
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
const cache = path.join(originalHome, '.cache/ms-playwright');
const executablePath = process.env.AITOOL_ACCEPTANCE_CHROME || (await fs.readdir(cache)).filter(name => /^chromium_headless_shell-/.test(name)).sort().reverse().map(name => path.join(cache, name, 'chrome-headless-shell-linux64/chrome-headless-shell'))[0];
const browser = await chromium.launch({ headless: true, executablePath });
const dictionaries = Object.fromEntries(await Promise.all(['zh', 'zh-TW'].map(async locale => [locale, { ...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/core.json`))), ...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/dashboard.json`))) }])));
try {
  for (const locale of ['zh', 'zh-TW']) for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
    retry = false;
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'reduce' });
    await context.addInitScript(({ locale, theme }) => { localStorage.setItem('tokentracker-locale', locale); localStorage.setItem('tokentracker-theme', theme); }, { locale, theme });
    await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    page = await context.newPage(); page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(error.message));
    const t = key => { assert.ok(dictionaries[locale][key], key); return dictionaries[locale][key]; };
    const capture = async name => {
      await page.evaluate(() => document.scrollingElement.scrollTo(0, 0));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const file = path.join(out, `${name}-${locale}-${theme}-${width}.png`);
      await page.screenshot({ path: file, fullPage: true, animations: 'disabled' }); captures.push({ name, locale, theme, width, file });
    };
    await page.goto(base + '/proxy#upstreams');
    await page.getByRole('button', { name: t('proxy.upstream.provider.gemini'), exact: false }).first().click();
    await page.getByRole('button', { name: t('proxy.upstream.health.action'), exact: true }).click();
    const all = page.getByRole('button', { name: t('proxy.upstream.health.checkAll'), exact: true });
    await all.waitFor(); await page.waitForTimeout(150);
    await all.click(); await capture('loading');
    await page.getByText(t('proxy.upstream.health.budgetDetail'), { exact: true }).waitFor();
    assert.ok(!(await page.getByRole('dialog').innerText()).includes('synthetic-secret'));
    await page.getByRole('button', { name: t('proxy.upstream.health.checkAll'), exact: true }).waitFor();
    const healthy = page.getByRole('dialog').getByText(t('proxy.upstream.health.healthy'), { exact: false }).first(); await healthy.waitFor();
    await capture('results');
    const budgetLabel = page.getByText(t('proxy.upstream.health.budgetExhausted'), { exact: false }).first();
    await budgetLabel.scrollIntoViewIfNeeded(); await capture('budget-focused');
    retry = true;
    const row = page.getByText(modelNames[1], { exact: true }).locator('../..');
    await row.getByRole('button', { name: t('proxy.upstream.health.retryOne'), exact: true }).click();
    await row.getByText(t('proxy.upstream.health.healthy'), { exact: false }).waitFor(); await capture('retry-success');
    await page.getByLabel(t('proxy.upstream.health.search'), { exact: true }).fill('no-fixture-match');
    await page.getByText(t('proxy.upstream.health.noMatch'), { exact: true }).waitFor(); await capture('empty');
    await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await context.close();
  }
  assert.equal(errors.length, 0, JSON.stringify(errors));
  await fs.writeFile(path.join(out, 'results.json'), JSON.stringify({ captures, errors, calls, synthetic: true }, null, 2));
  await fs.copyFile(path.join(out, 'results-zh-light-1440.png'), path.join(out, 'desktop.png'));
  await fs.copyFile(path.join(out, 'results-zh-dark-390.png'), path.join(out, 'mobile.png'));
  console.log(JSON.stringify({ captures: captures.length, calls, output: out }));
} catch (error) { await page?.screenshot({ path: path.join(out, 'failed.png'), fullPage: true }).catch(() => {}); throw error; }
finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); os.homedir = () => originalHome; await fs.rm(home, { recursive: true, force: true }); }
