#!/usr/bin/env node
"use strict";
// Actual external core, two native keys, and an isolated copy of the selected
// group/key. All upstream calls are loopback fixtures; live files are untouched.
const assert = require("node:assert/strict"), fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path"), http = require("node:http"), cp = require("node:child_process"), crypto = require("node:crypto"), YAML = require("yaml");
const selectedCore = require("../../src/lib/proxy/fixed-task-core"), protocol = require("../../src/lib/proxy/fixed-task-protocol");
const usage = require("../../src/lib/proxy/fixed-task-usage");
const runtime = require("../../src/lib/proxy/fixed-task-runtime");
const { createService } = require("../../src/lib/proxy/fixed-tasks");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const listen = server => new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const close = server => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
async function run(binary) {
  assert.ok(binary && path.isAbsolute(binary), "Pass an absolute external core path");
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-fixed-selection-")), children = [], calls = [], configs = [], records = []; let subscription, service, fixtureMode = "normal";
  const upstream = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk); const body = JSON.parse(Buffer.concat(chunks));
    calls.push({ authorization: req.headers.authorization, model: body.model });
    assert.equal(req.headers.authorization, "Bearer fixture-selected-key"); assert.equal(body.model, "native-fixture-model");
    const task = protocol.TASKS.find(task => body.messages[0].content === task.prompt); assert.ok(task);
    const followup = body.messages.some(message => message.role === "tool"), answer = Array.isArray(task.answer) ? task.answer.join(",") : String(task.answer);
    if (fixtureMode === "error" || body.messages.some(message => message.content === "fixture-error")) { res.writeHead(503, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "PRIVATE_FIXTURE_ERROR_BODY" })); return; }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const event = (delta, finish = null, usage) => res.write(`data: ${JSON.stringify({ id: "fixture-response-" + calls.length, object: "chat.completion.chunk", model: "reported-fixture-model", choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`);
    if (task.tool && !followup) event({ tool_calls: [{ index: 0, id: "call-fixture-" + task.id, type: "function", function: { name: task.tool, arguments: JSON.stringify(task.args) } }] });
    else event({ content: answer });
    if (fixtureMode === "hang" || body.messages.some(message => message.content === "fixture-hang")) return;
    await delay(20); event({}, task.tool && !followup ? "tool_calls" : "stop", fixtureMode === "missing" ? undefined : { prompt_tokens: 20, completion_tokens: task.id === "squares-64" ? 256 : 10, total_tokens: task.id === "squares-64" ? 276 : 30 }); res.end("data: [DONE]\n\n");
  });
  async function start(doc, suffix) {
    const reserver = http.createServer(); await listen(reserver); const port = reserver.address().port; await close(reserver);
    const root = path.join(directory, suffix); await fs.mkdir(path.join(root, "auths"), { recursive: true });
    const managementKey = crypto.randomBytes(24).toString("hex"), clientKey = crypto.randomBytes(24).toString("hex");
    doc.server = { host: "127.0.0.1", port }; doc.management = { "secret-key": managementKey, "disable-control-panel": true, "allow-remote": false }; doc.access = { "api-keys": [clientKey] }; doc.oauth = { "auth-dir": path.join(root, "auths") };
    const file = path.join(root, "config.yaml"); await fs.writeFile(file, YAML.stringify(doc), { mode: 0o600 }); configs.push(file);
    const child = cp.spawn(binary, ["-config", file, "-local-model"], { cwd: root, stdio: "ignore" }); children.push(child);
    const base = `http://127.0.0.1:${port}`, fetchAt = (route, options = {}) => fetch(base + route, { ...options, signal: AbortSignal.timeout(5000) });
    for (let i = 0; i < 80; i++) { try { if ((await fetchAt("/v1/models", { headers: { authorization: `Bearer ${clientKey}` } })).ok) return { base, managementKey, clientKey, fetchAt }; } catch {} if (child.exitCode !== null) break; await delay(50); }
    throw new Error("Isolated fixture core did not start");
  }
  try {
    await listen(upstream);
    const original = await start({ "config-version": 8, "api-keys": { "openai-compatibility": [{ name: "native-fixture", prefix: "fixture", "base-url": `http://127.0.0.1:${upstream.address().port}/v1`, keys: [{ "api-key": "fixture-unused-key", "proxy-url": "direct" }, { "api-key": "fixture-selected-key", "proxy-url": "direct" }], models: [{ name: "native-fixture-model", alias: "public-fixture-model" }] }] }, observability: { logs: { "request-log": false, "error-logs-max-files": 0 }, usage: { "usage-statistics-enabled": true } } }, "original");
    const live = await (await original.fetchAt("/v8/management/config", { headers: { authorization: `Bearer ${original.managementKey}` } })).json();
    const target = { section: "openai-compatibility", groupIndex: 0, keyIndex: 1, model: "public-fixture-model" }, isolated = selectedCore.isolatedConfig(live, target, { port: 1, directory: "temporary", managementKey: "temporary", clientKey: "temporary" });
    assert.ok(isolated.nativeIndex, "Native snapshot must identify the selected key");
    const tested = await start(isolated.config, "selected");
    const selected = await (await tested.fetchAt("/v8/management/config", { headers: { authorization: `Bearer ${tested.managementKey}` } })).json();
    const group = selected["api-keys"][target.section][0]; assert.equal(group.keys.length, 1); assert.equal(group.keys[0].auth_index, isolated.nativeIndex);
    subscription = await usage.subscribe({ port: Number(new URL(tested.base).port), token: tested.managementKey, onRecord: row => records.push(row) });
    let checked = 0;
    const expectedIds = [];
    for (const task of protocol.TASKS) {
      const call = async history => { const id = `fixed-fixture-${task.id}-${history.length ? 2 : 1}`; expectedIds.push(id); return selectedCore.readChat(await tested.fetchAt("/v1/chat/completions", { method: "POST", headers: { authorization: `Bearer ${tested.clientKey}`, "content-type": "application/json", "X-Client-Request-Id": id }, body: JSON.stringify(protocol.request(task, isolated.routeModel, history)) })); };
      let result = await call([]); assert.equal(result.model, "reported-fixture-model");
      if (task.tool) { const tool = protocol.evaluateTool(task, result.calls); assert.equal(tool.matched, true); result = await call(tool.history); }
      assert.equal(protocol.answerMatches(task, result.content), true, task.id); checked++;
    }
    assert.equal(calls.length, 6); assert.ok(calls.every(call => call.authorization === "Bearer fixture-selected-key"));
    for (let i = 0; i < 40 && records.length < 6; i++) await delay(50);
    assert.equal(records.length, 6); assert.equal(new Set(records.map(row => row.execution_id)).size, 6);
    assert.ok(records.every(row => row.auth_index === isolated.nativeIndex));
    assert.doesNotMatch(JSON.stringify(records), /fixture-selected-key|fixture-unused-key/);
    const scopedRecords = []; let scopedCalls = 0;
    for (const task of protocol.TASKS) {
      const call = async history => {
        const own = [];
        const result = await runtime.runCall({ binary, document: live, target, body: protocol.request(task, isolated.routeModel, history), signal: AbortSignal.timeout(5000), onUsage: row => { own.push(row); scopedRecords.push(row); } });
        assert.equal(result.identityVerified, true); assert.equal(own.length, 1); assert.equal(result.nativeRecords[0].execution_id, own[0].execution_id); scopedCalls++; return result.reply;
      };
      let reply = await call([]); if (task.tool) { const tool = protocol.evaluateTool(task, reply.calls); assert.equal(tool.matched, true); reply = await call(tool.history); }
      assert.equal(protocol.answerMatches(task, reply.content), true);
    }
    assert.equal(new Set(scopedRecords.map(row => row.execution_id)).size, 6);
    const arithmetic = protocol.TASKS[1];
    for (const mode of ["fixture-error", "fixture-hang"]) {
      const own = [], body = protocol.request(arithmetic, isolated.routeModel); body.messages.push({ role: "user", content: mode });
      await assert.rejects(runtime.runCall({ binary, document: live, target, body, signal: AbortSignal.timeout(mode === "fixture-hang" ? 800 : 5000), onUsage: row => own.push(row) }));
      assert.equal(own.length, 1, mode); assert.equal(own[0].failed, true); if (mode === "fixture-hang") assert.equal(own[0].canceled, true);
      assert.doesNotMatch(JSON.stringify(own), /PRIVATE_FIXTURE_ERROR_BODY|fixture-selected-key/);
    }
    const serviceRecords = [];
    service = createService({ root: path.join(directory, "saved-facts"), binary, getPricing: async () => ({ models: null }), onUsage: row => serviceRecords.push(row), getNative: async () => {
      const response = await original.fetchAt("/v8/management/config", { headers: { authorization: `Bearer ${original.managementKey}` } }); return { ok: response.ok, etag: response.headers.get("etag"), data: await response.json() };
    } });
    const preview = await service.prepare(target); assert.equal(preview.max_calls_per_repeat, 6); assert.equal(preview.costKnown, false);
    const created = await service.start({ previewId: preview.id, timeoutMs: 5000 }); let job;
    for (let i = 0; i < 160; i++) { job = await service.get(created.id); if (!["queued", "running"].includes(job.phase)) break; await delay(50); }
    assert.equal(job.phase, "completed"); assert.equal(job.calls.length, 6); assert.equal(job.results.filter(row => row.status === "passed").length, 4);
    assert.equal(serviceRecords.length, 6); assert.equal(new Set(serviceRecords.map(row => row.execution_id)).size, 6); assert.ok(job.calls.every(row => row.attribution === "verified" && row.costUsd === null));
    assert.doesNotMatch(JSON.stringify(job), /fixture-selected-key|fixture-unused-key|PRIVATE_FIXTURE_ERROR_BODY/);
    async function finishJob(id) { for (let i = 0; i < 200; i++) { const value = await service.get(id); if (!["queued", "running"].includes(value.phase)) return value; await delay(50); } throw new Error("Fixture job did not finish"); }
    fixtureMode = "missing";
    const missingPreview = await service.prepare(target), missingJob = await finishJob((await service.start({ previewId: missingPreview.id, timeoutMs: 5000 })).id);
    assert.equal(missingJob.phase, "completed"); assert.equal(missingJob.calls.length, 6);
    assert.ok(missingJob.calls.every(row => row.usageKnown === false && row.outputTokens === null && row.costUsd === null));
    assert.ok(serviceRecords.slice(-6).every(row => row.usage_known === false));
    fixtureMode = "error";
    const errorPreview = await service.prepare(target), errorJob = await finishJob((await service.start({ previewId: errorPreview.id, timeoutMs: 5000 })).id);
    assert.equal(errorJob.calls.length, 4); assert.ok(errorJob.results.every(row => row.status === "failed"));
    fixtureMode = "hang";
    const cancelPreview = await service.prepare(target), cancelJob = await service.start({ previewId: cancelPreview.id, timeoutMs: 5000 });
    const callsBefore = calls.length; for (let i = 0; i < 100 && calls.length === callsBefore; i++) await delay(20);
    await service.cancel(cancelJob.id); const canceledJob = await finishJob(cancelJob.id);
    assert.equal(canceledJob.phase, "canceled"); assert.equal(canceledJob.calls.length, 1); assert.equal(canceledJob.calls[0].canceled, true);
    const shutdownPreview = await service.prepare(target), shutdownJob = await service.start({ previewId: shutdownPreview.id, timeoutMs: 5000 });
    for (let i = 0; i < 100 && !(await service.get(shutdownJob.id)).activeCall; i++) await delay(20);
    await service.close(); assert.equal((await service.get(shutdownJob.id)).phase, "canceled");
    await assert.rejects(service.prepare(target), /SERVICE_CLOSED/);
    const beforeDirs = new Set((await fs.readdir(os.tmpdir())).filter(name => name.startsWith("aitool-fixed-call-")));
    const detached = cp.fork(path.join(__dirname, "../../src/lib/proxy/fixed-task-worker.js"), [], { stdio: ["ignore", "ignore", "ignore", "ipc"] });
    const detachedExit = new Promise(resolve => detached.once("exit", resolve)), beforeDetach = calls.length;
    detached.send({ event: "start", spec: { document: live, target, binary, repeats: 1, timeoutMs: 5000 } });
    for (let i = 0; i < 150 && calls.length === beforeDetach; i++) await delay(20);
    assert.equal(calls.length, beforeDetach + 1); detached.disconnect();
    await Promise.race([detachedExit, delay(7000).then(() => { detached.kill("SIGKILL"); throw new Error("Disconnected worker did not clean up"); })]);
    const added = (await fs.readdir(os.tmpdir())).filter(name => name.startsWith("aitool-fixed-call-") && !beforeDirs.has(name)); assert.deepEqual(added, []);
    console.log(JSON.stringify({ tasks: checked, initialCalls: 6, usageRecords: records.length, perCallIsolatedCalls: scopedCalls, serviceWorkerCalls: job.calls.length, savedTaskResults: job.results.length, cancellationAndHttpError: true, missingUsageUnknown: true, backgroundCancellation: true, backgroundHttpError: true, shutdownCleanup: true, ipcDisconnectCleanup: true, uniqueNativeExecutions: true, clientRequestIdsPreserved: false, selectedNativeIndexPreserved: true, alternateKeyCalls: 0, responseModelDifferenceObserved: true, isolated: true }));
  } finally {
    await service?.close();
    subscription?.close();
    for (const child of children) if (child.exitCode === null) child.kill("SIGTERM");
    await Promise.all(children.map(child => child.exitCode === null ? new Promise(resolve => { child.once("exit", resolve); setTimeout(() => { if (child.exitCode === null) child.kill("SIGKILL"); }, 2000).unref(); }) : undefined));
    await close(upstream); await fs.rm(directory, { recursive: true, force: true });
  }
}
run(process.argv[2]).catch(error => { console.error(error); process.exitCode = 1; });
