"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), net = require("node:net"), usage = require("../src/lib/proxy/fixed-task-usage");
test("bounded RESP parsing handles fragmented bulk frames and rejects declared resource explosions", () => {
  assert.equal(usage.frame(Buffer.from("*2\r\n$3\r\none\r\n$3\r\n")), null);
  assert.deepEqual(usage.frame(Buffer.from("*2\r\n$3\r\none\r\n$3\r\ntwo\r\n")).value, ["one", "two"]);
  assert.throws(() => usage.frame(Buffer.from("$999999999\r\n")), /LIMIT/); assert.throws(() => usage.frame(Buffer.from("*999\r\n")), /LIMIT/);
});
test("usage subscription counts native execution IDs once and strips every raw body/credential before handoff", async t => {
  const row = { execution_id: "one-attempt", request_id: "shared-connection", timestamp: "2026-11-18T00:00:00Z", source: "PRIVATE_UPSTREAM", api_key: "PRIVATE_CLIENT", request_body: "PRIVATE_PROMPT", fail: { status_code: 500, body: "PRIVATE_REPLY" }, tokens: { output_tokens: 100, total_tokens: 100 }, failed: true };
  const json = JSON.stringify(row), push = `*3\r\n$7\r\nmessage\r\n$5\r\nusage\r\n$${Buffer.byteLength(json)}\r\n${json}\r\n`, records = [];
  const server = net.createServer(socket => {
    let authenticated = false;
    socket.on("data", () => { if (!authenticated) { authenticated = true; socket.write("+OK\r\n"); } else { socket.write("*3\r\n$9\r\nsubscribe\r\n$5\r\nusage\r\n:1\r\n"); socket.write(push.slice(0, 18)); socket.end(push.slice(18) + push); } });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const subscribed = await usage.subscribe({ port: server.address().port, token: "fixture", onRecord: row => records.push(row) });
  await new Promise(resolve => subscribed.socket.once("close", resolve)); assert.equal(records.length, 1); assert.equal(records[0].failure_status, 500); assert.doesNotMatch(JSON.stringify(records), /PRIVATE_/);
  assert.equal(usage.sanitize({ ...row, execution_id: undefined }), null);
});

test("all-zero fixed-task receipts keep unknown usage and cost while ordinary explicit zero prices stay valid", () => {
  const { normalizeRecord } = require("../src/lib/proxy/usage-record"), { estimateRecordCost } = require("../src/lib/proxy/request-cost");
  const raw = { execution_id: "zero-receipt", model: "fixture-model", tokens: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } };
  const fixed = usage.sanitize(raw), models = { "fixture-model": { input: 1, output: 2 } };
  assert.equal(fixed.usage_known, false); assert.equal(normalizeRecord(fixed).usage_known, false);
  assert.equal(estimateRecordCost(models, fixed).costUsd, null); assert.equal(estimateRecordCost(models, fixed).reason, "missing-usage");
  assert.equal(estimateRecordCost({ "fixture-model": { input: 0, output: 0 } }, normalizeRecord({ ...raw, tokens: { input_tokens: 20, output_tokens: 0 } })).costUsd, 0);
  assert.equal(usage.sanitize({ ...raw, tokens: { input_tokens: 20, output_tokens: 0, total_tokens: 20 } }).usage_known, true);
});
