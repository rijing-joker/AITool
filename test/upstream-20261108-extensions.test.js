"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const { createHub } = require("../src/lib/provider-switch/mcp-hub");
const keys = require("../src/lib/provider-switch/mcp-hub-keys");
const manual = require("../src/lib/proxy/manual-balances");

test("caller scopes filter discovery, calls and app-specific tool rules without starting denied servers", async t => {
  let starts = 0;
  const hub = createHub({ enabled: async () => true, listServers: async () => [
    { id: "echo", apps: { claude: true }, server: { command: "fixture" }, disabledTools: { claude: ["hidden"] } },
    { id: "private", apps: { claude: true }, server: { command: "fixture-private" } },
  ], connect: async () => { starts++; return { send: async message => message.id == null ? undefined : { jsonrpc: "2.0", id: message.id, result: message.method === "initialize" ? { protocolVersion: "2025-03-26", capabilities: { tools: {} } } : message.method === "tools/list" ? { tools: [{ name: "echo", inputSchema: {} }, { name: "hidden", inputSchema: {} }] } : { content: [{ type: "text", text: "fixture" }] } }, close: async () => {} }; } });
  t.after(() => hub.close());
  const scope = { apps: ["claude"], servers: ["echo"], tools: { echo: ["echo"] } };
  assert.deepEqual((await hub.request("all", { method: "tools/list" }, null, scope)).tools.map(tool => tool.name), ["echo__echo"]);
  assert.equal(starts, 1);
  await assert.rejects(hub.request("all", { method: "tools/call", params: { name: "echo__hidden" } }, null, scope));
  await assert.rejects(hub.request("claude", { method: "tools/call", params: { name: "private__echo" } }, null, scope));
  assert.deepEqual((await hub.request("codex", { method: "tools/list" }, null, scope)).tools, []);
  assert.equal(starts, 1);
});

test("MCP keys are shown once, stored as hashes and release queued capacity on cancellation", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-1108-keys-")), paths = require("../src/lib/provider-switch/paths"), previous = paths.providerSwitchRoot;
  paths.providerSwitchRoot = () => path.join(dir, "switch");
  t.after(async () => { paths.providerSwitchRoot = previous; await fs.rm(dir, { recursive: true, force: true }); });
  const initial = await keys.list(), created = await keys.mutate({ action: "create", revision: initial.revision, name: "Fixture caller", apps: ["claude"], servers: ["echo"], tools: {}, maxConcurrent: 1 });
  const caller = await keys.authenticate(created.token); assert.ok(caller);
  assert.equal(JSON.stringify(await keys.list()).includes(created.token), false);
  assert.equal((await fs.readFile(path.join(dir, "switch/mcp-hub-keys.json"), "utf8")).includes(created.token), false);
  let finish, started = 0;
  const first = keys.using(caller, null, () => { started++; return new Promise(resolve => { finish = resolve; }); });
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  const controller = new AbortController();
  const second = keys.using(caller, controller.signal, async () => { started++; });
  controller.abort(); await assert.rejects(second);
  const third = keys.using(caller, null, async () => { started++; return "third"; });
  finish("first"); assert.equal(await first, "first"); assert.equal(await third, "third"); assert.equal(started, 2);
  await keys.mutate({ action: "delete", id: created.id, revision: (await keys.list()).revision });
  assert.equal(await keys.authenticate(created.token), null);
});

test("MCP tool restrictions survive persistence for special object-property server IDs", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-mcp-special-scope-"));
  const paths = require("../src/lib/provider-switch/paths"), previous = paths.providerSwitchRoot;
  paths.providerSwitchRoot = () => path.join(dir, "switch");
  t.after(async () => { paths.providerSwitchRoot = previous; await fs.rm(dir, { recursive: true, force: true }); });
  let calls = 0;
  const hub = createHub({ enabled: async () => true,
    listServers: async () => ["__proto__", "constructor", "prototype"].map(id => ({ id, apps: { claude: true }, server: { command: "fixture" } })),
    connect: async () => ({ send: async message => {
      if (message.id == null) return;
      let result;
      if (message.method === "initialize") result = { protocolVersion: "2025-03-26", capabilities: { tools: {} } };
      else if (message.method === "tools/list") result = { tools: [{ name: "echo", inputSchema: {} }] };
      else { calls++; result = { content: [{ type: "text", text: "fixture" }] }; }
      return { jsonrpc: "2.0", id: message.id, result };
    }, close: async () => {} }),
  });
  t.after(() => hub.close());
  const tools = JSON.parse('{"__proto__":[],"constructor":[],"prototype":[]}');
  const input = { name: "Fixture caller", apps: ["claude"], servers: Object.keys(tools), tools, maxConcurrent: 1 };
  const created = await keys.mutate({ ...input, action: "create", revision: (await keys.list()).revision });
  let caller = await keys.authenticate(created.token);
  assert.deepEqual(caller.tools, tools);
  assert.deepEqual((await hub.request("claude", { method: "tools/list" }, null, caller)).tools, []);
  await assert.rejects(hub.request("claude", { method: "tools/call", params: { name: "__proto____echo" } }, null, caller));
  assert.equal(calls, 0);
  await keys.mutate({ ...input, action: "update", id: created.id, revision: (await keys.list()).revision,
    tools: JSON.parse('{"__proto__":["echo"],"constructor":[],"prototype":[]}') });
  caller = await keys.authenticate(created.token);
  assert.deepEqual((await hub.request("claude", { method: "tools/list" }, null, caller)).tools.map(tool => tool.name), ["__proto____echo"]);
  await hub.request("claude", { method: "tools/call", params: { name: "__proto____echo" } }, null, caller);
  assert.equal(calls, 1);
});

test("manual balance allocates early-expiring credits, deduplicates and reports unpriced requests", () => {
  const sourceHash = "a".repeat(64), capturedAt = Date.parse("2026-11-01T00:00:00Z");
  const entry = { provider: "fixture", sourceHash, currency: "USD", usdPerUnit: 1, capturedAt, credits: [{ amount: 5, expiresAt: Date.parse("2026-11-02T00:00:00Z") }, { amount: 10, expiresAt: null }] };
  const rows = [
    { provider: "fixture", source_hash: sourceHash, request_id: "one", timestamp: "2026-11-01T01:00:00Z", cost: 3 },
    { provider: "fixture", source_hash: sourceHash, request_id: "one", timestamp: "2026-11-01T01:00:00Z", cost: 3 },
    { provider: "fixture", source_hash: sourceHash, request_id: "two", timestamp: "2026-11-03T01:00:00Z", cost: 2 },
    { provider: "fixture", source_hash: sourceHash, request_id: "unpriced", timestamp: "2026-11-03T02:00:00Z", cost: null },
    { provider: "other", source_hash: sourceHash, request_id: "foreign", timestamp: "2026-11-03T02:00:00Z", cost: 100 },
  ];
  const result = manual.summarize([entry], rows, row => row.cost, Date.parse("2026-11-04T00:00:00Z"), { coveredSince: capturedAt })[0];
  assert.equal(result.remaining, null); assert.equal(result.spent, null); assert.equal(result.unpriced, 1); assert.equal(result.source, "local-estimate");
  assert.equal(result.incomplete, true, "unknown prices invalidate the full balance even with complete history");
  const priced = manual.summarize([entry], rows.filter(row => row.cost !== null), row => row.cost, Date.parse("2026-11-04T00:00:00Z"), { coveredSince: capturedAt })[0];
  assert.equal(priced.remaining, 8); assert.equal(priced.spent, 5);
});

test("manual balance updates keep one snapshot per observed key and reject stale revisions", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-1108-balance-")), paths = require("../src/lib/proxy/paths"), previous = paths.proxyRoot;
  paths.proxyRoot = path.join(dir, "proxy"); t.after(async () => { paths.proxyRoot = previous; await fs.rm(dir, { recursive: true, force: true }); });
  const sourceHash = "b".repeat(64), rows = [{ provider: "fixture", source_hash: sourceHash }], initial = await manual.read();
  const input = { action: "save", provider: "fixture", sourceHash, name: "Fixture balance", currency: "USD", usdPerUnit: 1, credits: [{ amount: 10 }], revision: initial.revision };
  const first = await manual.save(input, rows);
  await assert.rejects(manual.save(input, rows), { statusCode: 409 });
  const next = await manual.save({ ...input, revision: first.revision, credits: [{ amount: 20 }] }, rows);
  assert.equal(next.entries.length, 1); assert.equal(next.entries[0].id, first.entries[0].id);
  const otherHash = "d".repeat(64);
  const both = await manual.save({ ...input, sourceHash: otherHash, revision: next.revision }, [...rows, { provider: "fixture", source_hash: otherHash }]);
  await assert.rejects(manual.save({ ...input, id: both.entries[1].id, revision: both.revision }, rows), /already has/);
  assert.equal((await manual.read()).revision, both.revision, "a conflicting scope must not corrupt the store");
});

test("rolling request history hides the estimate instead of restoring spent credit", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-1108-coverage-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = require("../src/lib/proxy/usage-records").createUsageRecordStore({ maxFiles: 2 });
  const sourceHash = "c".repeat(64), capturedAt = Date.parse("2026-11-01T00:00:00Z");
  const entry = { provider: "fixture", sourceHash, currency: "CNY", usdPerUnit: 0.14, capturedAt, credits: [{ amount: 100, expiresAt: null }] };
  const row = day => ({ id: day, provider: "fixture", source_hash: sourceHash, timestamp: `${day}T01:00:00Z`, model: "fixture", tokens: { totalTokens: 1 } });
  for (const day of ["2026-11-01", "2026-11-02"]) await fs.writeFile(path.join(dir, `records-${day}.jsonl`), JSON.stringify(row(day)) + "\n");
  let history = await store.readSnapshot(dir);
  let result = manual.summarize([entry], history.rows, () => 1.4, Date.parse("2026-11-05T00:00:00Z"), history)[0];
  assert.equal(result.incomplete, false); assert.equal(result.remaining, 80);
  await fs.writeFile(path.join(dir, "records-2026-11-03.jsonl"), JSON.stringify({ ...row("2026-11-03"), timestamp: "2026-10-31T23:00:00Z" }) + "\n");
  history = await store.readSnapshot(dir);
  result = manual.summarize([entry], history.rows, () => 1.4, Date.parse("2026-11-05T00:00:00Z"), history)[0];
  assert.equal(result.incomplete, true); assert.equal(result.remaining, null); assert.equal(result.spent, null);
  assert.ok(result.credits.every(credit => credit.remaining === null));
  const expired = { ...entry, credits: [{ amount: 100, expiresAt: Date.parse("2026-11-04T00:00:00Z") }] };
  result = manual.summarize([expired], [], () => null, Date.parse("2026-11-05T00:00:00Z"))[0];
  assert.equal(result.remaining, 0); assert.equal(result.incomplete, false);
});
