// Synthetic November 8 acceptance. Native settings and secrets use a temporary home.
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
const runnerHome = os.homedir();
const temporaryHome = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-1108-ui-'));
process.env.HOME = temporaryHome; process.env.USERPROFILE = temporaryHome;
const manual = require(path.join(root, 'src/lib/proxy/manual-balances'));
const callers = require(path.join(root, 'src/lib/provider-switch/mcp-hub-keys'));
const cache = require(path.join(root, 'src/lib/provider-switch/client-options'));
const balanceFile = path.join(temporaryHome, '.aitool/proxy/manual-balances.json');
const callerFile = path.join(temporaryHome, '.aitool/provider-switch/mcp-hub-keys.json');
const settingsFile = path.join(temporaryHome, '.claude/settings.json');
await fs.mkdir(path.dirname(settingsFile), { recursive: true });
const out = path.join(root, '.impeccable/review/20261108'); await fs.mkdir(out, { recursive: true });
const sourceHash = 'a'.repeat(64), localToken = 'synthetic-local-auth';
const resetGroups = () => ({ 'claude-api-key': [{ name: 'Synthetic Claude', 'base-url': 'https://synthetic.invalid', keys: [{ 'api-key': 'fixture-first' }, { 'api-key': 'fixture-second' }], models: [{ name: 'fixture-model' }] }], 'openai-compatibility': [{ name: 'Synthetic compatibility', 'base-url': 'https://synthetic.invalid/v1', keys: [{ 'api-key': 'fixture-compatible' }], models: [{ name: 'fixture-model' }] }] });
let groups, revision = 1, conflict = false, historyLost = false;
const actions = [], errors = [], captures = [];
const row = { id: 'synthetic-request', request_id: 'synthetic-request', timestamp: new Date().toISOString(), model: 'fixture-model', provider: 'fixture', source_hash: sourceHash, latencyMs: 2000, ttftMs: 500, failed: false, canceled: false, tokens: { inputTokens: 200, outputTokens: 300, totalTokens: 500 } };
const serverFixture = { id: 'echo', name: 'Synthetic echo', server: { command: 'synthetic-only' }, apps: { claude: true }, check: { status: 'healthy', tools: [{ name: 'echo', inputSchema: {} }] } };
const bridge = { running: true, connected: true, connecting: false, lastEventAt: null, bucketCount: 1 };
const json = (res, value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
const bodyOf = async req => { const chunks = []; for await (const chunk of req) chunks.push(chunk); return chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}; };
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost'), p = url.pathname;
    if (p === '/api/local-auth') return json(res, { token: localToken });
    if ((req.method !== 'GET' || p.includes('/hub/keys') || p.includes('/manual-balances') || p.includes('/cache-ttl')) && p.startsWith('/api/') && req.headers['x-tokentracker-local-auth'] !== localToken) return json(res, { ok: false, error: 'Unauthorized' }, 401);
    if (p === '/api/proxy/management-request') {
      const { request } = await bodyOf(req), provider = request.path.split('/').at(-1), section = provider === 'openai-compatibility' ? provider : provider + '-api-key';
      if (request.path.startsWith('/config/api-keys/')) {
        if (request.method === 'GET') return json(res, { ok: true, value: groups[section] || [], etag: `"synthetic-${revision}"` });
        if (conflict || request.ifMatch !== `"synthetic-${revision}"`) { conflict = false; return json(res, { ok: false, error: 'Synthetic revision conflict; reload before saving' }, 409); }
        groups[section] = request.body; revision++; actions.push('models:exclusions-save');
        return json(res, { ok: true, value: {}, etag: `"synthetic-${revision}"` });
      }
      if (request.path === '/requests/api-call') return json(res, { ok: true, value: { status_code: 200, body: JSON.stringify({ data: [{ id: 'fixture-model' }] }) } });
      return json(res, { ok: true, value: {}, etag: `"synthetic-${revision}"` });
    }
    if (p === '/api/proxy/manual-balances') {
      const data = req.method === 'POST' ? await manual.save(await bodyOf(req), [row]) : await manual.read();
      if (req.method === 'POST') actions.push('balance:mutation');
      return json(res, { ok: true, revision: data.revision, entries: manual.summarize(data.entries, [row], () => 0.01, Date.now(), { coveredSince: historyLost ? null : 0 }), choices: [{ provider: 'fixture', sourceHash, label: 'Synthetic observed key' }] });
    }
    if (p === '/api/provider-switch/mcp/hub/keys') {
      const data = req.method === 'POST' ? await callers.mutate(await bodyOf(req)) : await callers.list();
      if (req.method === 'POST') actions.push('caller:mutation');
      return json(res, { ok: true, ...data });
    }
    if (p === '/api/provider-switch/claude/cache-ttl') {
      const body = req.method === 'POST' ? await bodyOf(req) : null;
      const data = body ? await cache.setCacheTtl(body.values, body.revision) : await cache.readCacheTtl();
      if (body) actions.push('cache:save'); return json(res, { ok: true, ...data });
    }
    if (p === '/api/proxy/opencode-free') return json(res, { ok: true, selectedModels: [], enabled: false, running: false, catalog: { models: [], updatedAt: null } });
    if (p === '/api/proxy/status') return json(res, { ok: true, core: { installed: true, running: true, version: '8.0.60', host: '127.0.0.1', port: 8318 }, bridge });
    if (p === '/api/proxy/usage/records') return json(res, { ok: true, records: [row], total: 1, page: 0, pageSize: 50, stats: { total_requests: 1, success_count: 1, failure_count: 0, canceled_count: 0, total_tokens: 500, total_cost_usd: 0.01, speed_tps: url.searchParams.get('speed_mode') === 'total' ? 150 : 200, speed_samples: 1, models: [{ model: 'fixture-model' }], providers: [] }, filter_options: { keys: [], upstreams: [], models: ['fixture-model'], providers: ['fixture'] } });
    if (p === '/api/proxy/usage/overview') return json(res, { ok: true, overview: { total_requests: 1, total_tokens: 500, models: [], providers: [], timeline: [] }, bridge });
    if (p === '/api/provider-switch/claude/language') return json(res, { ok: true, language: null, revision: 'synthetic' });
    if (p === '/api/provider-switch/client-options') return json(res, { ok: true, args: {}, revision: 'synthetic', apps: ['claude'] });
    if (p === '/api/provider-switch/status') return json(res, { ok: true, storagePath: path.join(temporaryHome, '.aitool/provider-switch'), apps: ['claude','codex'].map(app => ({ app, installed: true, available: true, providers: [], files: [], current: null })) });
    if (p === '/api/provider-switch/mcp') return json(res, { ok: true, servers: [serverFixture], apps: ['claude','codex'], hub: { enabled: false, failures: [] } });
    if (p === '/api/provider-switch/mcp/hub') return json(res, { ok: true, hub: { enabled: false, failures: [] } });
    if (p === '/api/provider-switch/environments') return json(res, { ok: true, roots: {}, apps: ['claude','codex'], revision: 'synthetic' });
    if (p.startsWith('/api/provider-switch/')) return json(res, { ok: true, providers: [], profiles: [], prompts: [], presets: [], accounts: [], backups: [], currentIds: {}, conflicts: {}, apps: [] });
    if (p === '/functions/tokentracker-usage-limits') return json(res, { fetched_at: new Date().toISOString(), antigravity: { configured: true, quota_windows: [{ key: 'gemini-weekly', family: 'gemini', kind: 'weekly', window: { used_percent: 20, reset_at: '2099-01-01T00:00:00Z' } }, { key: 'gemini-argon-wtu-weekly', family: 'argon', kind: 'weekly', window: { used_percent: 100, reset_at: '2099-01-01T00:00:00Z' } }], tertiary_window: { used_percent: 20 }, argon_window: { used_percent: 100 } }, claude: { configured: false }, codex: { configured: false } });
    if (p.startsWith('/api/')) return json(res, { ok: true, initialization: { phase: 'ready' }, records: [], providers: [], jobs: [], keys: [], results: [], remarks: [], tags: [] });
    if (p.startsWith('/functions/')) return json(res, { ok: true, data: [], rows: [], skills: [], total_tokens: 0, total_cost_usd: 0, conversation_count: 0 });
    const dist = path.join(root, 'dashboard/dist'), file = path.resolve(dist, '.' + p);
    if (!file.startsWith(dist + path.sep)) return json(res, { error: 'Forbidden' }, 403);
    const stat = await fs.stat(file).catch(() => null), target = stat?.isFile() ? file : path.join(dist, 'index.html');
    const type = target.endsWith('.js') ? 'text/javascript' : target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : target.endsWith('.png') ? 'image/png' : 'text/html';
    res.writeHead(200, { 'content-type': type }); res.end(await fs.readFile(target));
  } catch (error) { json(res, { ok: false, error: error.message }, error.statusCode || 400); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
// Chromium is installed on this machine; the process home above is intentionally temporary.
const browserCache = path.join(runnerHome, '.cache/ms-playwright');
const executablePath = process.env.AITOOL_ACCEPTANCE_CHROME || (await fs.readdir(browserCache)).filter(name => /^chromium_headless_shell-/.test(name)).sort().reverse().map(name => path.join(browserCache, name, 'chrome-headless-shell-linux64/chrome-headless-shell'))[0];
const browser = await chromium.launch({ headless: true, executablePath });
const dictionaries = Object.fromEntries(await Promise.all(['zh','zh-TW'].map(async locale => [locale, { ...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/core.json`))), ...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/dashboard.json`))) }])));
let current;
async function scene(locale, theme, width) {
  groups = resetGroups(); revision = 1; conflict = false; historyLost = false;
  await Promise.all([fs.rm(balanceFile, { force: true }), fs.rm(callerFile, { force: true }), fs.writeFile(settingsFile, JSON.stringify({ env: { CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL: '1h' }, language: 'Chinese', unrelated: true }))]);
  const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'reduce', permissions: ['clipboard-read','clipboard-write'] });
  await context.addInitScript(({ locale, theme }) => { localStorage.setItem('tokentracker-locale', locale); localStorage.setItem('tokentracker-theme', theme); }, { locale, theme });
  await context.route('**/*', route => { const url = new URL(route.request().url()); if (url.origin !== base) return route.abort(); if (url.pathname.startsWith('/_vercel/')) return route.fulfill({ contentType: 'text/javascript', body: '/* disabled for acceptance */' }); return route.continue(); });
  const page = await context.newPage(); page.setDefaultTimeout(12000); page.on('pageerror', error => errors.push(error.stack || error.message));
  const t = (key, values = {}) => { let text = dictionaries[locale][key]; assert.ok(text, `Missing copy ${locale}/${key}`); for (const [key, value] of Object.entries(values)) text = text.replaceAll(`{{${key}}}`, value).replaceAll(`{${key}}`, value); return text; };
  return { page, context, width, locale, theme, t, suffix: `${locale}-${theme}-${width}` };
}
async function choose(s, key, optionKey) { await s.page.getByRole('combobox', { name: s.t(key), exact: true }).click(); await s.page.getByRole('option', { name: s.t(optionKey), exact: true }).click(); }
async function capture(s, name, focus) {
  await s.page.evaluate(() => document.fonts.ready);
  if (focus) await focus.scrollIntoViewIfNeeded(); else await s.page.evaluate(() => window.scrollTo(0, 0));
  const measurement = await s.page.evaluate(() => ({ documentWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth, textLength: document.body.innerText.length }));
  assert.ok(measurement.documentWidth <= s.width + 2, `${name}: horizontal overflow`); assert.ok(measurement.textLength > 100, `${name}: blank`);
  const contrast = await s.page.evaluate(targets => {
    const rgb = value => { const channels = value.match(/[\d.]+/g).map(Number); return [...channels.slice(0, 3), channels[3] ?? 1]; };
    const blend = (a, b) => a.slice(0, 3).map((c, i) => c * a[3] + b[i] * (1 - a[3]));
    const background = element => { const style = getComputedStyle(element), color = rgb(style.backgroundColor); if (color[3] === 1) return color.slice(0,3); const under = element.parentElement ? background(element.parentElement) : [255,255,255]; return blend(color,under); };
    const lum = color => color.map(c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((sum,c,i) => sum + c * [0.2126,0.7152,0.0722][i],0);
    return [...document.querySelectorAll('p')].filter(el => targets.includes(el.textContent) && el.getBoundingClientRect().height && el.getBoundingClientRect().top < innerHeight && el.getBoundingClientRect().bottom > 0).map(el => { const bg = background(el), fg = blend(rgb(getComputedStyle(el).color), bg), a = lum(fg), b = lum(bg); return { text: el.textContent, foreground: fg, background: bg, ratio: (Math.max(a,b) + 0.05) / (Math.min(a,b) + 0.05) }; });
  }, ['proxy.requests.speed.hint','proxy.manual_balance.hint','proxy.manual_balance.incomplete','pswitch.cache.hint','pswitch.hub_keys.hint'].map(key => s.t(key)));
  assert.ok(contrast.every(pair => pair.ratio >= 4.5), `${name}: new text contrast below 4.5:1`);
  measurement.contrast = contrast;
  const file = path.join(out, `${name}-${s.suffix}.png`); await s.page.screenshot({ path: file, fullPage: false, animations: 'disabled' });
  captures.push({ file, ...measurement, viewport: { width: s.width, height: 960 }, locale: s.locale, theme: s.theme, required: true, captureKind: focus ? 'scrolled-detail' : 'viewport' });
}
try {
  for (const settings of [['zh','light',1440], ['zh','dark',390], ['zh-TW','dark',1440], ['zh-TW','light',390]]) {
    const s = await scene(...settings); current = s;
    await s.page.goto(base + '/proxy#requests');
    await s.page.getByText('200.0 t/s', { exact: false }).first().waitFor();
    await choose(s, 'proxy.requests.speed.mode', 'proxy.requests.speed.total'); await s.page.getByText('150.0 t/s', { exact: false }).first().waitFor();
    await s.page.getByRole('button', { name: s.t('proxy.requests.detail.toggle', { model: 'fixture-model' }), exact: true }).click();
    await s.page.getByRole('combobox', { name: s.t('proxy.requests.speed.mode') }).focus();
    await capture(s, 'requests', s.page.getByRole('combobox', { name: s.t('proxy.requests.speed.mode') }));
    await capture(s, 'request-detail', s.page.getByRole('region', { name: s.t('proxy.requests.detail.title'), exact: true }));
    await s.page.getByRole('region', { name: s.t('proxy.requests.detail.title'), exact: true }).getByText(s.t('proxy.requests.speed.detail_total'), { exact: true }).waitFor();
    await choose(s, 'proxy.requests.speed.mode', 'proxy.requests.speed.ttft');
    await s.page.getByText('200.0 t/s', { exact: false }).first().waitFor();
    await s.page.getByRole('region', { name: s.t('proxy.requests.detail.title'), exact: true }).getByText(s.t('proxy.requests.speed.detail_ttft'), { exact: true }).waitFor();
    await capture(s, 'request-detail-ttft', s.page.getByRole('region', { name: s.t('proxy.requests.detail.title'), exact: true }));
    await choose(s, 'proxy.requests.speed.mode', 'proxy.requests.speed.total'); actions.push('speed:both-modes-and-detail');
    const balances = s.page.locator('details').filter({ has: s.page.locator('summary', { hasText: s.t('proxy.manual_balance.title') }) });
    await balances.locator('summary').click();
    await balances.getByRole('combobox', { name: s.t('proxy.manual_balance.source') }).click(); await s.page.getByRole('option', { name: 'Synthetic observed key' }).click();
    await balances.getByLabel(s.t('proxy.manual_balance.name')).fill('Synthetic balance'); await balances.getByLabel(s.t('proxy.manual_balance.amount')).fill('100');
    await balances.getByRole('combobox', { name: s.t('proxy.manual_balance.currency') }).click(); await s.page.getByRole('option', { name: 'CNY', exact: true }).click();
    await balances.getByLabel(s.t('proxy.manual_balance.exchange')).fill('0.14');
    await balances.getByLabel(s.t('proxy.manual_balance.expiration')).fill('2099-01-01T00:00');
    await balances.getByRole('button', { name: s.t('shared.action.save'), exact: true }).click(); await balances.getByText('Synthetic balance', { exact: true }).waitFor();
    assert.equal((await manual.read()).entries[0].usdPerUnit, 0.14);
    historyLost = true; await balances.getByRole('button', { name: s.t('proxy.action.revert'), exact: true }).click();
    await balances.getByText(s.t('proxy.manual_balance.incomplete'), { exact: true }).waitFor();
    await capture(s, 'balance', balances.getByText(s.t('proxy.manual_balance.incomplete'))); actions.push('balance:fx-expiry-and-history-loss');
    await s.page.goto(base + '/proxy#upstreams');
    await s.page.getByRole('button', { name: new RegExp(s.t('proxy.upstream.provider.claude')) }).click();
    await s.page.getByRole('button', { name: s.t('proxy.upstream.health.action'), exact: true }).click();
    const enable = s.page.getByRole('checkbox', { name: s.t('proxy.upstream.health.modelEnabled', { model: 'fixture-model' }), exact: true });
    await enable.click(); await s.page.waitForFunction(() => { const input = document.querySelector('input[type=checkbox][aria-label]'); return input && !input.disabled && !input.checked; });
    assert.deepEqual(groups['claude-api-key'][0].keys[0]['excluded-models'], ['fixture-model']); assert.equal(groups['claude-api-key'][0].keys[1]['excluded-models'], undefined);
    conflict = true; await enable.click(); await s.page.getByText('Synthetic revision conflict; reload before saving', { exact: true }).waitFor();
    await capture(s, 'model-conflict', s.page.getByRole('dialog')); actions.push('models:key-scope-and-stale-revision');
    await s.page.getByRole('dialog').getByRole('button', { name: s.t('proxy.upstream.common.close'), exact: true }).last().click();
    await s.page.getByRole('button', { name: new RegExp(s.t('proxy.upstream.provider.openaiCompat')) }).click();
    await s.page.getByRole('button', { name: s.t('proxy.upstream.health.action'), exact: true }).click();
    assert.equal(await s.page.getByRole('dialog').getByRole('checkbox').count(), 0);
    await capture(s, 'compatible-health', s.page.getByRole('dialog'));
    await s.page.getByRole('button', { name: s.t('proxy.upstream.health.editMappings'), exact: true }).click();
    await s.page.getByRole('dialog').getByLabel(s.t('proxy.upstream.models.namePlaceholder'), { exact: true }).first().waitFor(); actions.push('models:compatible-mapping-handoff');
    await s.page.goto(base + '/provider-switch');
    await s.page.locator('summary').filter({ hasText: s.t('pswitch.client_options.title') }).click();
    const cachePanel = s.page.getByRole('heading', { name: s.t('pswitch.cache.title'), exact: true }).locator('..');
    assert.equal(await cachePanel.getByRole('combobox', { name: s.t('pswitch.cache.subagent') }).isDisabled(), true);
    await choose(s, 'pswitch.cache.main', 'pswitch.cache.one_hour');
    const settingsBefore = JSON.parse(await fs.readFile(settingsFile)); await fs.writeFile(settingsFile, JSON.stringify({ ...settingsBefore, outsideEdit: true }));
    await cachePanel.getByRole('button', { name: s.t('pswitch.cache.save'), exact: true }).click();
    await cachePanel.getByRole('alert').waitFor(); await capture(s, 'cache-conflict', cachePanel);
    await cachePanel.getByRole('button', { name: s.t('proxy.action.revert'), exact: true }).click();
    await choose(s, 'pswitch.cache.main', 'pswitch.cache.one_hour'); await cachePanel.getByRole('button', { name: s.t('pswitch.cache.save'), exact: true }).click();
    await s.page.waitForTimeout(200); const settingsAfter = JSON.parse(await fs.readFile(settingsFile));
    assert.equal(settingsAfter.promptCacheTtl, '1h'); assert.equal(settingsAfter.outsideEdit, true); assert.equal(settingsAfter.unrelated, true);
    await capture(s, 'cache', cachePanel); actions.push('cache:environment-revision-save');
    await s.page.getByRole('tab', { name: s.t('pswitch.mcp.tab'), exact: true }).click();
    const keyPanel = s.page.locator('details').filter({ has: s.page.locator('summary', { hasText: s.t('pswitch.hub_keys.title') }) }); await keyPanel.locator('summary').click();
    await keyPanel.getByLabel(s.t('pswitch.hub_keys.name')).fill('Synthetic caller');
    await keyPanel.getByRole('checkbox', { name: 'Claude Code', exact: true }).check(); await keyPanel.getByRole('checkbox', { name: 'Synthetic echo', exact: true }).check();
    await keyPanel.getByLabel(s.t('pswitch.hub_keys.tools')).fill('{"echo":["echo"]}'); await keyPanel.getByLabel(s.t('pswitch.hub_keys.concurrent')).fill('2');
    await keyPanel.getByRole('button', { name: s.t('pswitch.hub_keys.create'), exact: true }).click();
    const tokenInput = keyPanel.getByLabel(s.t('pswitch.hub_keys.token')); await tokenInput.waitFor(); const token = await tokenInput.inputValue();
    assert.ok(await callers.authenticate(token)); assert.ok(!(await fs.readFile(callerFile, 'utf8')).includes(token));
    await keyPanel.getByRole('button', { name: s.t('shared.action.copy'), exact: true }).click(); assert.equal(await s.page.evaluate(() => navigator.clipboard.readText()), token);
    await capture(s, 'caller-key', keyPanel.getByLabel(s.t('pswitch.hub_keys.concurrent')));
    await keyPanel.getByRole('button', { name: s.t('shared.dialog.close'), exact: true }).click();
    await keyPanel.getByRole('button', { name: s.t('shared.action.edit'), exact: true }).click(); await keyPanel.getByLabel(s.t('pswitch.hub_keys.concurrent')).fill('1');
    const draftName = await keyPanel.getByLabel(s.t('pswitch.hub_keys.name')).inputValue();
    const beforeConflict = await callers.list(); await callers.mutate({ ...beforeConflict.keys[0], action: 'update', name: 'External caller edit', revision: beforeConflict.revision });
    await keyPanel.getByRole('button', { name: s.t('shared.action.save'), exact: true }).click(); await keyPanel.getByRole('alert').waitFor();
    await capture(s, 'caller-conflict', keyPanel.getByLabel(s.t('pswitch.hub_keys.concurrent')));
    const reload = keyPanel.getByRole('button', { name: s.t('pswitch.hub_keys.reload'), exact: true }); assert.equal(await reload.isEnabled(), true); await reload.click();
    await s.page.waitForTimeout(200); assert.equal(await keyPanel.getByLabel(s.t('pswitch.hub_keys.name')).inputValue(), draftName);
    assert.equal(await keyPanel.getByLabel(s.t('pswitch.hub_keys.concurrent')).inputValue(), '1'); assert.equal(await keyPanel.getByRole('checkbox', { name: 'Claude Code', exact: true }).isChecked(), true);
    assert.equal(await keyPanel.getByRole('checkbox', { name: 'Synthetic echo', exact: true }).isChecked(), true); assert.deepEqual(JSON.parse(await keyPanel.getByLabel(s.t('pswitch.hub_keys.tools')).inputValue()), { echo: ['echo'] });
    await capture(s, 'caller-recovered', keyPanel.getByLabel(s.t('pswitch.hub_keys.name')));
    await keyPanel.getByRole('button', { name: s.t('shared.action.save'), exact: true }).click(); await s.page.waitForTimeout(200); assert.equal((await callers.list()).keys[0].maxConcurrent, 1); assert.equal((await callers.list()).keys[0].name, draftName); actions.push('caller:conflict-reload-retry');
    await keyPanel.getByRole('button', { name: s.t('shared.action.delete'), exact: true }).click(); await s.page.waitForTimeout(200); assert.equal(await callers.authenticate(token), null); actions.push('caller:create-copy-update-revoke');
    await s.page.goto(base + '/limits'); await s.page.getByText(s.t('limits.label.antigravity_argon_weekly'), { exact: true }).waitFor();
    await capture(s, 'argon', s.page.getByText(s.t('limits.label.antigravity_argon_weekly'), { exact: true }));
    await s.context.close();
  }
  assert.deepEqual(errors, []);
  await fs.writeFile(path.join(out, 'ui-evidence.json'), JSON.stringify({ synthetic: true, temporaryHomeRemovedOnExit: true, coreRequests: 'synthetic protocol fixtures only', captures, actions, errors }, null, 2));
  console.log(JSON.stringify({ screenshots: captures.length, actions: actions.length, errors }));
} catch (error) {
  if (current && !current.page.isClosed()) { await current.page.screenshot({ path: path.join(out, 'failure-page.png'), fullPage: true }); console.error(await current.page.locator('body').innerText()); }
  throw error;
} finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(temporaryHome, { recursive: true, force: true }); }
