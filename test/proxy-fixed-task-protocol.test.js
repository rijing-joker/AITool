"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), protocol = require("../src/lib/proxy/fixed-task-protocol");
test("fixed answers require exact task results instead of a model identity claim", () => {
  const [sequence, arithmetic] = protocol.TASKS;
  assert.equal(protocol.answerMatches(sequence, Array.from({ length: 64 }, (_, i) => (i + 1) ** 2).join(", ")), true);
  assert.equal(protocol.answerMatches(sequence, "1,4,9"), false);
  assert.equal(protocol.answerMatches(arithmetic, "3555"), true); assert.equal(protocol.answerMatches(arithmetic, "The answer is 3555."), false);
  assert.equal(protocol.summary().max_calls_per_repeat, 6);
});
test("tool continuation binds one declared call and rejects arbitrary names, args, batches and invalid IDs", () => {
  const task = protocol.TASKS.find(task => task.id === "tool-sum"), call = { id: "call-fixture", type: "function", function: { name: "sum_numbers", arguments: '{"numbers":[17,25]}' } };
  const matched = protocol.evaluateTool(task, [call]); assert.equal(matched.matched, true); assert.equal(matched.history[1].tool_call_id, call.id); assert.equal(matched.history[1].content, "42");
  assert.equal(protocol.evaluateTool(task, [{ ...call, id: "provider:call/7" }]).history[1].tool_call_id, "provider:call/7");
  for (const calls of [[], [call, call], [{ ...call, id: "bad\nID" }], [{ ...call, function: { ...call.function, name: "run_shell" } }], [{ ...call, function: { ...call.function, arguments: '{"numbers":[17,25],"url":"private"}' } }], [{ ...call, function: { ...call.function, arguments: '{"numbers":[17,26]}' } }]]) assert.equal(protocol.evaluateTool(task, calls).matched, false);
  const label = protocol.TASKS.find(task => task.id === "tool-label"), labelCall = { ...call, function: { name: "get_fixed_label", arguments: '{"id":"fixture"}' } };
  assert.equal(protocol.evaluateTool(label, [labelCall]).history[1].content, "AITOOL_FIXED_TOOL_OK");
});
