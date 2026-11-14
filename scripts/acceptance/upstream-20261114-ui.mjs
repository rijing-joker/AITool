// November 14 browser acceptance: synthetic APIs, isolated provider/Skill files.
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
const originalHome = os.homedir(), temporaryHome = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-1114-ui-'));
os.homedir = () => temporaryHome;
const providerApi = require(path.join(root, 'src/lib/provider-switch/api'));
require(path.join(root, 'src/lib/provider-switch/catalog')).setCodexOfficialModelsForTests([]);
const skills = require(path.join(root, 'src/lib/skills-manager'));
let fixtureSkills = [];
const fixtureTargets = skills.targetList().map(target => ({ ...target, path: path.join(temporaryHome, target.id, 'skills') }));
const out = path.join(root, '.impeccable/review/20261114'); await fs.mkdir(out, { recursive: true });
const captures = [], errors = [], actions = [], missing = []; let currentPage;
let fields = { 'routing.session-affinity': true, 'routing.session-affinity-rebind-on': 'any', 'server.host': '127.0.0.1', 'server.port': 8318 }, revision = 1;
let quotaError = false, privacy = false;
const files = Array.from({ length: 21 }, (_, index) => ({ id: `fixture-${index}`, name: `fixture-${index}.json`, provider: 'codex', type: 'codex', email: `account${String(index).padStart(2, '0')}@synthetic.example.test`, auth_index: String(index), tagIdentity: String(index).padStart(64, '0'), status: 'active', id_token: { chatgpt_account_id: `workspace-${index}` } }));
const usage = { id: 'fixture', request_id: 'fixture', timestamp: new Date().toISOString(), model: 'synthetic-model', provider: 'codex', failed: true, failure_status: 502, failure_code: 'response_incomplete', failure_body: 'Synthetic upstream ended before completion.', tokens: { inputTokens: 100, outputTokens: 20, totalTokens: 120 }, latencyMs: 1200, ttftMs: 200, source_display: 'synthetic account' };
const bodyOf = async req => { const chunks = []; for await (const chunk of req) chunks.push(chunk); return JSON.parse(Buffer.concat(chunks).toString() || '{}'); };
const json = (res, data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost'), p = url.pathname;
  try {
    if (p.startsWith('/_vercel/')) { res.writeHead(200,{'content-type':'text/javascript'}); res.end('/* disabled for synthetic acceptance */'); return; }
    if (p === '/api/local-auth') return json(res, { token: 'synthetic-auth' });
    if (p.startsWith('/api/provider-switch/agy/accounts')) {
      if (p.endsWith('/capture')) { actions.push('agy:capture'); return json(res, { ok: true, currentAccountId: 'agy-fixture' }); }
      if (p.endsWith('/quota')) { actions.push('agy:quota'); return json(res, { ok: true, quota: { plan: 'Google AI Ultra 20x', groups: [{ displayName: 'Gemini', buckets: [{ bucketId: 'Weekly', remainingFraction: 0.45, resetTime: '2030-01-01' }, { bucketId: 'Claude', remainingFraction: null }] }] } }); }
      return json(res, { ok: true, supported: true, currentAccountId: 'agy-fixture', accounts: [{ id: 'agy-fixture', email: 'synthetic-long-account-name@example.test' }] });
    }
    if (p.startsWith('/api/provider-switch/kimi/accounts')) {
      if (p.endsWith('/quota')) return json(res, { ok: true, quota: { credentialStatus: 'valid', tiers: [{ id: 'monthly_limit', label: 'Month', usedPercent: 99 }], booster: { remaining: 25, unit: 'CNY', isValid: true } } });
      return json(res, { ok: true, currentAccountId: 'kimi-fixture', accounts: [{ id: 'kimi-fixture', name: 'Synthetic Kimi Coding Plan', region: 'cn', primary: true, authenticated: true }] });
    }
    if (p === '/api/provider-switch/codex/catalog/refresh') { actions.push('catalog:refresh'); return json(res, { ok: true, synced: true, added: 2, results: [{ ok: true }, { ok: false }] }); }
    if (p.startsWith('/api/provider-switch/')) {
      if (await providerApi.handleProviderSwitchApiRequest(req, res, url, { isAuthorizedLocalMutation: () => true })) return;
      return json(res, { ok: true, accounts: [], prompts: [], skills: [], servers: [], profiles: [], apps: [], hub: { enabled: false }, revision: 'synthetic' });
    }
    if (p === '/functions/tokentracker-skills') {
      if (req.method === 'GET') { const mode = url.searchParams.get('mode'); if (mode === 'installed') return json(res, { skills: fixtureSkills, targets: fixtureTargets, sharedRecovery: [] }); return json(res, { skills: [], repos: [], updates: [], activity: [] }); }
      const body = await bodyOf(req); actions.push(`skills:${body.action}`);
      if (body.action === 'create_local') { const skill = skills.createLocalSkill(body.directory, body.content, body.targets || []); fixtureSkills.push(skill); return json(res, { ok: true, skill }); }
      if (body.action === 'resync') return json(res, { ok: true, ...skills.resyncSkills(body.ids || []) });
      return json(res, { ok: true });
    }
    if (p === '/api/proxy/codex-account-quota') { const body = await bodyOf(req); actions.push(`quota:${body.authIndex}`); return json(res, quotaError ? { ok: false, error: 'Synthetic quota query failed; retry.' } : { ok: true, quota: { rows: [{ label: '5h', remainingPercent: 78, reset: '2030-01-01' }, { label: 'Weekly', remainingPercent: null }], subscriptionActiveUntil: '2030-02-01' } }, quotaError ? 503 : 200); }
    if (p === '/api/proxy/management-request') { const { request } = await bodyOf(req); const value = request.path === '/credentials' ? { files } : request.path.includes('/config') ? { access: { 'api-keys': [] }, 'api-keys': {}, routing: {} } : request.path.includes('cooldown') ? { records: [] } : { plugins: [], models: [], data: [] }; return json(res, { ok: true, value, etag: '"synthetic"' }); }
    if (p === '/api/proxy/config-fields') { if (req.method === 'POST') { const body = await bodyOf(req); Object.assign(fields, body.fields); revision++; actions.push('config:save'); } return json(res, { ok: true, fields, etag: `"${revision}"` }); }
    if (p === '/api/proxy/config.yaml') return json(res, { ok: true, yaml: 'config-version: 8\n', etag: `"${revision}"` });
    if (p === '/api/proxy/privacy') { if (req.method === 'POST') privacy = (await bodyOf(req)).enabled; return json(res, { ok: true, enabled: privacy }); }
    if (p === '/api/proxy/status') return json(res, { ok: true, core: { installed: true, running: true, version: '8.0.69', port: 8318, host: '127.0.0.1' }, bridge: { running: true, events: 1 } });
    if (p === '/api/proxy/usage/records') return json(res, { ok: true, records: [usage], total: 1, page: 0, pageSize: 50, stats: { total_requests: 1, failure_count: 1, success_count: 0, canceled_count: 0, speed_tps: null, speed_samples: 0, total_tokens: 120, total_cost_usd: 0, models: [], providers: [] }, filter_options: { keys: [], upstreams: [], models: ['synthetic-model'], providers: ['codex'] } });
    if (p === '/functions/tokentracker-usage-limits') return json(res, { fetched_at: new Date().toISOString(), kimi: { configured: true, primary_window: { used_percent: 99 }, parallel_limit: 4, booster: { remaining: 25, unit: 'CNY' } }, claude: { configured: false }, codex: { configured: false } });
    if (p === '/api/cli-sessions') return json(res, { ok: true, apps: [{ id: 'codex', available: true, installed: true, sessionCount: 2 }] });
    if (p === '/api/cli-sessions/list') return json(res, { ok: true, sessions: [1,2].map(index => ({ appId: 'codex', sessionId: `chat-${index}`, sourcePath: `/synthetic/chat-${index}.jsonl`, projectDir: `/home/synthetic/Documents/Codex/2026-11-13/chat-${index}`, title: `Synthetic Codex chat ${index}`, lastActiveAt: new Date().toISOString() })) });
    if (p === '/api/cli-sessions/search/status') return json(res, { ok: true, enabled: false, revision: 'synthetic', running: false });
    if (p.startsWith('/api/')) return json(res, { ok: true, providers: [], records: [], keys: [], tags: [], results: [], plugins: [], initialization: { phase: 'ready' }, fields: {}, revision: 'synthetic' });
    if (p.startsWith('/functions/')) return json(res, { ok: true, data: [], rows: [], total_tokens: 0, total_cost_usd: 0, conversation_count: 0 });
    const dist = path.join(root, 'dashboard/dist'), file = path.resolve(dist, '.' + p);
    if (!file.startsWith(dist + path.sep)) return json(res, { error: 'Forbidden' }, 403);
    const stat = await fs.stat(file).catch(() => null), target = stat?.isFile() ? file : path.join(dist, 'index.html'); if (!stat?.isFile() && /\.(json|js|mjs)$/.test(p)) missing.push(p);
    const type = target.endsWith('.js') ? 'text/javascript' : target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : 'text/html'; res.writeHead(200, { 'content-type': type }); res.end(await fs.readFile(target));
  } catch (error) { json(res, { ok: false, error: error.message }, 400); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const base = `http://127.0.0.1:${server.address().port}`;
const cache = path.join(originalHome, '.cache/ms-playwright'), executablePath = process.env.AITOOL_ACCEPTANCE_CHROME || (await fs.readdir(cache)).filter(name => /^chromium_headless_shell-/.test(name)).sort().reverse().map(name => path.join(cache, name, 'chrome-headless-shell-linux64/chrome-headless-shell'))[0];
const browser = await chromium.launch({ headless: true, executablePath });
const dictionaries = Object.fromEntries(await Promise.all(['zh','zh-TW'].map(async locale => [locale, { ...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/core.json`))), ...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/dashboard.json`))) }])));
try {
  for (const [locale, theme, width] of [['zh','light',1440],['zh','dark',390],['zh-TW','dark',1440],['zh-TW','light',390]]) {
    await fs.rm(temporaryHome, { recursive: true, force: true }); await fs.mkdir(temporaryHome);
    await fs.mkdir(path.join(temporaryHome, '.codex'));
    await fs.writeFile(path.join(temporaryHome, '.codex/config.toml'), 'model="synthetic-model"\n');
    const roleSource = path.join(temporaryHome, 'roles'); await fs.mkdir(roleSource);
    await fs.writeFile(path.join(roleSource, 'review.md'), '---\nname: review-code\ndescription: Review changes and explain actionable findings.\n---\nRead the changed code carefully.\nCheck correctness, edge cases and tests.\n');
    const store = require(path.join(root, 'src/lib/provider-switch/store'));
    const provider = await store.createProvider('codex', { name: 'Synthetic model catalog', category: 'custom', settingsConfig: { auth: { OPENAI_API_KEY: 'synthetic-key' }, config: { model_provider: 'custom', model: 'synthetic-model', model_providers: { custom: { name: 'Fixture', base_url: 'http://127.0.0.1:8318/v1', wire_api: 'responses' } } } }, meta: { codexCatalogModels: [{ model: 'synthetic-model', displayName: 'Long model name for tool discovery', contextWindow: '262144', reasoningLevels: ['low','high'], supportsSearchTool: false }] } });
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'reduce' });
    await context.addInitScript(({locale,theme}) => { localStorage.setItem('tokentracker-locale',locale); localStorage.setItem('tokentracker-theme',theme); }, {locale,theme});
    await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    const page = await context.newPage(); currentPage = page; page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push({ message: error.message }));
    const t = key => { assert.ok(dictionaries[locale][key], key); return dictionaries[locale][key]; };
    const capture = async (name, locator) => {
      if (locator) await locator.scrollIntoViewIfNeeded();
      await page.evaluate(() => document.scrollingElement.scrollTo(0, 0));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, name);
      const file = path.join(out, `${name}-${locale}-${theme}-${width}.png`);
      await page.screenshot({ path: file, fullPage: true, animations: 'disabled' }); captures.push({ name, locale, theme, width, file });
    };
    await page.goto(base + '/provider-switch');
    await page.getByRole('tab', { name: t('pswitch.tab.codex'), exact: true }).click();
    await page.getByRole('button', { name: t('pswitch.action.edit'), exact: true }).first().click();
    const advanced = page.getByRole('button', { name: t('pswitch.advanced.title'), exact: true });
    await advanced.waitFor(); if (await advanced.getAttribute('aria-expanded') !== 'true') await advanced.click();
    const search = page.getByLabel(t('pswitch.catalog.tool_search'), { exact: true });
    await search.selectOption('true'); await capture('tool-search-enabled', search);
    await page.getByRole('button', { name: t('pswitch.action.save'), exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.equal((await store.listProviders('codex')).providers.find(row => row.id === provider.id).meta.codexCatalogModels[0].supportsSearchTool, true);
    actions.push(`${locale}:${width}:tool-search-save`);
    await page.getByRole('button', { name: t('pswitch.action.edit'), exact: true }).first().click();
    await advanced.waitFor(); if (await advanced.getAttribute('aria-expanded') !== 'true') await advanced.click();
    await search.selectOption('auto'); await capture('tool-search-template', search);
    await page.getByRole('button', { name: t('pswitch.action.save'), exact: true }).click(); await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.getByRole('tab', { name: t('pswitch.skills.tab'), exact: true }).click();
    await page.getByText(t('pswitch.roles.import_title'), { exact: true }).click();
    const source = page.getByLabel(t('pswitch.roles.source'), { exact: true });
    await capture('role-import-empty', source);
    await source.fill(roleSource); await page.getByRole('button', { name: t('pswitch.roles.discover'), exact: true }).click();
    await page.getByText('review-code', { exact: true }).waitFor();
    await page.getByText(t('pswitch.roles.read_prompt'), { exact: true }).click();
    await capture('role-import-preview', page.getByText('Read the changed code carefully.', { exact: false }));
    await fs.appendFile(path.join(roleSource, 'review.md'), 'Source changed after preview.\n');
    await page.getByRole('button', { name: t('pswitch.roles.import_selected'), exact: true }).click();
    await page.getByRole('alert').filter({ hasText: t('pswitch.roles.source_changed') }).waitFor();
    await capture('role-import-conflict', page.getByRole('alert').filter({ hasText: t('pswitch.roles.source_changed') }));
    await page.getByRole('button', { name: t('pswitch.roles.discover'), exact: true }).click();
    await page.getByRole('button', { name: t('pswitch.roles.import_selected'), exact: true }).click();
    await page.getByRole('status').filter({ hasText: locale === 'zh' ? '已新增' : '已新增' }).waitFor();
    await capture('role-import-complete', page.getByRole('status').filter({ hasText: '已新增' }));
    actions.push(`${locale}:${width}:role-import-conflict-retry`);
    assert.equal((await require(path.join(root, 'src/lib/provider-switch/library-distribution')).readStore()).subagents.length, 1);
    await assert.rejects(fs.stat(path.join(temporaryHome, '.claude/agents/review-code.md')), { code: 'ENOENT' });
    await context.close();
  }
  assert.equal(errors.length, 0, JSON.stringify(errors)); assert.equal(missing.length, 0, JSON.stringify(missing));
  await fs.writeFile(path.join(out, 'results.json'), JSON.stringify({ captures, actions, errors, missing }, null, 2));
  console.log(JSON.stringify({ captures: captures.length, actions, errors, missing }, null, 2));
} catch (error) {
  await currentPage?.screenshot({ path: path.join(out, 'failed.png'), fullPage: true }).catch(() => {});
  console.error(error); process.exitCode = 1;
} finally {
  await browser.close(); await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  os.homedir = () => originalHome;
  await fs.rm(temporaryHome, { recursive: true, force: true });
}
