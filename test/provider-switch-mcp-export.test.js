"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path");

test("default MCP export preserves URL references while redacting adjacent literal secrets", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-mcp-export-"));
  t.mock.method(os, "homedir", () => root);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const mcp = require("../src/lib/provider-switch/mcp");
  const urls = [
    ["${MCP_URL}", "${MCP_URL}"],
    ["${MCP_URL}/mcp?key=synthetic-secret", "${MCP_URL}/mcp"],
    ["https://${MCP_HOST}:${MCP_PORT}/mcp", "https://${MCP_HOST}:${MCP_PORT}/mcp"],
    ["${MCP_SCHEME}://user:synthetic-secret@${MCP_HOST}:${MCP_PORT}/${MCP_PATH}?token=synthetic-secret", "${MCP_SCHEME}://${MCP_HOST}:${MCP_PORT}/${MCP_PATH}"],
    ["https://user:synthetic-secret@fixture.invalid/${MCP_PATH}?token=${TOKEN}", "https://fixture.invalid/${MCP_PATH}"],
    ["https://user:synthetic-secret@fixture.invalid/mcp?token=synthetic-secret", "https://fixture.invalid/mcp"],
    ["https://fixture.invalid/mcp", "https://fixture.invalid/mcp"],
    ["invalid-url-with-synthetic-secret", "<redacted>"],
    ["invalid-${MCP_URL}-synthetic-secret", "<redacted>"],
  ];
  for (const [index, [url]] of urls.entries()) await mcp.upsertServer({ id: `fixture-${index}`, server: { type: "http", url }, apps: {} });
  const before = await mcp.listServers();
  const exported = await mcp.exportJson();
  assert.equal(exported.redacted, true);
  for (const [index, [, expected]] of urls.entries()) assert.equal(exported.servers.find(row => row.id === `fixture-${index}`).server.url, expected);
  assert.equal(JSON.stringify(exported).includes("synthetic-secret"), false);
  assert.deepEqual(await mcp.listServers(), before);
  const full = await mcp.exportJson(true);
  assert.equal(full.redacted, false);
  for (const [index, [url]] of urls.entries()) assert.equal(full.servers.find(row => row.id === `fixture-${index}`).server.url, url);
});
