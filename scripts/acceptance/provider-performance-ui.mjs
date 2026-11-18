// Built Dashboard plus actual local usage/management clients and isolated
// metadata. The loopback native-credential server is a labeled fixture.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const root = process.cwd(), require = createRequire(path.join(root, 'dashboard/package.json'));
const { chromium } = require('playwright'), originalHome = os.homedir(), home = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-performance-ui-'));
os.homedir = () => home;
const { handleProxyApiRequest } = require(path.join(root, 'src/lib/proxy/api'));
const paths = require(path.join(root, 'src/lib/proxy/paths')), { sha256Hex } = require(path.join(root, 'src/lib/proxy/usage-record'));
const out = path.join(root, '.impeccable/review/20261118/provider-performance'); await fs.mkdir(out, { recursive: true }); await fs.mkdir(paths.usageDir, { recursive: true });
const now = Date.now(), timestamp = new Date(now - 1000).toISOString(), model = 'compare-fixture-v1';
const credentialFiles = Array.from({ length: 25 }, (_, i) => ({ auth_index: `FixtureNative${i}`, note: i === 0 ? 'fixture.reviewed@example.com' : `Fixture supplier ${i} with a long native remark that wraps on a phone` }));
const rows = [];
for (let source = 0; source < 25; source++) for (let call = 0; call < (source === 0 ? 25 : 1); call++) {
  rows.push({ id: `fixture-${source}-${call}`, request_id: `fixture-request-${source}-${call}`, execution_id: `fixture-execution-${source}-${call}`, timestamp: new Date(now - 1000 - (25 - call) * 1000).toISOString(),
    provider: 'codex', model: call === 0 ? 'fixture-requested-alias' : model, response_model: model, source_hash: sha256Hex(`fixture-source-${source}`), auth_index: `FixtureNative${source}`,
    failed: source === 0 && call >= 23, canceled: source === 0 && call === 24, failure_status: source === 0 && call === 23 ? 500 : source === 0 && call === 24 ? 499 : 0,
    latencyMs: source === 0 ? 1100 : 2100 + source * 100, ttftMs: source === 0 ? 100 : 200, tokens: { inputTokens: 25, outputTokens: source === 0 && call >= 23 ? 0 : 200, totalTokens: 225 } });
}
rows.push({ id: 'fixture-unknown', execution_id: 'unknown-execution', timestamp, model: 'unknown-fixture-model-with-a-long-native-identity-that-wraps-on-a-phone', provider: 'unknown-fixture', latencyMs: 120, ttftMs: 100, tokens: { outputTokens: 100 } },
  { id: 'fixture-legacy', execution_id: 'legacy-execution', timestamp, model, provider: 'codex', source_hash: sha256Hex('fixture-source-0'), latencyMs: 120, ttftMs: 100, tokens: { outputTokens: 100 } },
  { id: 'fixture-short', execution_id: 'short-execution', timestamp, model: 'short-fixture-model', provider: 'codex', source_hash: sha256Hex('fixture-short'), auth_index: 'FixtureNative0', latencyMs: 120, ttftMs: 100, tokens: { outputTokens: 99 } });
const recordFile = path.join(paths.usageDir, 'records-' + timestamp.slice(0, 10) + '.jsonl'), serialized = rows.map(JSON.stringify).join('\n') + '\n';
await fs.writeFile(recordFile, serialized); await fs.writeFile(paths.settingsPath, JSON.stringify({ autoStart: false, managementKey: 'fixture-management-key' }), { mode: 0o600 });
await fs.writeFile(path.join(paths.usageDir, 'records-' + new Date(now - 86400000).toISOString().slice(0, 10) + '.jsonl'), '');
await fs.writeFile(paths.pricingPath, JSON.stringify({ version: 2, fetchedAt: now, models: {} }));
let gate = null, release = null, failNext = false, page, managementCalls = 0;
const captures = [], errors = [], calls = [];
const json = (res, body, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const native = http.createServer((req, res) => {
  assert.equal(req.headers.authorization, 'Bearer fixture-management-key'); assert.equal(req.url, '/v8/management/credentials'); managementCalls++; json(res, { files: credentialFiles });
});
await new Promise(resolve => native.listen(0, '127.0.0.1', resolve));
await fs.writeFile(paths.configPath, `server:\n  port: ${native.address().port}\napi-keys: []\n`);
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1'), p = url.pathname;
  try {
    if (p.startsWith('/_vercel/')) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(''); }
    if (p === '/api/local-auth') return json(res, { token: 'fixture-auth' });
    if (p.startsWith('/api/proxy/usage/') || p === '/api/proxy/budget' || p === '/api/proxy/manual-balances' || p === '/api/proxy/privacy') {
      if (p.endsWith('/provider-performance')) { calls.push(req.url); if (gate) await gate; if (failNext) { failNext = false; return json(res, { ok: false, error: 'Fixture read unavailable' }, 503); } }
      return handleProxyApiRequest(req, res, url, { isAuthorizedLocalMutation: () => true });
    }
    if (p === '/api/proxy/status') return json(res, { ok: true, core: { installed: true, running: true, version: 'fixture', port: native.address().port }, bridge: { running: true } });
    if (p.startsWith('/api/')) return json(res, { ok: true, providers: [], records: [], keys: [], tags: [], results: [], plugins: [], models: [], initialization: { phase: 'ready' }, fields: {}, revision: 'fixture' });
    if (p.startsWith('/functions/')) return json(res, { ok: true, data: [], rows: [], total_tokens: 0, total_cost_usd: 0 });
    const dist = path.join(root, 'dashboard/dist'), file = path.resolve(dist, '.' + p); if (!file.startsWith(dist + path.sep)) return json(res, { error: 'Forbidden' }, 403);
    const stat = await fs.stat(file).catch(() => null), target = stat?.isFile() ? file : path.join(dist, 'index.html');
    res.writeHead(200, { 'content-type': target.endsWith('.js') ? 'text/javascript' : target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : 'text/html' }); res.end(await fs.readFile(target));
  } catch (error) { if (!res.writableEnded && !res.destroyed) json(res, { error: error.message }, 500); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const origin = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.AITOOL_ACCEPTANCE_CHROME || path.join(originalHome, '.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell');
const browser = await chromium.launch({ headless: true, executablePath });
const dictionaries = Object.fromEntries(await Promise.all(['zh', 'zh-TW'].map(async locale => [locale, Object.assign({}, ...await Promise.all(['core', 'dashboard'].map(async ns => JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/${ns}.json`))))))])));
try {
  const payload = await (await fetch(origin + '/api/proxy/usage/provider-performance')).json(); assert.equal(payload.attempts, 52); assert.equal(payload.total_groups, 28);
  const first = payload.groups.find(group => group.attempts === 25); assert.equal(first.rank, 1); assert.equal(first.speed_samples, 23); assert.equal(first.failures, 1); assert.equal(first.canceled, 1);
  const legacy = (await (await fetch(origin + '/api/proxy/usage/provider-performance?page=1')).json()).groups.find(group => group.attribution === 'hash-only'); assert.equal(legacy.rank, null); assert.equal(legacy.attempts, 1);
  const detail = await (await fetch(origin + `/api/proxy/usage/provider-performance?selected_group=${first.id}&offset=0`)).json(); assert.deepEqual(detail.detail.group, first); assert.equal(detail.detail.total, 25);
  assert.equal(detail.detail.samples.filter(row => row.result !== 'success').length, 2); assert.doesNotMatch(JSON.stringify(detail), /fixture-management-key|FixtureNative/);
  calls.length = 0;
  for (const locale of ['zh', 'zh-TW']) for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 1200 }, reducedMotion: 'reduce' });
    await context.addInitScript(({ locale, theme }) => { localStorage.setItem('tokentracker-locale', locale); localStorage.setItem('tokentracker-theme', theme); }, { locale, theme });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.stack || error.message));
    const t = (key, params = {}) => { assert.ok(dictionaries[locale][key], key); return dictionaries[locale][key].replace(/\{\{(\w+)\}\}/g, (_, key) => params[key] ?? ''); };
    const panel = page.locator('details').filter({ has: page.getByRole('heading', { name: t('proxy.performance.title'), exact: true }) }), summary = panel.locator('summary');
    const capture = async (name, focused = true) => {
      await page.evaluate(() => { document.scrollingElement.scrollTo(0, 0); document.getElementById('app-main-content')?.scrollTo(0, 0); });
      if (focused) await panel.evaluate(node => node.scrollIntoView({ block: 'start' }));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const file = path.join(out, `${name}-${locale}-${theme}-${width}.png`); await page.screenshot({ path: file, fullPage: true, animations: 'disabled' });
      captures.push({ name, locale, theme, width, file });
    };
    const before = calls.length; await page.goto(origin + '/proxy#requests'); await summary.waitFor(); await page.getByRole('combobox', { name: t('proxy.requests.filter.model'), exact: true }).waitFor();
    assert.equal(calls.length, before); await capture('collapsed');
    gate = new Promise(resolve => { release = resolve; }); await summary.click(); await panel.getByRole('status').filter({ hasText: t('proxy.loading') }).waitFor(); await capture('loading'); release(); gate = null;
    await panel.getByText('codex · fixture.reviewed@example.com · ative0', { exact: true }).waitFor(); await capture('ranking');
    await summary.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
    assert.ok(await summary.evaluate(node => node.matches(':focus-visible')), 'Keyboard focus must be visible on the disclosure'); await capture('keyboard');
    await panel.getByRole('button', { name: t('proxy.performance.view_samples'), exact: true }).first().click();
    const region = panel.getByRole('region', { name: t('proxy.performance.detail'), exact: true }); await region.getByText(t('proxy.performance.detail_count', { from: 1, until: 20, total: 25, failed: 1 }), { exact: true }).waitFor(); await capture('detail');
    await region.getByRole('button', { name: t('proxy.performance.next_samples'), exact: true }).click(); await region.getByText(t('proxy.performance.detail_count', { from: 21, until: 25, total: 25, failed: 1 }), { exact: true }).waitFor(); await capture('sample-page');
    await region.getByRole('button', { name: t('proxy.performance.close_samples'), exact: true }).click();
    await panel.getByRole('button', { name: t('proxy.performance.next'), exact: true }).click(); await panel.getByText(t('proxy.performance.page', { page: 2, total: 2 }), { exact: true }).waitFor();
    const legacyRow = panel.locator('ol').first().locator('li').filter({ has: page.getByText('codex', { exact: true }) }); await legacyRow.getByText(t('proxy.performance.unverified_source'), { exact: true }).waitFor(); await legacyRow.scrollIntoViewIfNeeded(); await capture('supplier-page');
    const filter = page.getByRole('combobox', { name: t('proxy.requests.filter.model'), exact: true });
    await filter.fill('unknown-fixture'); await panel.getByText(t('proxy.performance.unverified_source'), { exact: true }).waitFor(); assert.equal(await panel.getByText(t('proxy.performance.rank', { rank: 1 }), { exact: true }).count(), 0); await capture('unknown');
    await filter.fill('short-fixture'); await panel.getByText(t('proxy.performance.no_speed'), { exact: true }).waitFor(); assert.equal(await panel.getByText(t('proxy.performance.rank', { rank: 1 }), { exact: true }).count(), 0); await capture('short');
    await fs.appendFile(recordFile, '{'); await panel.getByRole('button', { name: t('proxy.performance.refresh'), exact: true }).click(); await panel.getByText(t('proxy.performance.limited'), { exact: true }).waitFor(); await capture('limited');
    await fs.writeFile(recordFile, serialized); await filter.fill(model); await panel.getByText('codex · fixture.reviewed@example.com · ative0', { exact: true }).waitFor();
    failNext = true; await panel.getByRole('button', { name: t('proxy.performance.refresh'), exact: true }).click(); await panel.getByRole('alert').waitFor(); await capture('error');
    await panel.getByRole('button', { name: t('shared.action.retry'), exact: true }).click(); await panel.getByRole('alert').waitFor({ state: 'hidden' }); await capture('retry');
    await filter.fill('no-fixture-match'); await panel.getByText(t('proxy.performance.empty'), { exact: true }).waitFor(); await capture('empty');
    await filter.fill(model); await panel.getByText('codex · fixture.reviewed@example.com · ative0', { exact: true }).waitFor();
    await page.getByRole('button', { name: t('proxy.privacy.off'), exact: true }).click(); await page.getByRole('button', { name: t('proxy.privacy.on'), exact: true }).waitFor();
    assert.equal(await panel.getByText('codex · fixture.reviewed@example.com · ative0', { exact: true }).count(), 0); await capture('privacy');
    await page.getByRole('button', { name: t('proxy.privacy.on'), exact: true }).click(); await page.getByRole('button', { name: t('proxy.privacy.off'), exact: true }).waitFor(); await context.close();
  }
  assert.deepEqual(errors, []); await fs.writeFile(path.join(out, 'results.json'), JSON.stringify({ captures, calls, managementCalls, errors, evidence: 'Production Dashboard + actual local usage API/management HTTP client; synthetic metadata and loopback native-note fixture; no inference/accounts/cloud.' }, null, 2));
  console.log(JSON.stringify({ captures: captures.length, calls: calls.length, managementCalls, errors }));
} catch (error) { await page?.screenshot({ path: path.join(out, 'failed.png'), fullPage: true }).catch(() => {}); throw error; }
finally { if (release) release(); await browser.close(); server.closeAllConnections(); native.closeAllConnections(); await Promise.all([new Promise(resolve => server.close(resolve)), new Promise(resolve => native.close(resolve))]); os.homedir = () => originalHome; await fs.rm(home, { recursive: true, force: true }); }
