const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { TRACE_PATH, usageDirectory } = require("../src/lib/claude-auto-mode-usage");
const { createLocalApiHandler } = require("../src/lib/local-api");
const { computeClaudeGroundTruthBuckets } = require("../src/lib/claude-categorizer");
const { cmdSync } = require("../src/commands/sync");
const { withHome } = require("./helpers/with-home");

const timestamp = "2026-12-08T10:13:00.123Z";

function span(id, { model = "claude-sonnet-5", source = "auto_mode", success = true } = {}) {
  return {
    name: "claude_code.llm_request",
    traceId: "ca5354fdd6c436408f4383e1d4e59428",
    spanId: id.toString(16).padStart(16, "0"),
    endTimeUnixNano: `${Date.parse(timestamp)}456789`,
    attributes: [
      { key: "model", value: { stringValue: model } },
      { key: "query_source_safe", value: { stringValue: source } },
      { key: "success", value: { boolValue: success } },
      { key: "input_tokens", value: { intValue: "31" } },
      { key: "output_tokens", value: { intValue: "7" } },
      { key: "cache_read_tokens", value: { intValue: "19" } },
      { key: "cache_creation_tokens", value: { intValue: "13" } },
      { key: "user_prompt", value: { stringValue: "private prompt fixture" } },
    ],
  };
}

async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-claude-auto-"));
  const restore = withHome(home);
  const trackerDir = path.join(home, ".tokentracker", "tracker");
  const queuePath = path.join(trackerDir, "queue.jsonl");
  const handler = createLocalApiHandler({ queuePath });
  const server = http.createServer((req, res) => handler(req, res, new URL(req.url, `http://${req.headers.host}`)));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    restore();
    await fs.rm(home, { recursive: true, force: true });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    home, queuePath, trackerDir, baseUrl,
    post(spans, headers = {}) {
      return fetch(baseUrl + TRACE_PATH, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ resourceSpans: [{ scopeSpans: [{ spans }] }] }),
      });
    },
  };
}

async function latestClaudeUsage(queuePath) {
  const rows = (await fs.readFile(queuePath, "utf8")).trim().split("\n").map(JSON.parse);
  return new Map(rows.filter((row) => row.source === "claude").map((row) => [row.model, row]));
}

test("Claude Auto Mode traces supply per-model usage without repeating transcript requests or retries", async (t) => {
  const { home, queuePath, trackerDir, baseUrl, post } = await fixture(t);
  const projectDir = path.join(home, ".claude", "projects", "fixture");
  await fs.mkdir(projectDir, { recursive: true });
  await fs.writeFile(path.join(projectDir, "chat.jsonl"), `${JSON.stringify({
    type: "assistant", timestamp,
    message: { id: "msg_opus", model: "claude-opus-5-5", usage: { input_tokens: 100, output_tokens: 8 } },
  })}\n`);

  const sonnet = span(1);
  const response = await post([
    sonnet, sonnet,
    span(2, { model: "claude-opus-5-5", source: "repl_main_thread" }),
    span(3, { source: "compact" }),
    span(4, { success: false }),
  ]);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {});

  const usageFile = path.join(usageDirectory(trackerDir), "usage.jsonl");
  const normalized = await fs.readFile(usageFile, "utf8");
  assert.equal(normalized.trim().split("\n").length, 1);
  assert.doesNotMatch(normalized, /private prompt fixture|user_prompt|repl_main_thread/);

  const syncArgs = ["--auto", "--background", "--all-local-sources", "--from-notify", "--source", "claude"];
  await cmdSync(syncArgs);
  let models = await latestClaudeUsage(queuePath);
  const row = models.get("claude-sonnet-5");
  assert.equal(row.hour_start, "2026-12-08T10:00:00.000Z");
  assert.equal(row.input_tokens, 31);
  assert.equal(row.output_tokens, 7);
  assert.equal(row.cached_input_tokens, 19);
  assert.equal(row.cache_creation_input_tokens, 13);
  assert.equal(row.total_tokens, 70);
  assert.equal(row.conversation_count, 0);
  assert.equal(models.get("claude-opus-5-5").total_tokens, 108);
  const breakdown = await fetch(`${baseUrl}/functions/tokentracker-usage-model-breakdown?from=2026-12-08&to=2026-12-08`);
  const { sources } = await breakdown.json();
  const claude = sources.find((source) => source.source === "claude");
  assert.equal(claude.models.find((model) => model.model === "claude-sonnet-5").totals.total_tokens, 70);

  // A retry after the cursor was committed shares the original span ID. A
  // second classifier request with identical token counts has its own ID.
  const retransmitted = await post([sonnet, span(5)]);
  assert.equal(retransmitted.status, 200);
  await retransmitted.arrayBuffer();
  await cmdSync(["--auto", "--background"]);
  models = await latestClaudeUsage(queuePath);
  assert.equal(models.get("claude-sonnet-5").total_tokens, 140);
  assert.equal(models.get("claude-opus-5-5").total_tokens, 108);
  await cmdSync(syncArgs);
  assert.deepEqual(await latestClaudeUsage(queuePath), models);

  const nextRecord = JSON.parse(normalized);
  nextRecord.message.id = "in-progress";
  const nextLine = `${JSON.stringify(nextRecord)}\n`;
  const offsetBeforeAppend = (await fs.stat(usageFile)).size;
  await fs.appendFile(usageFile, nextLine.slice(0, 64));
  const rebuild = await computeClaudeGroundTruthBuckets({ rootDir: usageDirectory(trackerDir) });
  assert.equal(rebuild.fileCursors.get(usageFile).offset, offsetBeforeAppend);
  await cmdSync(syncArgs);
  assert.deepEqual(await latestClaudeUsage(queuePath), models);
  await fs.appendFile(usageFile, nextLine.slice(64));
  await cmdSync(syncArgs);
  assert.equal((await latestClaudeUsage(queuePath)).get("claude-sonnet-5").total_tokens, 210);
});

test("Claude Auto Mode receiver rejects browser and non-loopback origins", async (t) => {
  const { trackerDir, post } = await fixture(t);
  const attempts = [
    [{ Origin: "http://localhost" }, 403],
    [{ Referer: "https://example.test/" }, 403],
    [{ "Content-Type": "application/x-protobuf" }, 415],
  ];
  for (const [headers, status] of attempts) {
    const response = await post([span(1)], headers);
    assert.equal(response.status, status);
    await response.arrayBuffer();
  }
  await assert.rejects(fs.stat(usageDirectory(trackerDir)), { code: "ENOENT" });
});
