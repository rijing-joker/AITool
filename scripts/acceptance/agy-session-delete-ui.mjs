// Built Dashboard, real authenticated CLI Sessions APIs and isolated native data.
// The interrupted transaction is injected into the real backend, never a UI stub.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), require = createRequire(path.join(root, 'dashboard/package.json'));
const { chromium } = require('playwright'), { DatabaseSync } = require('node:sqlite');
const sessions = require(path.join(root, 'src/lib/sessions')), operations = require(path.join(root, 'src/lib/session-operations')), native = require(path.join(root, 'src/lib/agy-session-delete')), locks = require(path.join(root, 'src/lib/native-advisory-lock')), api = require(path.join(root, 'src/lib/cli-sessions-api'));
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-agy-delete-ui-')), out = path.resolve(process.argv[2] || path.join(root, '.impeccable/review/20261118/agy-delete'));
await fs.mkdir(out, { recursive: true });
const id = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222';
let fixture, browser, page, origin, readDelay = false;
const captures = [], requests = [], errors = [], assertions = [], originals = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const json = (res, body, status = 200) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const isAuthorizedLocalMutation = req => req.headers['x-tokentracker-local-auth'] === 'fixture-private-local-auth';
const field = (n, text) => { const bytes = Buffer.from(text); assert.ok(bytes.length < 128); return Buffer.concat([Buffer.from([n * 8 + 2, bytes.length]), bytes]); };
async function fresh() {
  const home = await fs.mkdtemp(path.join(temporary, 'native-')), nativeRoot = path.join(home, '.gemini', 'antigravity-cli');
  for (const name of ['brain', 'conversations', 'presence', 'annotations']) await fs.mkdir(path.join(nativeRoot, name), { recursive: true });
  const db = new DatabaseSync(path.join(nativeRoot, 'conversation_summaries.db'));
  db.exec('CREATE TABLE conversation_summaries(conversation_id TEXT PRIMARY KEY,title TEXT,preview TEXT,workspace_uris TEXT,last_modified_time TEXT,raw_summary BLOB)');
  for (const [key, title] of [[id, 'AGY native session fixture · selected'], [other, 'AGY native session fixture · retained']]) {
    const logs = path.join(nativeRoot, 'brain', key, '.system_generated', 'logs'); await fs.mkdir(logs, { recursive: true });
    await fs.writeFile(path.join(logs, 'transcript_full.jsonl'), JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', step_index: 0, created_at: '2026-11-18T10:00:00Z', content: '<USER_REQUEST>' + title + '</USER_REQUEST>' }) + '\n' + JSON.stringify({ type: 'PLANNER_RESPONSE', source: 'MODEL', step_index: 1, created_at: '2026-11-18T10:01:00Z', content: 'Synthetic native response fixture.' }) + '\n');
    const conversation = new DatabaseSync(path.join(nativeRoot, 'conversations', key + '.db')); conversation.exec('CREATE TABLE steps(idx INTEGER PRIMARY KEY, data BLOB)'); conversation.close();
    await fs.writeFile(path.join(nativeRoot, 'presence', key + '.lock'), '');
    await fs.writeFile(path.join(nativeRoot, 'annotations', key + '.pbtxt'), 'Synthetic annotation');
    db.prepare('INSERT INTO conversation_summaries VALUES(?,?,?,?,?,?)').run(key, title, title, '[]', '2026-11-18T10:01:00Z', field(4, key));
  }
  db.close();
  return { home, root: nativeRoot, options: { app: 'agy', home, env: {}, sessionId: id, sourcePath: path.join(nativeRoot, 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl') } };
}
async function interrupted() {
  const ctx = await native.context(fixture.options); let failure;
  await locks.withLock(ctx.presence, async () => {
    const preview = await native.inspect(ctx);
    try { await native.execute(ctx, preview.revision, { fault: async phase => {
      if (phase === 'committed') { await fs.mkdir(path.dirname(ctx.source), { recursive: true }); await fs.writeFile(ctx.source, 'outside replacement fixture\n'); throw new Error('isolated transaction interruption'); }
    } }); } catch (error) { failure = error; }
  });
  assert.ok(failure.recovery); return { ctx, failure };
}
// Carry explicit isolated options through the public API's original handlers.
for (const key of ['listSessions', 'readSession', 'readSessionContent']) {
  const original = sessions[key]; originals.push(() => { sessions[key] = original; });
  sessions[key] = options => original({ ...options, home: fixture.home, env: {} });
}
const originalPreview = operations.previewDelete, originalDelete = operations.deleteSessions, originalRestore = operations.restoreAgySession, originalRecovery = native.recoveryList;
operations.previewDelete = options => originalPreview({ ...options, home: fixture.home, env: {} });
operations.deleteSessions = items => originalDelete(items.map(item => ({ ...item, home: fixture.home, env: {} })));
operations.restoreAgySession = options => originalRestore({ ...options, home: fixture.home, env: {} });
native.recoveryList = options => originalRecovery({ ...options, home: fixture.home, env: {} });
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, origin || 'http://127.0.0.1'), p = url.pathname;
  try {
    if (p.startsWith('/_vercel/')) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(''); }
    if (p === '/api/local-auth') return json(res, { token: 'fixture-private-local-auth' });
    if (p === '/api/cli-sessions') return json(res, { ok: true, schemaVersion: 2, apps: [{ id: 'agy', available: true }] });
    if (p === '/api/cli-sessions/settings') return json(res, { ok: true, preferredTerminal: 'auto', terminals: [] });
    if (p.startsWith('/api/cli-sessions/search')) return json(res, { ok: true, enabled: false, hits: [] });
    if (p === '/api/cli-sessions/read') return json(res, { ok: true, ...await sessions.readSession({ app: 'agy', sourcePath: url.searchParams.get('path'), format: 'blocks', preview: true }) });
    if (p.startsWith('/api/cli-sessions')) {
      requests.push({ method: req.method, path: p, authenticated: isAuthorizedLocalMutation(req) });
      if (readDelay && p === '/api/cli-sessions/recovery') await pause(1000);
      await api.handle(req, res, url, { json, isAuthorizedLocalMutation, sessionSearch: { forget: async () => {} }, readJsonBody: async request => {
        let text = ''; for await (const chunk of request) { text += chunk; assert.ok(Buffer.byteLength(text) <= 1024 * 1024); } return JSON.parse(text);
      } }); return;
    }
    if (p.startsWith('/api/') || p.startsWith('/functions/')) return json(res, {});
    const dist = path.join(root, 'dashboard/dist'), file = path.resolve(dist, '.' + decodeURIComponent(p));
    assert.ok(file.startsWith(dist + path.sep)); const stat = await fs.stat(file).catch(() => null), target = stat?.isFile() ? file : path.join(dist, 'index.html');
    res.writeHead(200, { 'content-type': target.endsWith('.js') ? 'text/javascript' : target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : 'text/html' }); res.end(await fs.readFile(target));
  } catch (error) { if (!res.headersSent) json(res, { ok: false, error: error.message }, error.status || 500); else res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); origin = 'http://127.0.0.1:' + server.address().port;
const dictionaries = Object.fromEntries(await Promise.all(['zh', 'zh-TW'].map(async locale => [locale, Object.assign({}, ...await Promise.all(['core', 'dashboard'].map(async name => JSON.parse(await fs.readFile(path.join(root, 'dashboard/src/content/i18n', locale, name + '.json'))))))])));
try {
  const cache = path.join(os.homedir(), '.cache/ms-playwright'), executablePath = process.env.AITOOL_ACCEPTANCE_CHROME || (await fs.readdir(cache)).filter(name => /^chromium_headless_shell-/.test(name)).sort().reverse().map(name => path.join(cache, name, 'chrome-headless-shell-linux64/chrome-headless-shell'))[0];
  browser = await chromium.launch({ executablePath });
  for (const locale of ['zh', 'zh-TW']) for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
    fixture = await fresh();
    const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce', isMobile: width === 390, hasTouch: width === 390 });
    await context.addInitScript(({ locale, theme }) => { localStorage.setItem('tokentracker-locale', locale); localStorage.setItem('tokentracker-theme', theme); localStorage.setItem('aitool.cli-sessions.collapsed', '[]'); }, { locale, theme });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.stack || error.message));
    const t = key => { assert.ok(dictionaries[locale][key], key); return dictionaries[locale][key]; };
    const capture = async name => {
      await pause(180); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal page overflow');
      const file = path.join(out, `${name}-${locale}-${theme}-${width}.png`); await page.screenshot({ path: file, fullPage: true, animations: 'disabled' }); captures.push({ name, locale, theme, width, file });
    };
    const open = async () => { await page.goto(origin + '/cli-sessions?app=agy'); await page.locator('.cli-sessions').first().waitFor(); await page.getByText('AGY native session fixture · selected', { exact: true }).first().waitFor(); };
    const deletion = async () => { const row = page.locator('.cs-session-row').filter({ hasText: 'AGY native session fixture · selected' }); await row.hover(); await row.getByLabel(t('clisessions.details'), { exact: true }).click(); await page.getByRole('menuitem', { name: t('clisessions.delete'), exact: true }).click(); await page.getByRole('dialog', { name: t('clisessions.delete_title'), exact: true }).waitFor(); };
    const close = async () => { await page.getByRole('dialog').getByLabel(t('clisessions.close'), { exact: true }).click(); await page.getByRole('dialog').waitFor({ state: 'hidden' }); };
    await open(); await capture('list'); await deletion(); await page.getByRole('button', { name: t('clisessions.delete_confirm'), exact: true }).waitFor(); await capture('preview');
    await fs.writeFile(path.join(fixture.root, 'annotations', id + '.pbtxt'), 'outside changed annotation'); await page.getByRole('button', { name: t('clisessions.delete_confirm'), exact: true }).click(); await page.getByText(t('clisessions.agy_error.changed'), { exact: false }).waitFor(); await capture('changed'); await close();
    const lease = await locks.acquire(path.join(fixture.root, 'presence', id + '.lock')); await deletion(); await page.getByText(t('clisessions.agy_error.busy'), { exact: false }).waitFor(); await capture('busy'); await close(); await lease.release();
    await fs.writeFile(path.join(fixture.root, 'jetbox_summaries_proto.pb'), Buffer.from([10, 255])); await deletion(); await page.getByText(t('clisessions.agy_error.schema'), { exact: false }).waitFor(); await capture('schema'); await close(); await fs.unlink(path.join(fixture.root, 'jetbox_summaries_proto.pb'));
    await deletion(); await page.getByRole('button', { name: t('clisessions.delete_confirm'), exact: true }).click(); await page.getByText(t('clisessions.deleted').replace('{{count}}', '1'), { exact: true }).waitFor(); await capture('deleted'); assert.equal((await sessions.listSessions({ app: 'agy' })).length, 1);
    fixture = await fresh(); const pending = await interrupted(); await fs.rm(pending.ctx.brain, { recursive: true }); await fs.rm(path.join(fixture.root, 'brain', other), { recursive: true });
    // Remove the separate fixture sibling so the committed interruption is
    // visible in a genuinely empty native history inventory.
    const emptyDb = new DatabaseSync(path.join(fixture.root, 'conversation_summaries.db')); emptyDb.prepare('DELETE FROM conversation_summaries WHERE conversation_id=?').run(other); emptyDb.close();
    await page.reload(); await page.getByText(t('clisessions.empty'), { exact: true }).waitFor(); await page.getByRole('button', { name: t('clisessions.agy_restore'), exact: true }).waitFor(); await capture('pending-empty');
    const recoveryButton = page.getByRole('button', { name: t('clisessions.agy_restore'), exact: true }); await recoveryButton.focus(); await capture('pending-focus');
    // Simulate an outside replacement after restart. The actual restore must refuse.
    await fs.mkdir(path.dirname(pending.ctx.source), { recursive: true }); await fs.writeFile(pending.ctx.source, 'outside replacement fixture\n'); await recoveryButton.click(); await page.getByRole('alert').filter({ hasText: t('clisessions.agy_error.conflict') }).waitFor(); await capture('recovery-conflict'); assert.equal(await fs.readFile(pending.ctx.source, 'utf8'), 'outside replacement fixture\n');
    await fs.rm(pending.ctx.brain, { recursive: true }); const manifest = path.join(pending.ctx.journalRoot, pending.failure.recovery.id, 'manifest.json'); await fs.appendFile(manifest, ' ');
    await recoveryButton.click(); await page.getByRole('alert').filter({ hasText: t('clisessions.agy_error.changed') }).waitFor(); await capture('recovery-changed');
    readDelay = true; await page.getByRole('button', { name: t('clisessions.agy_recovery_reload'), exact: true }).click(); await capture('recovery-reloading'); readDelay = false;
    await page.getByRole('alert').waitFor({ state: 'hidden' }); await capture('retry-ready');
    const calls = requests.filter(row => row.path.endsWith('/recover')).length; await recoveryButton.dblclick(); await page.getByText(t('clisessions.agy_restored'), { exact: true }).waitFor();
    assert.equal(requests.filter(row => row.path.endsWith('/recover')).length, calls + 1); await page.getByText('AGY native session fixture · selected', { exact: true }).first().waitFor(); await capture('restored');
    assert.equal((await native.recoveryList()).records.length, 0); assertions.push({ locale, theme, width, realHandlers: true, noPageOverflow: true, duplicateRestorePrevented: true, conflictBytesPreserved: true });
    await context.close();
  }
  assert.deepEqual(errors, []); assert.ok(requests.filter(row => ['/api/cli-sessions/recovery', '/api/cli-sessions/recover', '/api/cli-sessions/delete', '/api/cli-sessions/delete-preview'].includes(row.path)).every(row => row.authenticated));
} catch (error) { console.error(error); if (page) await page.screenshot({ path: path.join(out, 'failure.png'), fullPage: true }); process.exitCode = 1; }
finally {
  await fs.writeFile(path.join(out, 'results.json'), JSON.stringify({ captures, requests, errors, assertions, syntheticData: true, realNativeHandlers: true }, null, 2));
  await browser?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  for (const restore of originals) restore(); operations.previewDelete = originalPreview; operations.deleteSessions = originalDelete; operations.restoreAgySession = originalRestore; native.recoveryList = originalRecovery;
  await fs.rm(temporary, { recursive: true, force: true });
}
