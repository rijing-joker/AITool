"use strict";
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const paths = require('../src/lib/proxy/paths'), config = require('../src/lib/proxy/config'), management = require('../src/lib/proxy/management'), pricing = require('../src/lib/proxy/pricing');
const { handleProxyApiRequest } = require('../src/lib/proxy/api'), { sha256Hex } = require('../src/lib/proxy/usage-record');
async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-provider-performance-api-'));
  const previous = { usageDir: paths.usageDir, apiKeyRemarksPath: paths.apiKeyRemarksPath, remarksPath: paths.remarksPath };
  Object.assign(paths, { usageDir: directory, apiKeyRemarksPath: path.join(directory, 'key-remarks.json'), remarksPath: path.join(directory, 'native-remarks.json') });
  t.after(async () => { Object.assign(paths, previous); await fs.rm(directory, { recursive: true, force: true }); });
  t.mock.method(config, 'readConfig', () => ({ 'api-keys': ['PRIVATE_CLIENT'] }));
  t.mock.method(pricing, 'getPricingSnapshot', async () => ({ models: null }));
  let note = 'Reviewed native source';
  t.mock.method(management, 'request', async (method, route, options) => {
    assert.equal(method, 'GET'); assert.equal(route, '/v8/management/credentials'); assert.equal(options.timeoutMs, 3000);
    return { ok: true, data: { files: [{ auth_index: 'NativeA', note }] } };
  });
  const row = (id, values = {}) => ({ id, request_id: id, execution_id: 'exec-'+id, timestamp: '2026-11-18T10:00:00Z', model: 'requested-alias', response_model: 'observed-model', provider: 'codex', source: 'PRIVATE_NATIVE_A', api_key: 'PRIVATE_CLIENT', auth_index: 'NativeA', latencyMs: 2100, ttftMs: 100, tokens: { outputTokens: 200, totalTokens: 200 }, request_body: 'PRIVATE_PROMPT', response_body: 'PRIVATE_RESPONSE', ...values });
  const rows = [row('success'), row('failure', { failed: true, fail: { status_code: 500, body: 'PRIVATE_FAILURE_BODY' } }), row('canceled', { failed: true, canceled: true, failure_status: 499 }),
    row('other', { source: 'PRIVATE_NATIVE_A', auth_index: 'NativeB', tokens: { outputTokens: 400 } }),
    row('legacy', { source: 'PRIVATE_NATIVE_A', auth_index: '' }),
    row('unknown', { source: undefined, source_hash: undefined, auth_index: '', provider: 'future-provider' })];
  await fs.writeFile(path.join(directory, 'records-2026-11-18.jsonl'), rows.map(JSON.stringify).join('\n')+'\n');
  async function request(route = 'provider-performance', query = '', method = 'GET') {
    let status, body;
    const handled = await handleProxyApiRequest({ method }, { setHeader() {}, writeHead: code => { status = code; }, end: text => { body = JSON.parse(text); } }, new URL(`http://localhost/api/proxy/usage/${route}?${query}`), {});
    assert.equal(handled, true); return { status, body };
  }
  return { directory, rows, request, rename: value => { note = value; } };
}
test('performance API shares exact request filters, disjoint result counts, native labels and bounded supplier details', async t => {
  const f = await fixture(t), all = await f.request(); assert.equal(all.status, 200); assert.equal(all.body.attempts, 6); assert.equal(all.body.total_groups, 4);
  assert.equal(all.body.scope.retained_only, true); assert.doesNotMatch(JSON.stringify(all.body), /PRIVATE_/);
  const native = all.body.groups.find(group => group.attempts === 3); assert.match(native.source_label, /Reviewed native source/); assert.equal(native.successes, 1); assert.equal(native.failures, 1); assert.equal(native.canceled, 1); assert.equal(native.speed_samples, 1);
  const detail = await f.request('provider-performance', `group_id=${native.id}`); assert.equal(detail.status, 200); assert.equal(detail.body.samples.length, 3);
  assert.equal(detail.body.samples.filter(row => row.result === 'failed').length, native.failures); assert.equal(detail.body.samples.filter(row => row.result === 'canceled').length, native.canceled);
  assert.doesNotMatch(JSON.stringify(detail.body), /PRIVATE_/); assert.equal(detail.body.samples.find(row => row.result === 'failed').decode_tps, null);
  const combined = await f.request('provider-performance', `selected_group=${native.id}`);
  assert.deepEqual(combined.body.groups.find(group => group.id === native.id), combined.body.detail.group);
  assert.equal(combined.body.detail.total, combined.body.detail.group.attempts);
  for (const query of ['result=success', 'result=failed', 'result=canceled', 'upstream=auth%3ANativeA', `api_key_hash=${sha256Hex('PRIVATE_CLIENT')}`, 'provider=future', 'model=OBSERVED', 'since=2026-11-18T11:00:00Z']) {
    const performance = await f.request('provider-performance', query), records = await f.request('records', 'includeStats=1&'+query);
    assert.equal(performance.status, 200); assert.equal(performance.body.attempts, records.body.stats.total_requests, query);
  }
  const unknown = all.body.groups.find(group => group.attribution === 'unknown'); assert.equal(unknown.rank, null);
  const legacy = all.body.groups.find(group => group.attribution === 'hash-only'); assert.equal(legacy.rank, null); assert.equal(legacy.attempts, 1);
  const legacyDetail = await f.request('provider-performance', `selected_group=${legacy.id}`); assert.deepEqual(legacyDetail.body.detail.group, legacy); assert.equal(legacyDetail.body.detail.samples[0].id, 'legacy');
  f.rename('Renamed native source'); const renamed = await f.request(); assert.equal(renamed.body.groups.find(group => group.id === native.id).source_label.includes('Renamed native source'), true);
});
test('performance API pages observations, discloses unavailable history and refuses invalid ranges/group identities/mutations', async t => {
  const f = await fixture(t);
  const page = await f.request('provider-performance', 'page_size=1&page=1'); assert.equal(page.status, 200); assert.equal(page.body.groups.length, 1); assert.equal(page.body.page, 1); assert.equal(page.body.total_groups, 4);
  const range = await f.request('provider-performance', 'since=2026-11-17T00:00:00Z'); assert.equal(range.body.scope.limited, true); assert.ok(range.body.scope.reasons.includes('range-outside-retention'));
  for (const query of ['since=invalid', 'since=2026-11-19T00:00:00Z&until=2026-11-18T00:00:00Z', 'group_id=secret', 'result=garbage']) assert.equal((await f.request('provider-performance', query)).status, 400);
  assert.equal((await f.request('provider-performance', 'group_id='+'a'.repeat(64))).status, 404);
  assert.equal((await f.request('provider-performance', '', 'PUT')).status, 405);
});
