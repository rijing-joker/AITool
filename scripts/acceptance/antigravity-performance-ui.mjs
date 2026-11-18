// Actual local analytics API and native SQLite/transcript fixtures. No native
// account, installed core, cloud service or user's history is accessed.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), require = createRequire(path.join(root, 'dashboard/package.json'));
const { chromium } = require('playwright'), originalHome = os.homedir(), home = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-agy-performance-ui-'));
os.homedir = () => home;
for (const [key, suffix] of Object.entries({ GEMINI_HOME: '.gemini', CLAUDE_CONFIG_DIR: '.claude', CODEX_HOME: '.codex', PI_CODING_AGENT_DIR: '.pi/agent', DSH_HOME: '.dsh', KIMI_CODE_HOME: '.kimi-code', TOKENTRACKER_GROK_HOME: '.grok', TOKENTRACKER_ANTIGRAVITY_HOME: '.missing-agy', TOKENTRACKER_T3_HOME: '.missing-t3', ZCODE_HOME: '.zcode' })) process.env[key] = path.join(home, suffix);
const out = path.join(root, '.impeccable/review/20261118/antigravity-performance'), baseline = process.argv.includes('--baseline'); await fs.mkdir(out, { recursive: true });
function varint(value) { let n = BigInt(value), bytes = []; do { let b = Number(n & 127n); n >>= 7n; if (n) b |= 128; bytes.push(b); } while (n); return Buffer.from(bytes); }
function proto(fields) { return Buffer.concat(fields.map(([tag, value]) => Buffer.isBuffer(value) ? Buffer.concat([varint(tag * 8 + 2), varint(value.length), value]) : Buffer.concat([varint(tag * 8), varint(value)]))); }
const time = ms => proto([[1, Math.floor(ms / 1000)], [2, (ms % 1000) * 1e6]]), t0 = Math.floor(Date.now() / 1000) * 1000 - 10000;
const nativeRoot = path.join(home, '.gemini/antigravity-cli'); await fs.mkdir(path.join(nativeRoot, 'conversations'), { recursive: true });
const summary = new DatabaseSync(path.join(nativeRoot, 'conversation_summaries.db'));
summary.exec('CREATE TABLE conversation_summaries(conversation_id TEXT,title TEXT,workspace_uris TEXT)');
const titles = ['AGY native timing fixture', 'AGY unknown timing fixture', 'AGY short output fixture'];
for (let i = 0; i < 3; i++) {
  const id = `${String(i + 1).repeat(8)}-1111-1111-1111-111111111111`, logs = path.join(nativeRoot, 'brain', id, '.system_generated/logs'); await fs.mkdir(logs, { recursive: true });
  const db = new DatabaseSync(path.join(nativeRoot, 'conversations', id + '.db')); db.exec('CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY,data BLOB); CREATE TABLE steps(idx INTEGER PRIMARY KEY,step_type INTEGER,metadata BLOB)');
  const output = i === 2 ? 150 : 500, model = i === 1 ? 'future-native-model-with-a-long-identity-that-wraps-on-a-phone' : 'gemini-4-carbon-high';
  db.prepare('INSERT INTO gen_metadata VALUES(0,?)').run(proto([[1, proto([[21, Buffer.from(model)], [4, proto([[2, 50], [5, 20], [3, output], [9, output - 100], [10, 100]])]])]]));
  db.prepare('INSERT INTO steps VALUES(1,15,?)').run(proto([[20, Buffer.alloc(0)], [1, time(t0)], [7, time(t0 + 2000)], [9, proto([[11, Buffer.from('fixture-native-response')]])], ...(i === 1 ? [] : [[6, time(t0 + (i === 2 ? 300 : 100))]])])); db.close();
  await fs.writeFile(path.join(logs, 'transcript_full.jsonl'), [{ type: 'USER_INPUT', step_index: 0, created_at: new Date(t0 - 1000).toISOString(), content: 'PRIVATE_FIXTURE_PROMPT' }, { type: 'PLANNER_RESPONSE', step_index: 1, status: 'DONE', created_at: new Date(t0 + 2000).toISOString(), content: 'PRIVATE_FIXTURE_REPLY' }].map(JSON.stringify).join('\n') + '\n');
  summary.prepare('INSERT INTO conversation_summaries VALUES(?,?,?)').run(id, titles[i], JSON.stringify(['file:///tmp/fixture-native-project']));
}
summary.close();
const claudeFile = path.join(home, '.claude/projects/fixture-native-project/legacy.jsonl'); await fs.mkdir(path.dirname(claudeFile), { recursive: true });
await fs.writeFile(claudeFile, [
  { type: 'ai-title', aiTitle: 'Legacy timing fixture' },
  { type: 'user', uuid: 'legacy-user', timestamp: new Date(t0 - 1000).toISOString(), sessionId: 'legacy-session', message: { content: 'PRIVATE_CLAUDE_PROMPT' } },
  { type: 'assistant', uuid: 'legacy-assistant', parentUuid: 'legacy-user', timestamp: new Date(t0 + 4000).toISOString(), sessionId: 'legacy-session', apiBlockIndex: 0,
    message: { id: 'legacy-message', model: 'claude-sonnet-4-5', usage: { input_tokens: 50, output_tokens: 500 }, stop_reason: 'end_turn', content: [] } },
].map(JSON.stringify).join('\n') + '\n');

const queuePath = path.join(home, '.tokentracker/tracker/queue.jsonl'); await fs.mkdir(path.dirname(queuePath), { recursive: true }); await fs.writeFile(queuePath, '');
const { createLocalApiHandler } = require(path.join(root, 'src/lib/local-api')); const handler = createLocalApiHandler({ queuePath, initialization: { phase: 'ready' } });
let gate = null, release = null, failNext = false, calls = 0; const captures = [], errors = [];
const json = (res, value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1'), p = url.pathname;
    if (p === '/functions/tokentracker-sessions') {
      calls++; if (gate) await gate;
      if (failNext && url.searchParams.get('refresh') === '1') { failNext = false; return json(res, { error: 'Fixture refresh unavailable' }, 503); }
      return handler(req, res, url);
    }
    if (p.startsWith('/_vercel/')) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(''); }
    if (p.startsWith('/api/')) return json(res, { ok: true, records: [], keys: [], tags: [], initialization: { phase: 'ready' } });
    if (p.startsWith('/functions/')) return json(res, { ok: true, rows: [], data: [] });
    const dist = path.join(root, 'dashboard/dist'), file = path.resolve(dist, '.' + p); if (!file.startsWith(dist + path.sep)) return json(res, { error: 'Forbidden' }, 403);
    const stat = await fs.stat(file).catch(() => null), target = stat?.isFile() ? file : path.join(dist, 'index.html'); if (!stat?.isFile() && /\.(js|json|css)$/.test(p)) { console.log('Missing static fixture route:', p); return json(res, {}, 404); }
    res.writeHead(200, { 'content-type': target.endsWith('.js') ? 'text/javascript' : target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : 'text/html' }); res.end(await fs.readFile(target));
  } catch (error) { if (!res.writableEnded) json(res, { error: error.message }, 500); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const origin = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.AITOOL_ACCEPTANCE_CHROME || path.join(originalHome, '.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell'); const browser = await chromium.launch({ headless: true, executablePath });
const dictionaries = Object.fromEntries(await Promise.all(['zh', 'zh-TW'].map(async locale => [locale, Object.assign({}, ...await Promise.all(['core', 'dashboard', 'marketing'].map(async namespace => JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/${namespace}.json`))))))])));
try {
  for (const locale of baseline ? ['zh'] : ['zh', 'zh-TW']) for (const theme of baseline ? ['dark'] : ['light', 'dark']) for (const width of baseline ? [1440, 390] : [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 1200 }, reducedMotion: 'reduce' });
    await context.addInitScript(({ locale, theme }) => { localStorage.setItem('tokentracker-locale', locale); localStorage.setItem('tokentracker-theme', theme); }, { locale, theme });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.stack || error.message));
    const t = key => { assert.ok(dictionaries[locale][key], key); return dictionaries[locale][key]; };
    const capture = async (name, focused) => {
      await page.evaluate(() => { document.scrollingElement.scrollTo(0, 0); document.getElementById('app-main-content')?.scrollTo(0, 0); }); if (focused) await focused.scrollIntoViewIfNeeded();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const file = path.join(out, `${baseline ? 'baseline-' : ''}${name}-${locale}-${theme}-${width}.png`); await page.screenshot({ path: file, fullPage: true, animations: 'disabled' }); captures.push({ name, locale, theme, width, file });
    };
    gate = new Promise(resolve => { release = resolve; }); await page.goto(origin + '/sessions?source=antigravity'); await page.getByText(t('sessions.loading'), { exact: true }).waitFor(); if (!baseline) await capture('loading'); release(); gate = null;
    const open = index => page.getByRole('button', { name: t('sessions.detail.open_aria').replace('{{title}}', titles[index]), exact: true }); await open(0).waitFor(); await capture('ready');
    if (!baseline) {
      const nativeSummary = page.locator('section').filter({ has: page.getByRole('button', { name: t('sessions.summary.scope_help'), exact: true }) });
      assert.ok(await nativeSummary.locator('[title]').filter({ hasText: 'tok/s' }).getAttribute('title').then(value => value.includes(t('sessions.performance.native_method'))));
      await page.getByRole('button', { name: t('sessions.summary.scope_help'), exact: true }).click(); await page.getByText(t('sessions.summary.native_scope'), { exact: true }).waitFor(); await capture('summary-help'); await page.keyboard.press('Escape');
    }
    await open(0).click(); const dialog = page.getByRole('dialog', { name: t('sessions.detail.title'), exact: true }); await dialog.waitFor();
    await dialog.getByText('gemini-4-carbon-high', { exact: true }).first().waitFor();
    if (!baseline) { await dialog.getByText(t('sessions.performance.native_method'), { exact: true }).waitFor(); await dialog.getByText(t('sessions.performance.native_first_response_method'), { exact: true }).waitFor(); }
    await capture('detail'); await dialog.getByRole('button', { name: t('sessions.detail.close'), exact: true }).click();
    if (baseline) { await context.close(); continue; }
    const source = page.getByRole('combobox', { name: t('sessions.filter.source_aria'), exact: true }); await source.focus(); await page.keyboard.press('Enter'); await page.getByRole('option', { name: t('limits.provider.antigravity'), exact: true }).click(); await source.focus(); await capture('keyboard');
    await source.click(); await page.getByRole('option', { name: t('usage.filter.source_all'), exact: true }).click(); await page.getByRole('button', { name: t('sessions.detail.open_aria').replace('{{title}}', 'Legacy timing fixture'), exact: true }).waitFor();
    const mixedSummary = page.locator('section').filter({ has: page.getByRole('button', { name: t('sessions.summary.scope_help'), exact: true }) });
    assert.ok(await mixedSummary.locator('[title]').filter({ hasText: 'tok/s' }).getAttribute('title').then(value => value.includes(t('sessions.performance.mixed_method'))));
    await page.getByRole('button', { name: t('sessions.summary.scope_help'), exact: true }).click(); await page.getByText(t('sessions.performance.mixed_method'), { exact: true }).waitFor(); await capture('mixed-summary'); await page.keyboard.press('Escape');
    await source.click(); await page.getByRole('option', { name: t('limits.provider.antigravity'), exact: true }).click();
    await open(1).click(); await dialog.waitFor(); await dialog.getByText(t('sessions.performance.native_method'), { exact: true }).waitFor(); await capture('unknown-timing'); await dialog.getByRole('button', { name: t('sessions.detail.close'), exact: true }).click();
    await open(2).click(); await dialog.waitFor(); await dialog.getByText(t('sessions.performance.native_first_response_method'), { exact: true }).waitFor(); await capture('first-only'); await dialog.getByRole('button', { name: t('sessions.detail.close'), exact: true }).click();
    failNext = true; await page.getByRole('button', { name: t('sessions.page.refresh'), exact: true }).click(); await page.getByText('Fixture refresh unavailable', { exact: false }).waitFor(); await open(0).waitFor(); await capture('refresh-error');
    await page.getByRole('button', { name: t('sessions.page.refresh'), exact: true }).click(); await page.getByText('Fixture refresh unavailable', { exact: false }).waitFor({ state: 'hidden' }); await open(0).waitFor(); await capture('retry-success');
    const search = page.getByRole('searchbox', { name: t('sessions.action.search_aria'), exact: true }); await search.fill('no fixture matches'); await page.getByText(t('sessions.empty.filtered_title'), { exact: true }).waitFor(); await capture('filtered-empty'); await search.fill(''); await open(0).waitFor();
    await context.close();
  }
  assert.deepEqual(errors, []);
  const sidecar = await fs.readFile(path.join(home, '.tokentracker/tracker/session.queue.jsonl'), 'utf8'); assert.doesNotMatch(sidecar, /PRIVATE_FIXTURE_PROMPT|PRIVATE_FIXTURE_REPLY|fixture-native-response|PRIVATE_CLAUDE_PROMPT/);
  const result = { baseline, captures, calls, errors, evidence: 'Production Dashboard and actual local analytics API, native metadata fixtures only; no cloud/native account requests.' };
  await fs.writeFile(path.join(out, baseline ? 'baseline-results.json' : 'results.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify({ captures: captures.length, calls, errors }));
} finally { if (release) release(); await browser.close(); await new Promise(resolve => server.close(resolve)); await fs.rm(home, { recursive: true, force: true }); }
