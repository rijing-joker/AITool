"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { buildCodexCatalog, parseCodexCatalog } = require("../src/lib/provider-switch/catalog");
test("Tool Search round-trips per routing ID and retains explicit false over refreshed templates", () => {
  const original = { slug: "gpt-fixture", base_instructions: "keep", model_messages: { instructions_template: "keep" }, context_window: 200000, supports_search_tool: true };
  const rows = [{ model: "vendor/gpt-fixture", supportsSearchTool: false }, { model: "custom", supportsSearchTool: true }, { model: "default" }];
  const built = JSON.parse(buildCodexCatalog(rows, [original])).models;
  assert.deepEqual(built.map(row => row.supports_search_tool), [false, true, false]);
  assert.equal(built[0].base_instructions, "keep");
  const imported = parseCodexCatalog(JSON.stringify({ models: built }), [original]);
  assert.equal(imported[0].supportsSearchTool, false); assert.equal(imported[1].supportsSearchTool, true);
  const refreshed = JSON.parse(buildCodexCatalog(imported, [{ ...original, context_window: 300000 }])).models;
  assert.deepEqual(refreshed.map(row => row.supports_search_tool), [false, true, false]);
});
