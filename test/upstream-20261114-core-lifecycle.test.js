"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { stopBudgetMs } = require("../src/lib/proxy/manager");
test("core shutdown budgets preserve default behavior and bound explicitly configured draining", () => {
  assert.equal(stopBudgetMs({}), 6000);
  assert.equal(stopBudgetMs({ server: { "shutdown-timeout": 12 } }), 18000);
  assert.equal(stopBudgetMs({ "shutdown-timeout": 7 }), 13000);
  assert.equal(stopBudgetMs({ server: { "shutdown-timeout": 1000000 } }), 126000);
  for (const value of [-1, "12", Infinity, 1.5]) assert.equal(stopBudgetMs({ server: { "shutdown-timeout": value } }), 6000);
});
