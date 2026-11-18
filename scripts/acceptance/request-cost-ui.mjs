// Built dashboard and actual local usage/cost APIs, with isolated synthetic
// pricing, records and balances. No installed core or live history changes.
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
const originalHome = os.homedir(), home = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-cost-ui-'));
os.homedir = () => home;
const { handleProxyApiRequest } = require(path.join(root, 'src/lib/proxy/api'));
const paths = require(path.join(root, 'src/lib/proxy/paths'));
const out = path.join(root, '.impeccable/review/20261118/request-cost');
await fs.mkdir(out, { recursive: true });
await fs.mkdir(paths.usageDir, { recursive: true });
const now = Date.now(), timestamp = new Date(now - 1000).toISOString(), sourceHash = 'a'.repeat(64);
const models = {
  ...Object.fromEntries(require(path.join(root, 'src/lib/proxy/pricing')).flattenModelsDev({ fixture: { models: {
    'fixture-missing-cache': { cost: { input: 1, output: 2 } }, 'fixture-missing-output': { cost: { input: 1 } },
    'fixture-explicit-zero': { cost: { input: 0, output: 0, cache_read: 0, cache_write: 0 } },
  } } })),
  'claude-opus-5': { input: 5, output: 25, cacheRead: .5, cacheWrite: 6.25 },
  'claude-opus-5-fast': { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  'gpt-5.4': { input: 2.5, output: 15, cacheRead: .25, cacheWrite: 0 },
};
const records = [
  { id: 'shared-connection', request_id: 'shared-connection', execution_id: 'ordinary', model: 'fixture-standard', response_model: 'claude-opus-5', executor_type: 'claude', response_service_tier: 'default', service_tier: 'priority', effective_service_tier: 'priority' },
  { id: 'shared-connection', request_id: 'shared-connection', execution_id: 'fast', model: 'fixture-fast', response_model: 'claude-opus-5', executor_type: 'claude', upstream_service_tier: 'fast' },
  { id: 'unknown', execution_id: 'unknown', model: 'fixture-unverified-priority-model-with-long-routing-identity', response_model: 'gpt-5.4', executor_type: 'openai', response_service_tier: 'priority' },
].map(value => ({ ...value, timestamp, provider: 'fixture', source_hash: sourceHash, failed: false,
  latencyMs: 1200, ttftMs: 100, tokens: { inputTokens: 10000, outputTokens: 1000, totalTokens: 11000 } }));
records.push(...[
  { model: 'fixture-missing-cache', tokens: { inputTokens: 100, cacheReadTokens: 100, outputTokens: 0, totalTokens: 100 } },
  { model: 'fixture-missing-output', tokens: { inputTokens: 0, outputTokens: 100, totalTokens: 100 } },
  { model: 'fixture-explicit-zero', tokens: { inputTokens: 100, outputTokens: 100, totalTokens: 200 } },
].map(value => ({ ...value, id: value.model, execution_id: value.model, timestamp, provider: 'fixture', source_hash: sourceHash, failed: false, executor_type: 'openai', response_service_tier: 'default' })));
await fs.writeFile(path.join(paths.usageDir, 'records-' + timestamp.slice(0, 10) + '.jsonl'), records.map(value => JSON.stringify(value)).join('\n') + '\n');
await fs.writeFile(paths.pricingPath, JSON.stringify({ version: 2, rateEvidenceVersion: 1, fetchedAt: now, models }));
await fs.writeFile(paths.settingsPath, JSON.stringify({ autoStart: false, budgets: { enabled: true, dailyLimitUsd: 10, monthlyLimitUsd: 100 } }));
await fs.writeFile(path.join(paths.proxyRoot, 'manual-balances.json'), JSON.stringify({ version: 1, entries: [{ id: 'balance', provider: 'fixture', sourceHash, name: 'Synthetic balance', currency: 'USD', usdPerUnit: 1, capturedAt: now - 2000, credits: [{ amount: 10, expiresAt: null }] }] }), { mode: 0o600 });
let failNext = false, page;
const captures = [], errors = [], requests = [];
const json = (res, value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost'), p = url.pathname;
  try {
    if (p.startsWith('/_vercel/')) { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end('/* synthetic */'); return; }
    if (p === '/api/local-auth') return json(res, { token: 'synthetic-auth' });
    if (p.startsWith('/api/proxy/usage/') || p === '/api/proxy/budget' || p === '/api/proxy/manual-balances') {
      requests.push(req.url);
      if (p.endsWith('/records')) {
        if (failNext) { failNext = false; return json(res, { ok: false, error: 'Synthetic offline' }, 503); }
        await new Promise(resolve => setTimeout(resolve, 900));
      }
      return handleProxyApiRequest(req, res, url, { isAuthorizedLocalMutation: () => true });
    }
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
const executablePath = process.env.AITOOL_ACCEPTANCE_CHROME || path.join(originalHome, '.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell');
const browser = await chromium.launch({ headless: true, executablePath });
const dictionaries = Object.fromEntries(await Promise.all(['zh', 'zh-TW'].map(async locale => [locale, { ...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/core.json`))), ...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/dashboard.json`))) }])));
try {
  const payload = await (await fetch(base + '/api/proxy/usage/records?includeStats=1')).json();
  assert.equal(payload.stats.total_cost_usd, null); assert.equal(payload.stats.unpriced_cost_count, 3);
  assert.equal(payload.records.find(value => value.model === 'fixture-missing-cache').costUsd, null);
  assert.equal(payload.records.find(value => value.model === 'fixture-missing-output').costUsd, null);
  assert.equal(payload.records.find(value => value.model === 'fixture-explicit-zero').costUsd, 0);
  const ordinary = payload.records.find(value => value.execution_id === 'ordinary'), fast = payload.records.find(value => value.execution_id === 'fast');
  assert.equal(ordinary.costUsd, .075); assert.equal(fast.costUsd, .15); assert.equal(ordinary.costEstimate.tier, 'default');
  const balance = await (await fetch(base + '/api/proxy/manual-balances')).json();
  assert.equal(balance.entries[0].historyIncomplete, false); assert.equal(balance.entries[0].unpriced, 3); assert.equal(balance.entries[0].remaining, null);
  for (const locale of ['zh', 'zh-TW']) for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'reduce', acceptDownloads: true });
    await context.addInitScript(({ locale, theme }) => { localStorage.setItem('tokentracker-locale', locale); localStorage.setItem('tokentracker-theme', theme); }, { locale, theme });
    await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    page = await context.newPage(); page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(error.message));
    const t = (key, params = {}) => { assert.ok(dictionaries[locale][key], key); return dictionaries[locale][key].replace(/\{\{(\w+)\}\}/g, (_, key) => params[key] ?? ''); };
    const capture = async (name, focus) => {
      await page.evaluate(() => { document.scrollingElement.scrollTo(0, 0); document.getElementById('app-main-content')?.scrollTo(0, 0); });
      if (focus) await focus.evaluate(node => node.scrollIntoView({ block: 'center', inline: 'nearest' }));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const file = path.join(out, `${name}-${locale}-${theme}-${width}.png`);
      await page.screenshot({ path: file, fullPage: true, animations: 'disabled' }); captures.push({ name, locale, theme, width, file });
    };
    await page.goto(base + '/proxy#requests');
    await page.getByText(t('proxy.loading'), { exact: true }).first().waitFor(); await capture('loading');
    await page.getByText(t('proxy.requests.cost_incomplete', { count: 3 }), { exact: true }).waitFor();
    await capture('partial', page.getByText(t('proxy.requests.cost_incomplete', { count: 3 }), { exact: true }));
    await page.getByRole('button', { name: t('proxy.requests.detail.toggle', { model: 'fixture-standard' }), exact: true }).click();
    const detail = page.getByRole('region', { name: t('proxy.requests.detail.title'), exact: true });
    await detail.getByText('default', { exact: true }).first().waitFor();
    assert.equal(await detail.getByText('priority', { exact: true }).count(), 0);
    await detail.getByText(payload.records[0].costEstimate.revision, { exact: true }).waitFor();
    await capture('detail', detail.getByText(t('proxy.requests.detail.priceTime'), { exact: true }));
    await page.getByText(t('proxy.manual_balance.title'), { exact: true }).click();
    await page.getByText(t('proxy.manual_balance.price_incomplete'), { exact: true }).waitFor();
    await capture('balance', page.getByText(t('proxy.manual_balance.price_incomplete'), { exact: true }));
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: t('proxy.requests.export'), exact: true }).click();
    const download = await downloadPromise, csv = await fs.readFile(await download.path(), 'utf8');
    assert.ok(csv.includes('"actual_service_tier"')); assert.ok(csv.includes('"execution_id"'));
    assert.ok(csv.includes('"default","estimated"')); assert.ok(csv.includes('"priority","unpriced"'));
    assert.ok(csv.includes('"default","unpriced"')); assert.ok(csv.includes('"fixture-explicit-zero"'));
    await page.getByRole('combobox', { name: t('proxy.requests.filter.model'), exact: true }).fill('claude-opus-5');
    await page.getByRole('button', { name: t('proxy.requests.detail.toggle', { model: 'fixture-fast' }), exact: true }).waitFor();
    await page.getByText('$0.225', { exact: true }).waitFor();
    assert.equal(await page.getByText(t('proxy.requests.cost_incomplete', { count: 3 }), { exact: true }).count(), 0);
    await capture('priced-filter', page.getByText('$0.225', { exact: true }));
    await page.getByRole('combobox', { name: t('proxy.requests.filter.model'), exact: true }).fill('no-fixture-match');
    await page.getByText(t('proxy.requests.no_matches'), { exact: true }).waitFor(); await capture('empty', page.getByText(t('proxy.requests.no_matches'), { exact: true }));
    if (locale === 'zh' && theme === 'light' && width === 1440) {
      await page.getByRole('combobox', { name: t('proxy.requests.filter.model'), exact: true }).fill('');
      await page.getByText(t('proxy.requests.cost_incomplete', { count: 3 }), { exact: true }).waitFor();
      failNext = true;
      await page.getByRole('button', { name: t('proxy.upstream.common.refresh'), exact: true }).click();
      await page.getByText(t('proxy.requests.stale'), { exact: true }).waitFor();
      assert.ok(await page.getByRole('button', { name: t('proxy.requests.detail.toggle', { model: 'fixture-standard' }), exact: true }).count());
    }
    await context.close();
  }
  assert.equal(errors.length, 0, JSON.stringify(errors));
  await fs.writeFile(path.join(out, 'results.json'), JSON.stringify({ captures, errors, requests, synthetic: true, realCostApis: true, csvVerified: true }, null, 2));
  await fs.copyFile(path.join(out, 'partial-zh-light-1440.png'), path.join(out, 'desktop.png'));
  await fs.copyFile(path.join(out, 'detail-zh-dark-390.png'), path.join(out, 'mobile.png'));
  console.log(JSON.stringify({ captures: captures.length, output: out, realCostApis: true }));
} catch (error) { await page?.screenshot({ path: path.join(out, 'failed.png'), fullPage: true }).catch(() => {}); throw error; }
finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); os.homedir = () => originalHome; await fs.rm(home, { recursive: true, force: true }); }
