// November 6 browser acceptance; isolated session/search files and synthetic APIs.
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
const sessions = require(path.join(root, 'src/lib/sessions'));
const home = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-1106-ui-'));
const search = require(path.join(root, 'src/lib/session-search')).createManager({ home, env: { HOME: home } });
const out = path.join(root, '.impeccable/review/20261106'); await fs.mkdir(out, { recursive: true });
const directory = path.join(home, '.claude/projects/fixture'); await fs.mkdir(directory, { recursive: true });
const source = path.join(directory, 'synthetic-session.jsonl');
const records = [
  ['user', 'Synthetic session: repair a parser'], ['assistant', 'I will inspect the parser.'],
  ['user', 'Why does refreshToken_error break 编程工具?'], ['assistant', 'The field changed. This is synthetic transcript content.'],
  ['user', 'Explain the final fix.'], ['assistant', 'Keep the original token columns and retry failed reads.'],
];
await fs.writeFile(source, records.map(([role, text], i) => JSON.stringify({ type: role, sessionId: 'synthetic-session', cwd: home, timestamp: new Date(Date.now() - (6 - i) * 60000).toISOString(), message: { role, content: [{ type: 'text', text }] } })).join('\n') + '\n');
const json = (res, value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/cli-sessions')) {
      if (req.method === 'GET') {
        if (url.pathname === '/api/cli-sessions') return json(res, { ok: true, apps: sessions.listSessionApps({ home, env: { HOME: home } }) });
        if (url.pathname.endsWith('/list')) return json(res, { ok: true, sessions: await sessions.listSessions({ app: url.searchParams.get('app'), home, env: { HOME: home } }) });
        if (url.pathname.endsWith('/read')) return json(res, { ok: true, ...await sessions.readSession({ app: url.searchParams.get('app'), sourcePath: url.searchParams.get('path'), home, env: { HOME: home }, preview: url.searchParams.get('preview') === '1' }) });
        if (url.pathname.endsWith('/status')) return json(res, { ok: true, ...await search.status() });
        return json(res, { ok: true, ...await search.search(url.searchParams.get('q'), url.searchParams.get('app') === 'all' ? undefined : [url.searchParams.get('app')]) });
      }
      if (req.headers['x-tokentracker-local-auth'] !== 'synthetic-local-auth') return json(res, { ok: false }, 401);
      const chunks = []; for await (const chunk of req) chunks.push(chunk); const body = JSON.parse(Buffer.concat(chunks));
      const result = req.method === 'PUT' ? await search.configure(body.enabled, body.revision) : body.action === 'cancel' ? await search.cancel() : await search.refresh();
      return json(res, { ok: true, ...result });
    }
    const file = path.join(root, 'dashboard/dist', url.pathname.replace(/^\//, ''));
    const exists = await fs.stat(file).catch(() => null);
    if (!exists?.isFile() && /\.(?:js|json)$/.test(url.pathname)) console.log('MISSING RESOURCE', url.pathname);
    const target = exists?.isFile() ? file : path.join(root, 'dashboard/dist/index.html');
    const type = target.endsWith('.js') ? 'text/javascript' : target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : target.endsWith('.png') ? 'image/png' : 'text/html';
    res.writeHead(200, { 'content-type': type }); res.end(await fs.readFile(target));
  } catch (error) { json(res, { ok: false, error: error.message }, 500); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.AITOOL_ACCEPTANCE_CHROME || (await fs.readdir(path.join(os.homedir(), '.cache/ms-playwright'))).filter(name => /^chromium_headless_shell-/.test(name)).sort().reverse().map(name => path.join(os.homedir(), '.cache/ms-playwright', name, 'chrome-headless-shell-linux64/chrome-headless-shell'))[0];
const browser = await chromium.launch({ headless: true, executablePath });
const mcpOnly = process.env.AITOOL_ACCEPTANCE_MCP_ONLY === '1';
const previous = mcpOnly ? JSON.parse(await fs.readFile(path.join(out, 'ui-evidence.json'))) : null;
const captures = previous ? previous.captures.filter(row => !path.basename(row.file).startsWith('mcp-sign-in-')) : [];
const errors = [], actions = previous?.actions || [];
let currentScene;
const dictionary = Object.fromEntries(await Promise.all(['zh', 'zh-TW'].map(async locale => [locale, { ...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/core.json`))), ...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/dashboard.json`))) }])));
let cursorConnected = false, cursorAttempt = false, cursorFail = false, note = '';
const skill = { id: 'fixture/repo:fixture', key: 'fixture/repo:fixture', directory: 'fixture', name: 'Synthetic skill', description: 'A synthetic installed Skill for this acceptance run.', manual: true, managed: true, note, targets: ['claude'], targetStates: { claude: 'synced' } };
async function scene(locale, theme, width) {
  const context = await browser.newContext({ viewport: { width, height: 960 }, locale: locale === 'zh' ? 'zh-CN' : 'zh-TW', reducedMotion: 'reduce' });
  await context.addInitScript(({ locale, theme }) => { localStorage.setItem('tokentracker-locale', locale); localStorage.setItem('tokentracker-theme', theme); }, { locale, theme });
  await context.addInitScript(() => { window.__acceptanceErrors = []; window.addEventListener('error', event => window.__acceptanceErrors.push({ message: event.message, filename: event.filename, line: event.lineno, src: event.target?.src }), true); });
  const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.stack || error.message));
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), p = url.pathname;
    const reply = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.origin !== base) return route.abort();
    if (p.startsWith('/_vercel/')) return route.fulfill({ status: 200, contentType: 'text/javascript', body: '/* analytics disabled in local synthetic acceptance */' });
    if (p.startsWith('/api/cli-sessions')) return route.continue();
    if (p === '/api/local-auth') return reply({ token: 'synthetic-local-auth' });
    if (p === '/api/health') return reply({ ok: true, initialization: { phase: 'ready' } });
    if (p === '/functions/tokentracker-cursor-connection') {
      const body = request.method() === 'POST' ? request.postDataJSON() : {};
      if (body.action === 'start') { if (cursorFail) return reply({ error: 'Synthetic connection failure' }, 500); cursorAttempt = true; actions.push('cursor:start'); return reply({ status: 'pending', attemptId: 'synthetic', authUrl: 'about:blank' }); }
      if (body.action === 'poll') { cursorConnected = true; actions.push('cursor:connected'); return reply({ status: 'connected' }); }
      if (body.action === 'disconnect') { cursorConnected = false; actions.push('cursor:disconnect'); }
      return reply({ status: cursorConnected ? 'connected' : cursorAttempt ? 'pending' : 'disconnected' });
    }
    if (p === '/functions/tokentracker-usage-limits') return reply({ fetched_at: new Date().toISOString(), claude: { configured: true, backend: { kind: 'custom', label: 'synthetic-relay.invalid' }, primary_window: null }, cursor: cursorConnected ? { configured: true, connection_source: 'browser', primary_window: { used_percent: 42, reset_at: new Date(Date.now() + 86400000).toISOString() } } : { configured: false }, codex: { configured: false } });
    if (p === '/functions/tokentracker-skills') {
      const mode = url.searchParams.get('mode');
      if (request.method() === 'POST') { const body = request.postDataJSON(); actions.push(`skill:${body.action}`); if (body.action === 'set_note') note = body.note; return reply({ ok: true, skill: { ...skill, note } }); }
      if (mode === 'installed') return reply({ skills: [{ ...skill, note }], targets: [{ id: 'claude', label: 'Claude Code' }] });
      if (mode === 'updates') return reply({ updates: {}, discoveries: [{ id: 'fixture/repo:new', key: 'fixture/repo:new', name: 'New synthetic Skill', directory: 'new', repoOwner: 'fixture', repoName: 'repo', repoBranch: 'main' }] });
      if (mode === 'files') return reply({ files: [], revision: 'fixture' });
      return reply({ skills: [], repos: [], activity: [], targets: [], summary: {} });
    }
    if (p.startsWith('/api/provider-switch')) {
      if (p.endsWith('/client-options')) return reply({ ok: true, args: {}, revision: 'fixture', apps: ['claude','codex','grokbuild'] });
      if (p.endsWith('/claude/language')) return reply({ ok: true, language: null, revision: 'fixture' });
      if (p.endsWith('/status')) return reply({ ok: true, storagePath: '/synthetic/.aitool/provider-switch', codexAuthStash: null, apps: [{ app: 'claude', installed: true, available: true, providers: [], files: [], current: null }, { app: 'codex', installed: true, available: true, providers: [], files: [], current: null }, { app: 'grokbuild', installed: true, available: true, providers: [], files: [], current: null }] });
      if (p.endsWith('/mcp/check')) return reply({ ok: true, check: { status: 'auth-required', reason: 'authorization', tools: [], durationMs: 12 } });
      if (p.endsWith('/mcp')) return reply({ ok: true, apps: ['claude', 'codex'], servers: [{ id: 'fixture-mcp', name: 'Synthetic sign-in server', server: { type: 'http', url: 'https://synthetic.invalid/mcp' }, apps: { claude: true }, check: { status: 'auth-required', reason: 'authorization', tools: [] } }] });
      if (p.endsWith('/providers')) return reply({ ok: true, providers: [] });
      if (p.endsWith('/presets')) return reply({ ok: true, presets: [] });
      if (p.endsWith('/environments')) return reply({ ok: true, roots: {}, apps: ['claude', 'codex', 'dsh'], revision: 'fixture' });
      return reply({ ok: true, providers: [], profiles: [], currentIds: {}, bundles: [], conflicts: {}, suggestions: [], accounts: [], prompts: [], skills: [], backups: [], failures: [], args: {}, revision: 'fixture', apps: [] });
    }
    if (p.startsWith('/api/')) return reply({ ok: true, records: [], providers: [], jobs: [], keys: [] });
    if (p.startsWith('/functions/')) return reply({ ok: true, data: [], rows: [], skills: [], total_tokens: 0, total_cost_usd: 0, conversation_count: 0 });
    return route.continue();
  });
  return { context, page, width, locale, theme, t: key => dictionary[locale][key] };
}
async function capture(s, name, detail = null, measurements = {}) {
  await s.page.evaluate(() => document.fonts.ready); await s.page.evaluate(() => { window.scrollTo(0, 0); for (const element of document.querySelectorAll('*')) if (element.scrollTop > 0) element.scrollTop = 0; });
  if (detail) {
    await detail.scrollIntoViewIfNeeded();
    for (const target of [detail, s.page.getByText('Synthetic sign-in server', { exact: true }), s.page.getByRole('button', { name: s.t('pswitch.mcp.check'), exact: true })]) {
      const box = await target.boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= 960, `${name}: required detail outside viewport`);
    }
  }
  const values = await s.page.evaluate(() => ({ width: document.documentElement.scrollWidth, text: document.body.innerText.length }));
  assert.ok(values.text > 100, `${name}: blank`); assert.ok(values.width <= s.width + 2, `${name}: overflow ${values.width}/${s.width}`);
  const localErrors = await s.page.evaluate(() => window.__acceptanceErrors); if (localErrors?.length) console.log(name, JSON.stringify(localErrors.slice(0, 4)));
  const file = path.join(out, `${name}.png`); await s.page.screenshot({ path: file, fullPage: !detail, animations: 'disabled' }); captures.push({ file, ...values, ...measurements, width: s.width, captureKind: detail ? 'scrolled-state-detail' : 'document-top', fullPage: !detail });
}
try {
  for (const [locale, theme, width] of [['zh', 'light', 1440], ['zh', 'dark', 390], ['zh-TW', 'dark', 1440], ['zh-TW', 'light', 390]]) {
    const s = await scene(locale, theme, width), suffix = `${locale}-${theme}-${width}`;
    currentScene = s;
    if (!mcpOnly) {
    await s.page.goto(base + '/cli-sessions', { waitUntil: 'domcontentloaded' });
    await s.page.getByText(s.t('clisessions.content_search'), { exact: true }).click();
    if ((await search.status()).enabled) await search.configure(false, (await search.status()).revision);
    await s.page.reload(); await s.page.getByText(s.t('clisessions.content_search'), { exact: true }).click();
    await s.page.getByRole('button', { name: s.t('clisessions.content_search_enable'), exact: true }).click();
    for (let i = 0; i < 100 && (await search.status()).running; i++) await new Promise(resolve => setTimeout(resolve, 30));
    await s.page.getByRole('button', { name: s.t('clisessions.content_search_disable'), exact: true }).waitFor();
    await s.page.getByLabel(s.t('clisessions.search'), { exact: true }).fill('refreshToken_error');
    await s.page.locator('button').filter({ hasText: 'refreshToken_error' }).first().waitFor(); await capture(s, 'search-results-' + suffix);
    await s.page.locator('button').filter({ hasText: 'Synthetic session' }).first().click();
    await s.page.waitForTimeout(700); assert.equal(await s.page.locator('input').last().inputValue(), 'refreshtoken_error');
    assert.ok(await s.page.locator('[data-session-hit]').count() > 0, 'reader did not locate the search text');
    const contrast = await s.page.evaluate(() => {
      const pair = element => {
        const style = getComputedStyle(element);
        const luminance = color => {
          const rgb = color.match(/[\d.]+/g).slice(0, 3).map(value => { const channel = Number(value) / 255; return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4; });
          return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
        };
        const fg = luminance(style.color), bg = luminance(style.backgroundColor);
        return { foreground: style.color, background: style.backgroundColor, ratio: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) };
      };
      return { body: pair(document.querySelector('.rounded-tr-sm')), hit: pair(document.querySelector('[data-session-hit]')) };
    });
    assert.ok(contrast.body.ratio >= 4.5 && contrast.hit.ratio >= 4.5, 'reader contrast below 4.5:1');
    await capture(s, 'search-reader-' + suffix, null, { contrast });
    await s.page.getByRole('button', { name: s.t('clisessions.back'), exact: true }).click();
    await s.page.getByRole('button', { name: s.t('clisessions.content_search_disable'), exact: true }).click();
    for (let i = 0; i < 100 && (await search.status()).enabled; i++) await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal((await search.status()).enabled, false);
    await assert.rejects(fs.access(path.join(home, '.aitool/session-search/session-index.db')));
    await s.page.goto(base + '/limits', { waitUntil: 'domcontentloaded' }); await s.page.waitForTimeout(700);
    await capture(s, 'limits-' + suffix);
    if (!cursorConnected) { await s.page.getByRole('button', { name: s.t('limits.cursor.connection.connect'), exact: true }).click(); await s.page.waitForTimeout(2300); }
    await capture(s, 'cursor-connected-' + suffix);
    await s.page.getByRole('button', { name: s.t('limits.cursor.connection.manage'), exact: true }).click();
    await capture(s, 'cursor-menu-' + suffix);
    cursorFail = true; await s.page.getByRole('button', { name: s.t('limits.cursor.connection.reconnect'), exact: true }).click();
    await s.page.getByText(s.t('limits.cursor.connection.failed'), { exact: true }).waitFor();
    await capture(s, 'cursor-error-' + suffix); cursorFail = false;
    await s.page.goto(base + '/skills', { waitUntil: 'domcontentloaded' }); await s.page.getByText('Synthetic skill', { exact: true }).first().waitFor();
    await s.page.getByText(s.t('skills.local.discovered').replace('{{count}}', '1'), { exact: true }).click(); await capture(s, 'skill-discovery-' + suffix);
    await s.page.getByText('Synthetic skill', { exact: true }).first().click();
    await s.page.getByLabel(s.t('skills.local.note'), { exact: true }).fill('Synthetic local note');
    const save = s.page.getByRole('button', { name: s.t('shared.action.save'), exact: true });
    if (await save.isEnabled()) await save.click();
    await capture(s, 'skill-note-' + suffix);
    }
    await s.page.goto(base + '/provider-switch', { waitUntil: 'domcontentloaded' }); await s.page.waitForTimeout(700);
    const mcp = s.page.getByRole('tab', { name: s.t('pswitch.mcp.tab'), exact: true }); await mcp.click();
    await s.page.getByRole('button', { name: s.t('pswitch.mcp.check'), exact: true }).click();
    const authState = s.page.getByText(s.t('pswitch.mcp.health_auth_required'), { exact: true });
    await authState.waitFor(); await capture(s, 'mcp-sign-in-' + suffix, authState);
    await s.context.close();
  }
  assert.deepEqual(errors, []);
  await fs.writeFile(path.join(out, 'ui-evidence.json'), JSON.stringify({ synthetic: true, captures, actions, errors }, null, 2));
  console.log(JSON.stringify({ screenshots: captures.length, actions, errors }));
} catch (error) { console.error(error); console.error(errors); if (currentScene && !currentScene.page.isClosed()) { await currentScene.page.screenshot({ path: path.join(out, "failure-page.png"), fullPage: true }); console.log(await currentScene.page.locator("body").innerText()); } throw error; } finally { await browser.close(); await search.cancel(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(home, { recursive: true, force: true }); }
