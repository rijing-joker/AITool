// Production dashboard + actual authenticated local API in a disposable home.
// Only public forge HTTP responses are deterministic fixtures; native targets,
// inventory workers, registry writes and install/restore operations are real.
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
const originalHome = os.homedir(), home = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-skill-forges-ui-'));
os.homedir = () => home; process.env.HOME = home; process.env.USERPROFILE = home;
for (const [key, suffix] of Object.entries({ CODEX_HOME: '.codex', PI_CODING_AGENT_DIR: '.pi/agent', DSH_HOME: '.dsh', KIMI_CODE_HOME: '.kimi-code', TOKENTRACKER_GROK_HOME: '.grok', TOKENTRACKER_ANTIGRAVITY_HOME: '.antigravity', ZCODE_HOME: '.zcode', TOKENTRACKER_OPENCLAW_HOME: '.openclaw' })) process.env[key] = path.join(home, suffix);
const manager = require(path.join(root, 'src/lib/skills-manager'));
const cache = require(path.join(root, 'src/lib/skills-inventory-cache'));
const queuePath = path.join(home, '.tokentracker/queue.jsonl');
await fs.mkdir(path.dirname(queuePath), { recursive: true }); await fs.writeFile(queuePath, '');
const handler = require(path.join(root, 'src/lib/local-api')).createLocalApiHandler({ queuePath });
const out = path.join(root, '.impeccable/review/20261118/skill-forges'); await fs.mkdir(out, { recursive: true });
const registryPath = path.join(home, '.tokentracker/skills/registry.json');
const SHA = 'a'.repeat(40), NEXT = 'b'.repeat(40), requests = [], captures = [], errors = [];
let commit = SHA, fail = false, delayed = false;
const realFetch = globalThis.fetch;
globalThis.fetch = async (raw, init) => {
  const url = new URL(raw);
  if (!['api.github.com', 'raw.githubusercontent.com', 'forge.example:8443', 'gitlab.example'].includes(url.host)) return realFetch(raw, init);
  requests.push({ host: url.host, path: url.pathname, ref: url.searchParams.get('ref'), redirect: init?.redirect });
  assert.equal(init?.headers?.Authorization, undefined);
  if (fail) return new Response('', { status: 503 });
  if (url.pathname.includes('/commits/')) return new Response(JSON.stringify(url.pathname.includes('/repository/') ? { id: commit } : { sha: commit }));
  const entries = [{ type: 'blob', path: 'review/SKILL.md', sha: commit, id: commit, mode: '100644' }];
  if (url.pathname.includes('/git/trees/')) return new Response(JSON.stringify({ tree: entries }));
  if (url.pathname.endsWith('/repository/tree')) return new Response(JSON.stringify(entries), { headers: { 'x-next-page': '' } });
  return new Response(`---\nname: Repository review\ndescription: Deterministic public repository fixture\n---\n\n# Review\nRead the diff before applying changes.\nCommit ${commit}.\n`);
};
const json = (res, value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost'), p = url.pathname;
  try {
    if (p.startsWith('/_vercel/')) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(''); }
    if (p === '/functions/tokentracker-skills' || p === '/api/local-auth') {
      if (delayed && req.method === 'POST') await new Promise(resolve => setTimeout(resolve, 700));
      return handler(req, res, url);
    }
    if (p.startsWith('/api/')) return json(res, { ok: true, providers: [], records: [], keys: [], tags: [], initialization: { phase: 'ready' } });
    if (p.startsWith('/functions/')) return json(res, { ok: true, rows: [], data: [] });
    const dist = path.join(root, 'dashboard/dist'), file = path.resolve(dist, '.' + p);
    if (!file.startsWith(dist + path.sep)) return json(res, { error: 'Forbidden' }, 403);
    const stat = await fs.stat(file).catch(() => null), target = stat?.isFile() ? file : path.join(dist, 'index.html');
    res.writeHead(200, { 'content-type': target.endsWith('.js') ? 'text/javascript' : target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : 'text/html' }); res.end(await fs.readFile(target));
  } catch (error) { if (!res.writableEnded) json(res, { error: error.message }, 500); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.AITOOL_ACCEPTANCE_CHROME || path.join(originalHome, '.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell');
const browser = await chromium.launch({ headless: true, executablePath });
const dictionaries = Object.fromEntries(await Promise.all(['zh', 'zh-TW'].map(async locale => [locale, JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/core.json`)))])));
try {
  for (const locale of ['zh', 'zh-TW']) for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
    fail = false; commit = SHA; delayed = false;
    await fs.rm(path.join(home, '.tokentracker/skills'), { recursive: true, force: true }); await fs.mkdir(path.dirname(registryPath), { recursive: true });
    await fs.writeFile(registryPath, JSON.stringify({ repos: [], skills: [] })); cache.invalidate();
    manager.addRepo({ owner: 'owner', name: 'skills', branch: 'main' });
    manager.addRepo({ url: 'https://forge.example:8443/owner/skills', forge: 'gitea', ref: 'feature/x' });
    const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
    await context.addInitScript(({ locale, theme }) => { localStorage.setItem('tokentracker-locale', locale); localStorage.setItem('tokentracker-theme', theme); }, { locale, theme });
    await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message));
    const t = key => { assert.ok(dictionaries[locale][key], key); return dictionaries[locale][key]; };
    const capture = async name => {
      await page.evaluate(() => { document.scrollingElement.scrollTo(0, 0); document.getElementById('app-main-content')?.scrollTo(0, 0); });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const file = path.join(out, `${name}-${locale}-${theme}-${width}.png`); await page.screenshot({ path: file, fullPage: true, animations: 'disabled' }); captures.push({ name, locale, theme, width, file });
    };
    await page.goto(base + '/skills?tab=browse'); await page.getByRole('button', { name: t('skills.browse.manage_sources'), exact: false }).click();
    const urlInput = page.getByLabel(t('skills.repo.url'));
    await urlInput.waitFor(); await page.getByText('forge.example:8443/owner/skills', { exact: true }).first().waitFor();
    await capture('sources');
    await urlInput.fill('https://gitlab.example/team/nested/skills/-/tree/feature/x/review');
    await page.getByRole('button', { name: t('skills.repo.add'), exact: true }).click();
    await page.getByRole('alert').filter({ hasText: t('skills.repo.error.hosting') }).waitFor();
    assert.equal(await urlInput.inputValue(), 'https://gitlab.example/team/nested/skills/-/tree/feature/x/review'); await capture('hosting-error');
    await page.getByLabel(t('skills.repo.hosting')).click(); await page.getByRole('option', { name: 'GitLab', exact: true }).click();
    await page.getByLabel(t('skills.repo.ref')).fill('feature/x');
    delayed = true; await page.getByRole('button', { name: t('skills.repo.add'), exact: true }).click(); await capture('saving');
    await page.getByText('gitlab.example/team/nested/skills', { exact: true }).first().waitFor(); delayed = false;
    assert.equal(await urlInput.inputValue(), ''); await capture('saved');
    const registry = JSON.parse(await fs.readFile(registryPath)); assert.equal(registry.repos.length, 3); const gitlab = registry.repos.find(row => row.forge === 'gitlab'); assert.equal(gitlab.ref, 'feature/x'); assert.equal(gitlab.directory, 'review');
    const token = (await (await realFetch(base + '/api/local-auth')).json()).token;
    const api = async body => { const response = await realFetch(base + '/functions/tokentracker-skills', { method: 'POST', headers: { 'content-type': 'application/json', 'x-tokentracker-local-auth': token, origin: base }, body: JSON.stringify(body) }); const data = await response.json(); assert.equal(response.status, 200, JSON.stringify(data)); return data; };
    const discoveries = await (await realFetch(base + '/functions/tokentracker-skills?mode=discover')).json(); const skill = discoveries.skills.find(row => row.repoForge === 'gitlab');
    fail = true;
    const installButton = page.getByRole('button', { name: t('skills.action.install'), exact: true }).first();
    await installButton.click();
    await page.getByRole('alert').filter({ hasText: t('skills.repo.error.http').replace('{{status}}', '503') }).waitFor();
    await capture('install-error');
    assert.equal(JSON.parse(await fs.readFile(registryPath)).skills.length, 0);
    fail = false;
    const installed = (await api({ action: 'install', skill, targets: ['claude'] })).skill; assert.ok(installed.repositorySource.commit === SHA);
    await page.goto(base + '/skills?skill=' + encodeURIComponent(installed.id));
    await page.getByRole('heading', { name: 'Repository review', exact: true }).last().waitFor(); await page.getByText(t('skills.repo.commit').replace('{{commit}}', SHA), { exact: true }).waitFor(); await capture('installed');
    commit = NEXT; const update = await api({ action: 'update_all', ids: [installed.id] }); assert.equal(update.updated, 1);
    await api({ action: 'uninstall', id: installed.id }); await api({ action: 'restore', id: installed.id });
    const restored = JSON.parse(await fs.readFile(registryPath)).skills.find(row => row.id === installed.id); assert.deepEqual(restored.targets, ['claude']); assert.equal(restored.repositorySource.commit, NEXT);
    await page.goto(base + '/skills?tab=browse'); await page.getByRole('button', { name: t('skills.browse.manage_sources'), exact: false }).click();
    const firstInput = page.getByLabel(t('skills.repo.url')); await firstInput.waitFor();
    for (let i = 0; i < 70 && !await firstInput.evaluate(el => el === document.activeElement); i++) await page.keyboard.press('Tab');
    assert.equal(await firstInput.evaluate(el => el === document.activeElement && el.matches(':focus-visible')), true); await capture('keyboard');
    fail = true; await page.getByRole('button', { name: t('skills.action.refresh'), exact: true }).click();
    await page.getByText(t('skills.repo.discovery_unavailable'), { exact: true }).waitFor(); await capture('retry');
    assert.equal(await page.getByText(t('skills.empty.browse'), { exact: true }).count(), 0);
    await page.getByRole('button', { name: t('skills.browse.manage_sources'), exact: false }).click();
    assert.equal(await page.getByLabel(t('skills.repo.url')).count(), 0);
    await page.getByText(t('skills.repo.discovery_unavailable'), { exact: true }).waitFor(); await capture('collapsed-error');
    fail = false; await page.getByRole('button', { name: t('skills.repo.retry'), exact: true }).click();
    await page.getByText('Repository review', { exact: true }).first().waitFor();
    assert.equal(await page.getByText(t('skills.repo.discovery_unavailable'), { exact: true }).count(), 0); await capture('retry-success');
    await context.close();
  }
  assert.deepEqual(errors, []);
  await fs.writeFile(path.join(out, 'results.json'), JSON.stringify({ captures, errors, requests, home, evidence: 'actual local API, native temp projections, built dashboard; public repository responses are fixtures' }, null, 2));
  console.log(JSON.stringify({ captures: captures.length, errors, requests: requests.length, out, home }));
} catch (error) {
  const page = browser.contexts().at(-1)?.pages().at(-1);
  if (page) { await page.screenshot({ path: path.join(out, 'failed-run.png'), fullPage: true }); await fs.writeFile(path.join(out, 'failed-run.txt'), JSON.stringify({ error: error.message, errors, body: await page.locator('body').innerText() }, null, 2)); }
  throw error;
} finally { globalThis.fetch = realFetch; await browser.close(); await handler.close(); await new Promise(resolve => server.close(resolve)); }
