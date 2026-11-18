// Production Dashboard and authenticated local APIs, actual external core,
// isolated native config and loopback inference/tool fixtures. No real keys.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import cp from 'node:child_process';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const root = process.cwd(), require = createRequire(path.join(root, 'dashboard/package.json'));
const { chromium } = require('playwright'), YAML = require('yaml');
const binary = process.argv[2]; assert.ok(binary && path.isAbsolute(binary), 'Pass the absolute external core path');
const originalHome = os.homedir(), home = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-fixed-ui-'));
os.homedir = () => home; process.env.AITOOL_CORE_BIN = binary;
const paths = require(path.join(root, 'src/lib/proxy/paths')), { handleProxyApiRequest } = require(path.join(root, 'src/lib/proxy/api'));
const { withFileLock } = require(path.join(root, 'src/lib/fs')), protocol = require(path.join(root, 'src/lib/proxy/fixed-task-protocol'));
const out = path.join(root, '.impeccable/review/20261118/fixed-task'); await fs.mkdir(out, { recursive: true }); await fs.mkdir(paths.proxyRoot, { recursive: true }); await fs.mkdir(paths.usageDir, { recursive: true });
const captures = [], errors = [], apiReads = [], upstreamCalls = []; let mode = 'normal', gate, release, failNext = false, page, core, server, browser, leaseRelease;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms)), listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const close = server => server ? new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) : Promise.resolve();
const sourceLabel = 'fixture.reviewed@example.com — long supplier name for a native fixed-task check';
const upstream = http.createServer(async (req, res) => {
  const chunks = []; for await (const chunk of req) chunks.push(chunk); const body = JSON.parse(Buffer.concat(chunks));
  assert.equal(req.headers.authorization, 'Bearer fixture-selected-key'); assert.equal(body.model, 'native-fixture-model');
  upstreamCalls.push({ model: body.model, mode }); const task = protocol.TASKS.find(task => task.prompt === body.messages[0].content); assert.ok(task);
  if (mode === 'error') { res.writeHead(503, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'PRIVATE_FIXTURE_ERROR' })); }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const event = (delta, finish = null, usage) => res.write(`data: ${JSON.stringify({ id: 'fixture-' + upstreamCalls.length, object: 'chat.completion.chunk', model: 'reported-fixture-model', choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`);
  if (mode === 'hang') { event({ content: 'partial' }); return; }
  const followup = body.messages.some(row => row.role === 'tool');
  if (task.tool && !followup) event({ tool_calls: [{ index: 0, id: 'provider:call/' + task.id, type: 'function', function: { name: task.tool, arguments: JSON.stringify(task.args) } }] });
  else event({ content: mode === 'mismatch' ? 'wrong fixture answer' : Array.isArray(task.answer) ? task.answer.join(',') : String(task.answer) });
  await delay(mode === 'slow' ? 900 : 20);
  event({}, task.tool && !followup ? 'tool_calls' : 'stop', mode === 'missing' ? undefined : { prompt_tokens: 20, completion_tokens: task.id === 'squares-64' ? 256 : 10, total_tokens: task.id === 'squares-64' ? 276 : 30 }); res.end('data: [DONE]\n\n');
});
const json = (res, data, status = 200) => { if (!res.destroyed) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); } };
try {
  await listen(upstream); const reserve = http.createServer(); await listen(reserve); const port = reserve.address().port; await close(reserve);
  const doc = { 'config-version': 8, server: { host: '127.0.0.1', port }, management: { 'secret-key': 'fixture-management-key', 'disable-control-panel': true, 'allow-remote': false }, access: { 'api-keys': ['fixture-client-key'] }, oauth: { 'auth-dir': path.join(home, 'empty-auths') },
    'api-keys': { 'openai-compatibility': [{ name: sourceLabel, 'base-url': `http://127.0.0.1:${upstream.address().port}/v1`, keys: [{ 'api-key': 'fixture-unused-key', 'proxy-url': 'direct' }, { 'api-key': 'fixture-selected-key', 'proxy-url': 'direct' }], models: [{ name: 'native-fixture-model', alias: 'public-fixture-model' }] }] }, observability: { logs: { 'request-log': false, 'error-logs-max-files': 0 }, usage: { 'usage-statistics-enabled': true } } };
  await fs.mkdir(doc.oauth['auth-dir']); await fs.writeFile(paths.configPath, YAML.stringify(doc), { mode: 0o600 });
  await fs.writeFile(paths.settingsPath, JSON.stringify({ autoStart: false, managementKey: 'fixture-management-key' }), { mode: 0o600 });
  await fs.writeFile(paths.pricingPath, JSON.stringify({ version: 2, fetchedAt: Date.now(), models: { 'reported-fixture-model': { input: 1, output: 2 } } }));
  core = cp.spawn(binary, ['-config', paths.configPath, '-local-model'], { cwd: home, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/v1/models`, { headers: { authorization: 'Bearer fixture-client-key' }, signal: AbortSignal.timeout(1000) })).ok) break; } catch {} if (core.exitCode !== null) throw new Error('Core did not start'); await delay(50); }
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1'), p = url.pathname;
    try {
      if (p.startsWith('/_vercel/')) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(''); }
      if (p === '/api/local-auth') return json(res, { token: 'fixture-local-auth' });
      if (p.startsWith('/api/proxy/fixed-tasks')) { apiReads.push({ method: req.method, path: req.url }); if (gate && p.endsWith('/targets')) await gate; if (failNext && p.endsWith('/targets')) { failNext = false; return json(res, { ok: false, error: 'FIXED_TASK_UNAVAILABLE' }, 503); } return handleProxyApiRequest(req, res, url, { isAuthorizedLocalMutation: request => request.headers['x-tokentracker-local-auth'] === 'fixture-local-auth' }); }
      if (p.startsWith('/api/proxy/usage/') || p === '/api/proxy/budget' || p === '/api/proxy/manual-balances' || p === '/api/proxy/privacy') return handleProxyApiRequest(req, res, url, { isAuthorizedLocalMutation: () => true });
      if (p === '/api/proxy/status') return json(res, { ok: true, core: { installed: true, running: true, version: '8.0.76', port }, bridge: { running: true } });
      if (p.startsWith('/api/')) return json(res, { ok: true, providers: [], records: [], keys: [], tags: [], results: [], plugins: [], models: [], initialization: { phase: 'ready' }, fields: {}, revision: 'fixture' });
      if (p.startsWith('/functions/')) return json(res, { ok: true, data: [], rows: [], total_tokens: 0, total_cost_usd: 0 });
      const dist = path.join(root, 'dashboard/dist'), file = path.resolve(dist, '.' + p); if (!file.startsWith(dist + path.sep)) return json(res, { error: 'Forbidden' }, 403);
      const stat = await fs.stat(file).catch(() => null), target = stat?.isFile() ? file : path.join(dist, 'index.html'); res.writeHead(200, { 'content-type': target.endsWith('.js') ? 'text/javascript' : target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : 'text/html' }); res.end(await fs.readFile(target));
    } catch (error) { json(res, { ok: false, error: error.message }, 500); }
  });
  await listen(server); const origin = `http://127.0.0.1:${server.address().port}`;
  const authenticated = async (route, method = 'GET', body) => {
    const response = await fetch(origin + '/api/proxy/fixed-tasks' + route, { method, headers: { 'x-tokentracker-local-auth': 'fixture-local-auth', ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); const result = await response.json(); assert.equal(result.ok, true, JSON.stringify(result)); return result;
  };
  assert.equal((await fetch(origin + '/api/proxy/fixed-tasks')).status, 403);
  const catalog = await authenticated('/targets'), target = { section: 'openai-compatibility', groupIndex: 0, keyIndex: 1, model: 'public-fixture-model', revision: catalog.revision };
  const finish = async id => { for (let i = 0; i < 250; i++) { const { job } = await authenticated('/' + id); if (!['running', 'queued'].includes(job.phase)) return job; await delay(40); } throw new Error('Fixture job did not finish'); };
  const seed = async selectedMode => { mode = selectedMode; const { preview } = await authenticated('/prepare', 'POST', { target }), { job } = await authenticated('', 'POST', { previewId: preview.id, timeoutMs: 5000 }); return finish(job.id); };
  const dictionaries = Object.fromEntries(await Promise.all(['zh', 'zh-TW'].map(async locale => [locale, Object.assign({}, ...await Promise.all(['core', 'dashboard'].map(async ns => JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/${ns}.json`))))))])));
  const executablePath = process.env.AITOOL_ACCEPTANCE_CHROME || path.join(originalHome, '.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell'); browser = await chromium.launch({ headless: true, executablePath });
  let seeded;
  for (const locale of ['zh', 'zh-TW']) for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
    const historyRoot = path.join(paths.proxyRoot, 'fixed-tasks'), archived = [];
    for (const name of await fs.readdir(historyRoot).catch(() => [])) if (name.endsWith('.json')) { archived.push([name, await fs.readFile(path.join(historyRoot, name))]); await fs.rm(path.join(historyRoot, name)); }
    const context = await browser.newContext({ viewport: { width, height: 1200 }, reducedMotion: 'reduce' }); await context.addInitScript(({ locale, theme }) => { localStorage.setItem('tokentracker-locale', locale); localStorage.setItem('tokentracker-theme', theme); }, { locale, theme });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort()); page = await context.newPage(); page.setDefaultTimeout(20000); page.on('pageerror', error => errors.push(error.stack || error.message));
    const t = (key, params = {}) => { assert.ok(dictionaries[locale][key], key); return dictionaries[locale][key].replace(/\{\{(\w+)\}\}/g, (_, key) => params[key] ?? ''); };
    const panel = page.locator('details').filter({ has: page.getByRole('heading', { name: t('proxy.fixed.title'), exact: true }) }), summary = panel.locator('summary');
    const capture = async (name, focus = panel) => {
      await page.evaluate(() => { document.scrollingElement.scrollTo(0, 0); document.getElementById('app-main-content')?.scrollTo(0, 0); }); await focus.evaluate(node => node.scrollIntoView({ block: 'start' }));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Page must fit viewport');
      const file = path.join(out, `${name}-${locale}-${theme}-${width}.png`); await page.screenshot({ path: file, fullPage: true, animations: 'disabled' }); captures.push({ name, locale, theme, width, file });
    };
    const inspect = async id => {
      const { job } = await authenticated('/' + id), { jobs } = await authenticated('');
      const buttons = panel.getByRole('button', { name: t('proxy.fixed.inspect_job', { source: job.source.label, model: job.target.model }), exact: true });
      await panel.getByRole('button', { name: t('proxy.fixed.refresh_jobs'), exact: true }).click();
      const index = jobs.findIndex(row => row.id === id);
      for (let i = 0; i < 100 && await buttons.count() !== jobs.length; i++) await delay(30);
      assert.equal(await buttons.count(), jobs.length); await buttons.nth(index).click();
      return panel.getByRole('region', { name: t('proxy.fixed.detail'), exact: true });
    };
    const before = apiReads.length; await page.goto(origin + '/proxy#requests'); await summary.waitFor(); assert.equal(apiReads.length, before); await capture('collapsed');
    gate = new Promise(resolve => { release = resolve; }); await summary.click(); await panel.getByRole('status').filter({ hasText: t('proxy.loading') }).first().waitFor(); await capture('loading'); release(); gate = null;
    await panel.getByRole('combobox', { name: t('proxy.fixed.group'), exact: true }).waitFor();
    // The first run proves empty state via real storage; later locale views
    // use a fresh isolated history directory with only the prepared fixtures.
    await panel.getByText(t('proxy.fixed.empty'), { exact: true }).waitFor(); await capture('empty');
    for (const [name, data] of archived) await fs.writeFile(path.join(historyRoot, name), data, { mode: 0o600 });
    if (archived.length) await panel.getByRole('button', { name: t('proxy.fixed.refresh_jobs'), exact: true }).click();
    await capture('ready');
    await summary.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab'); assert.ok(await summary.evaluate(node => node.matches(':focus-visible'))); await capture('keyboard');
    const choose = async (key, option) => { await panel.getByRole('combobox', { name: t(key), exact: true }).click(); await page.getByRole('option', { name: option, exact: true }).click(); };
    await choose('proxy.fixed.group', sourceLabel); await choose('proxy.fixed.key', t('proxy.fixed.key_reference', { index: 2, reference: catalog.groups[0].keys[1].reference })); await choose('proxy.fixed.model', 'public-fixture-model'); await capture('selection');
    const modelCalls = upstreamCalls.length; await panel.getByRole('button', { name: t('proxy.fixed.prepare'), exact: true }).click(); await panel.getByRole('button', { name: t('proxy.fixed.run'), exact: true }).waitFor({ state: 'visible' }); await page.waitForFunction(text => [...document.querySelectorAll('button')].some(button => button.textContent === text && !button.disabled), t('proxy.fixed.run')); assert.equal(upstreamCalls.length, modelCalls); await capture('preview', panel.getByRole('region', { name: t('proxy.fixed.preview_details'), exact: true }));
    let leaseEntered; const leaseReady = new Promise(resolve => { leaseEntered = resolve; }); const lease = withFileLock(path.join(paths.proxyRoot, 'fixed-tasks', 'active'), async () => { leaseEntered(); await new Promise(resolve => { leaseRelease = resolve; }); }); await leaseReady;
    mode = 'slow'; await panel.getByRole('button', { name: t('proxy.fixed.run'), exact: true }).click();
    const region = panel.getByRole('region', { name: t('proxy.fixed.detail'), exact: true }); await region.getByRole('status').filter({ hasText: t('proxy.fixed.phase.queued') }).waitFor(); await capture('queued'); const { jobs } = await authenticated(''), runningId = jobs[0].id; leaseRelease(); leaseRelease = null; await lease;
    await panel.getByRole('button', { name: t('proxy.fixed.refresh_jobs'), exact: true }).click(); await region.getByRole('status').filter({ hasText: t('proxy.fixed.phase.running') }).waitFor(); await capture('running', region); const completed = await finish(runningId); assert.equal(completed.results.filter(row => row.status === 'passed').length, 4); assert.equal(completed.calls.length, 6); assert.ok(completed.calls.every(row => row.attribution === 'verified'));
    await panel.getByRole('button', { name: t('proxy.fixed.refresh_jobs'), exact: true }).click(); await region.getByRole('status').filter({ hasText: t('proxy.fixed.phase.completed') }).waitFor(); await capture('passed', region); await region.getByText('reported-fixture-model', { exact: true }).first().waitFor(); await capture('model-difference', region);
    await region.locator('ol').evaluate(node => { node.scrollTop = node.scrollHeight; }); await capture('call-details', region);
    await region.getByRole('button', { name: t('proxy.fixed.close_detail'), exact: true }).click();
    const management = require(path.join(root, 'src/lib/proxy/management'));
    const snapshot = await management.request('GET', '/v8/management/config.yaml'), changed = YAML.parse(snapshot.data);
    changed['api-keys']['openai-compatibility'][0].name = sourceLabel + ' changed';
    const changedResult = await management.request('PUT', '/v8/management/config.yaml', { body: YAML.stringify(changed), contentType: 'application/yaml', ifMatch: snapshot.etag }); assert.equal(changedResult.ok, true, JSON.stringify(changedResult));
    await panel.getByRole('button', { name: t('proxy.fixed.prepare'), exact: true }).click(); await panel.getByRole('alert').filter({ hasText: t('proxy.fixed.error_changed') }).waitFor(); await capture('conflict');
    const updated = await management.request('GET', '/v8/management/config.yaml'); assert.equal((await management.request('PUT', '/v8/management/config.yaml', { body: snapshot.data, contentType: 'application/yaml', ifMatch: updated.etag })).ok, true);
    Object.assign(catalog, await authenticated('/targets')); target.revision = catalog.revision;
    await panel.getByRole('button', { name: t('proxy.fixed.refresh_targets'), exact: true }).click(); await choose('proxy.fixed.group', sourceLabel); await choose('proxy.fixed.key', t('proxy.fixed.key_reference', { index: 2, reference: catalog.groups[0].keys[1].reference })); await choose('proxy.fixed.model', 'public-fixture-model');
    await panel.getByRole('button', { name: t('proxy.fixed.prepare'), exact: true }).click(); await panel.getByRole('alert').waitFor({ state: 'hidden' }); await capture('conflict-retry', panel.getByRole('region', { name: t('proxy.fixed.preview_details'), exact: true }));
    if (!seeded) { seeded = { mismatch: await seed('mismatch'), missing: await seed('missing'), error: await seed('error') }; mode = 'hang'; const { preview } = await authenticated('/prepare', 'POST', { target }), { job } = await authenticated('', 'POST', { previewId: preview.id, timeoutMs: 5000 });
      for (let i = 0; i < 100 && !(await authenticated('/' + job.id)).job.activeCall; i++) await delay(20); await authenticated('/' + job.id + '/cancel', 'POST'); seeded.canceled = await finish(job.id); }
    for (const state of ['mismatch', 'missing', 'error', 'canceled']) { const detail = await inspect(seeded[state].id); await detail.getByRole('status').waitFor(); if (state === 'missing') await detail.getByText(t('proxy.fixed.usage_unknown'), { exact: true }).first().waitFor(); await capture(state, detail); await detail.getByRole('button', { name: t('proxy.fixed.close_detail'), exact: true }).click(); }
    failNext = true; await panel.getByRole('button', { name: t('proxy.fixed.refresh_targets'), exact: true }).click(); await panel.getByRole('alert').waitFor(); await capture('read-error'); await panel.getByRole('button', { name: t('proxy.fixed.refresh_targets'), exact: true }).click(); await panel.getByRole('alert').waitFor({ state: 'hidden' }); await capture('retry');
    await page.getByRole('button', { name: t('proxy.privacy.off'), exact: true }).click(); await page.getByRole('button', { name: t('proxy.privacy.on'), exact: true }).waitFor(); assert.equal(await panel.getByText(sourceLabel, { exact: true }).count(), 0); await capture('privacy'); await page.getByRole('button', { name: t('proxy.privacy.on'), exact: true }).click(); await context.close();
    console.log(JSON.stringify({ locale, theme, width, captures: captures.length, upstreamCalls: upstreamCalls.length }));
  }
  assert.deepEqual(errors, []); await fs.writeFile(path.join(out, 'results.json'), JSON.stringify({ captures, apiReads, upstreamCalls, errors, coreVersion: '8.0.76', evidence: 'Built Dashboard + actual authenticated local management/fixed-task APIs and official external core; only isolated native config and loopback model/tool fixtures; no real accounts or inference.' }, null, 2)); console.log(JSON.stringify({ captures: captures.length, apiReads: apiReads.length, upstreamCalls: upstreamCalls.length, errors }));
} catch (error) { await page?.screenshot({ path: path.join(out, 'failed.png'), fullPage: true }).catch(() => {}); throw error; }
finally {
  release?.(); leaseRelease?.(); await require(path.join(root, 'src/lib/proxy/fixed-tasks')).currentService()?.close(); await browser?.close(); await close(server); await close(upstream);
  if (core?.exitCode === null) { const exited = new Promise(resolve => core.once('exit', resolve)); core.kill('SIGTERM'); await Promise.race([exited, delay(1500)]); if (core.exitCode === null) { core.kill('SIGKILL'); await exited; } }
  os.homedir = () => originalHome; await fs.rm(home, { recursive: true, force: true });
}
