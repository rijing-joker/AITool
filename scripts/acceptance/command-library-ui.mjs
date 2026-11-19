// Built Dashboard, authenticated command APIs and isolated native directories.
// All commands are fixtures. No CLI, inference, account or real config is used.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), require = createRequire(path.join(root, 'dashboard/package.json'));
const { chromium } = require('playwright'), commands = require(path.join(root, 'src/lib/provider-switch/commands')), commandApi = require(path.join(root, 'src/lib/provider-switch/command-api')), environments = require(path.join(root, 'src/lib/provider-switch/config-environments'));
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-command-ui-')), out = path.join(root, '.impeccable/review/20261118/commands'); await fs.mkdir(out, { recursive: true });
let fixture, delayReads = false, delayWrites = false, changeStore = false, failRead = false, failStep = false, browser, page;
const captures = [], errors = [], requests = [], assertions = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const json = (res, data, status = 200) => { if (!res.destroyed) { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); } };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1'), p = url.pathname;
  try {
    if (p.startsWith('/_vercel/')) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(''); }
    if (p === '/api/local-auth') return json(res, { token: 'fixture-private-local-auth' });
    if (p === '/api/provider-switch/commands' || p.startsWith('/api/provider-switch/commands/')) {
      requests.push({ method: req.method, path: p, authenticated: req.headers['x-tokentracker-local-auth'] === 'fixture-private-local-auth' });
      if (delayReads && req.method === 'GET') await pause(1200);
      if (delayWrites && req.method === 'POST') await pause(1200);
      if (failRead && req.method === 'GET' && p.endsWith('/commands')) { failRead = false; return json(res, { ok: false, error: 'COMMAND_UNAVAILABLE' }, 503); }
      return environments.run(fixture.roots, async () => {
        if (changeStore && req.method === 'POST' && p.endsWith('/commands')) { changeStore = false; const current = await fixture.service.load(); current.state.outsideFixture = true; await fixture.service.write(current.state); }
        return commandApi.handle(req, res, url, { isAuthorizedLocalMutation: request => request.headers['x-tokentracker-local-auth'] === 'fixture-private-local-auth' }, { service: fixture.service });
      });
    }
    if (p === '/api/provider-switch/status') return json(res, { apps: [{ app: 'claude', current: null, providers: [] }], visibleApps: { claude: true }, storagePath: fixture.service.root() });
    if (p === '/api/provider-switch/skills') return json(res, { skills: [], apps: ['claude', 'pi'] });
    if (p === '/api/provider-switch/distribution') return json(res, { subagents: [], projects: [], roleApps: ['claude', 'pi'], projectApps: ['claude'], projectMcpApps: [], skills: [], mcp: [] });
    if (p === '/api/provider-switch/environments') return json(res, { roots: fixture.roots, apps: ['claude', 'pi'], revision: 'fixture-environment' });
    if (p === '/api/provider-switch/failover') return json(res, { failover: { config: { enabled: false, autoSwitch: false }, apps: {}, suggestions: [], cooldowns: [], actions: [] } });
    if (p.endsWith('/env-conflicts')) return json(res, {});
    if (p.endsWith('/claude/cache-ttl')) return json(res, { ok: true, values: { promptCacheTtl: null, subagentPromptCacheTtl: null }, environment: {}, revision: 'fixture' });
    if (p.endsWith('/claude/language')) return json(res, { ok: true, language: null, revision: 'fixture' });
    if (p.includes('/diagnostics')) return json(res, { diagnostics: [] });
    if (p.includes('/client-options')) return json(res, { ok: true, args: {}, fields: [], options: {}, settings: {}, profiles: [], revision: 'fixture' });
    if (p.startsWith('/api/')) return json(res, { ok: true, apps: [], accounts: [], groups: [], providers: [], profiles: [], currentIds: {}, records: [], keys: [], tags: [], results: [], initialization: { phase: 'ready' }, backups: [], client: { daemon: false, others: false }, roots: {}, fields: {}, revision: 'fixture' });
    if (p.startsWith('/functions/')) return json(res, { ok: true, data: [], rows: [] });
    const dist = path.join(root, 'dashboard/dist'), file = path.resolve(dist, '.' + p); if (!file.startsWith(dist + path.sep)) return json(res, { error: 'Forbidden' }, 403);
    const stat = await fs.stat(file).catch(() => null), target = stat?.isFile() ? file : path.join(dist, 'index.html');
    res.writeHead(200, { 'content-type': target.endsWith('.js') ? 'text/javascript' : target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : 'text/html' }); res.end(await fs.readFile(target));
  } catch (error) { json(res, { ok: false, error: error.message }, 500); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const origin = `http://127.0.0.1:${server.address().port}`;
const dictionaries = Object.fromEntries(await Promise.all(['zh', 'zh-TW'].map(async locale => [locale, Object.assign({}, ...await Promise.all(['core', 'dashboard'].map(async namespace => JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/${namespace}.json`))))))])));
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.AITOOL_ACCEPTANCE_CHROME || path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell') });
  for (const locale of ['zh', 'zh-TW']) for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
    const directory = path.join(temporary, `${locale}-${theme}-${width}`), roots = Object.fromEntries(['claude', 'pi', 'gemini', 'opencode'].map(app => [app, path.join(directory, app)]));
    await Promise.all(Object.values(roots).map(dir => fs.mkdir(dir, { recursive: true })));
    fixture = { roots, service: commands.createService({ root: path.join(directory, 'library'), onStep: async stage => { if (failStep && stage === 'after-file') { failStep = false; throw new Error('injected native transaction failure'); } } }) };
    const nativeFile = path.join(roots.claude, 'commands', 'team', 'native-review.md'), nativeRaw = '---\r\ndescription: 原生审查说明 / 原生審查說明\r\nunknown: [keep, all]\r\n# retain metadata comment\r\n---\r\nReview $ARGUMENTS[0] and $ARGUMENTS\r\n'; await fs.mkdir(path.dirname(nativeFile), { recursive: true }); await fs.writeFile(nativeFile, nativeRaw, { mode: 0o644 });
    delayReads = false; delayWrites = false; changeStore = false; failRead = false; failStep = false;
    const context = await browser.newContext({ viewport: { width, height: 1100 }, reducedMotion: 'reduce' }); await context.addInitScript(({ locale, theme }) => { localStorage.setItem('tokentracker-locale', locale); localStorage.setItem('tokentracker-theme', theme); }, { locale, theme });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort()); page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.stack || error.message));
    const t = (key, params = {}) => { assert.ok(dictionaries[locale][key], key); return dictionaries[locale][key].replace(/\{\{(\w+)\}\}/g, (match, key) => params[key] ?? match); };
    const panel = page.locator('details').filter({ has: page.locator('h2').filter({ hasText: t('pswitch.commands.title') }) });
    const button = key => panel.getByRole('button', { name: t('pswitch.commands.' + key), exact: true });
    const capture = async (name, focus = panel) => {
      await page.evaluate(() => { document.scrollingElement.scrollTo(0, 0); document.getElementById('app-main-content')?.scrollTo(0, 0); }); await focus.evaluate(node => node.scrollIntoView({ block: 'start' }));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'page fits viewport');
      const file = path.join(out, `${name}-${locale}-${theme}-${width}.png`); await page.screenshot({ path: file, fullPage: true, animations: 'disabled' }); captures.push({ name, locale, theme, width, file });
    };
    const apiCount = requests.length; await page.goto(origin + '/provider-switch'); await page.getByRole('tab', { name: t('pswitch.skills.tab'), exact: true }).click(); await panel.waitFor(); assert.equal(requests.length, apiCount); await capture('collapsed');
    delayReads = true; await panel.locator(':scope > summary').click(); await panel.getByRole('status').waitFor(); await capture('loading'); delayReads = false; await panel.getByText(t('pswitch.commands.empty'), { exact: true }).waitFor(); await capture('empty');
    await button('create').click(); const nameField = panel.getByLabel(t('pswitch.commands.name'), { exact: true }), bodyField = panel.getByLabel(t('pswitch.commands.prompt'), { exact: true });
    await nameField.fill('review'); await bodyField.fill('Review $1 and all $ARGUMENTS\nFixture body — ' + 'long-content '.repeat(20)); await capture('draft');
    await page.getByRole('tab', { name: t('pswitch.mcp.tab'), exact: true }).click(); const guard = page.getByRole('dialog'); await guard.waitFor(); await capture('navigation-guard', guard); await guard.getByRole('button', { name: t('shared.unsaved.keep_editing'), exact: true }).click();
    delayWrites = true; await button('save').click(); await panel.getByText(t('pswitch.commands.phase.saving'), { exact: true }).first().waitFor(); await capture('saving', bodyField); delayWrites = false; await panel.getByText(t('pswitch.commands.saved'), { exact: true }).waitFor(); await capture('saved', bodyField);
    await panel.getByRole('checkbox', { name: 'Claude Code', exact: true }).check(); await panel.getByRole('checkbox', { name: 'Pi', exact: true }).check(); await button('prepare').click(); await panel.getByText(t('pswitch.commands.file_preview'), { exact: true }).waitFor();
    const projected = panel.getByText(t('pswitch.commands.projected_full'), { exact: true }); await projected.first().click(); await capture('file-preview', projected.first());
    assert.equal(await fs.stat(path.join(roots.pi, 'prompts', 'review.md')).catch(() => null), null); await button('apply').click(); await panel.getByText(t('pswitch.commands.result.completed'), { exact: true }).first().waitFor();
    assert.match(await fs.readFile(path.join(roots.claude, 'commands', 'review.md'), 'utf8'), /\$ARGUMENTS\[0\]/); assert.match(await fs.readFile(path.join(roots.pi, 'prompts', 'review.md'), 'utf8'), /\$1/); await capture('distributed', bodyField);
    const ownedFile = path.join(roots.claude, 'commands', 'review.md'), ownedRaw = await fs.readFile(ownedFile, 'utf8'); await fs.writeFile(ownedFile, 'External fixture edit'); await button('prepare').click(); await panel.getByText(t('pswitch.commands.error.changed'), { exact: false }).last().waitFor(); assert.equal(await button('apply').isDisabled(), true); await capture('native-conflict', panel.getByText(t('pswitch.commands.error.changed'), { exact: false }).last()); assert.equal(await fs.readFile(ownedFile, 'utf8'), 'External fixture edit');
    await fs.writeFile(ownedFile, ownedRaw); await button('prepare').click(); await button('apply').click(); await panel.getByText(t('pswitch.commands.result.completed'), { exact: true }).first().waitFor();
    await bodyField.fill('retained conflict draft'); changeStore = true; await button('save').click(); await panel.getByRole('alert').filter({ hasText: t('pswitch.commands.error.changed') }).waitFor(); assert.equal(await bodyField.inputValue(), 'retained conflict draft'); await capture('library-conflict', button('save'));
    await button('refresh').click(); await button('reload_selected').click(); const discard = page.getByRole('dialog'); await discard.waitFor(); await capture('discard-guard', discard); await discard.getByRole('button', { name: t('pswitch.commands.discard'), exact: true }).click(); await bodyField.filter({ hasText: '' }).waitFor(); await page.waitForFunction(text => [...document.querySelectorAll('textarea')].some(element => element.value.startsWith(text)), 'Review $1');
    await button('disable').click(); await panel.getByText(t('pswitch.commands.action.remove'), { exact: false }).first().waitFor(); await capture('disable-preview', panel.getByText(t('pswitch.commands.file_preview'), { exact: true })); await button('apply').click(); await panel.getByText(t('pswitch.commands.result.completed'), { exact: true }).first().waitFor(); assert.equal(await fs.stat(ownedFile).catch(() => null), null);
    await panel.getByRole('checkbox', { name: 'Claude Code', exact: true }).check(); await button('prepare').click(); failStep = true; await button('apply').click(); await panel.getByText(t('pswitch.commands.result.restored'), { exact: true }).first().waitFor(); assert.equal(await fs.stat(ownedFile).catch(() => null), null); await capture('failure-restored', bodyField);
    await button('close_editor').click(); await panel.getByText(t('pswitch.commands.discover_title'), { exact: true }).click(); await button('discover').click(); await button('inspect').click(); await panel.getByText(t('pswitch.commands.native_full'), { exact: true }).click(); await capture('native-source', panel.getByText(t('pswitch.commands.native_full'), { exact: true }));
    assert.equal(await panel.locator('pre').last().textContent(), nativeRaw); await button('import').click(); await panel.getByText(t('pswitch.commands.imported'), { exact: true }).waitFor(); assert.equal(await fs.readFile(nativeFile, 'utf8'), nativeRaw); await capture('imported', panel.getByLabel(t('pswitch.commands.prompt'), { exact: true }));
    await panel.getByRole('checkbox', { name: 'Claude Code', exact: true }).check(); await button('prepare').click(); await panel.getByText(t('pswitch.commands.action.adopt'), { exact: false }).waitFor(); await button('apply').click(); await panel.getByText(t('pswitch.commands.result.completed'), { exact: true }).first().waitFor();
    await button('disable').click(); await panel.getByText(t('pswitch.commands.action.restore'), { exact: false }).waitFor(); await capture('original-restore-preview', panel.getByText(t('pswitch.commands.file_preview'), { exact: true })); await button('apply').click(); await panel.getByText(t('pswitch.commands.result.completed'), { exact: true }).first().waitFor(); assert.equal(await fs.readFile(nativeFile, 'utf8'), nativeRaw); assert.equal((await fs.stat(nativeFile)).mode & 0o777, 0o644);
    await panel.getByText(t('pswitch.commands.recovery_title'), { exact: true }).click(); await button('load_recovery').click(); await button('inspect_recovery').first().click(); await button('recover').waitFor(); await capture('recovery-preview', panel.getByText(t('pswitch.commands.recovery_title'), { exact: true })); await button('recover').click(); await panel.getByText(t('pswitch.commands.result.restored'), { exact: true }).first().waitFor(); await page.waitForFunction(label => [...document.querySelectorAll('button')].some(node => node.textContent.trim() === label && !node.disabled), t('pswitch.commands.load_recovery')); assert.equal(await button('inspect_recovery').first().isEnabled(), true); await panel.locator('li').filter({ hasText: t('pswitch.commands.result.restored') }).first().waitFor(); await capture('recovered', panel.getByText(t('pswitch.commands.recovery_title'), { exact: true }));
    const picker = panel.getByRole('combobox', { name: t('pswitch.commands.client'), exact: true }); await picker.click(); await page.getByRole('option', { name: 'Codex', exact: true }).click(); assert.equal(await button('discover').isDisabled(), true); await capture('unsupported', picker);
    failRead = true; await button('refresh').click(); await panel.getByRole('alert').waitFor(); await capture('read-error', panel.getByRole('alert')); await button('refresh').click(); await panel.getByRole('alert').waitFor({ state: 'hidden' }); await capture('retry');
    const summary = panel.locator(':scope > summary'); await summary.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab'); assert.ok(await summary.evaluate(node => node.matches(':focus-visible'))); await capture('keyboard');
    assertions.push({ locale, theme, width, exactNativeSource: true, localImportOnly: true, nativeProjection: true, outsideEditsPreserved: true, restoredMode: true, rollback: true, recovery: true, draftGuard: true }); await context.close();
  }
  assert.deepEqual(errors, []); const sources = ['src/lib/provider-switch/command-adapters.js', 'src/lib/provider-switch/command-files.js', 'src/lib/provider-switch/commands.js', 'src/lib/provider-switch/command-distribution.js', 'src/lib/provider-switch/command-api.js', 'src/lib/provider-switch/backup-export.js', 'src/lib/provider-switch/api.js', 'dashboard/src/pages/ProviderSwitchPage.jsx', 'dashboard/src/lib/command-api.ts', 'dashboard/src/pages/command-library-panel.jsx', 'dashboard/src/pages/provider-skills-panel.jsx', 'dashboard/src/content/copy.csv', 'dashboard/src/content/i18n/zh/dashboard.json', 'dashboard/src/content/i18n/zh-TW/dashboard.json'];
  const hashes = {}; for (const file of sources) hashes[file] = crypto.createHash('sha256').update(await fs.readFile(path.join(root, file))).digest('hex');
  for (const capture of captures) capture.sha256 = crypto.createHash('sha256').update(await fs.readFile(capture.file)).digest('hex');
  const result = { captures, requests, errors, assertions, sourceHashes: hashes, evidence: 'built dashboard, real authenticated command handler, private synthetic native directories; no command execution or real user files' };
  await fs.writeFile(path.join(out, 'results.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify({ captures: captures.length, requests: requests.length, errors, out }));
} catch (error) { if (page && !page.isClosed()) { await page.screenshot({ path: path.join(out, 'failed-run.png'), fullPage: true }); await fs.writeFile(path.join(out, 'failed-run.txt'), JSON.stringify({ error: error.stack, errors, body: await page.locator('body').innerText() }, null, 2)); } throw error; }
finally { await browser?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(temporary, { recursive: true, force: true }); }
