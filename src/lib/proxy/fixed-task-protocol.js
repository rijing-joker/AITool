"use strict";
// Explicit, versioned tasks. Response bodies exist only while evaluating or
// continuing a fixed tool turn; saved observations contain bounded facts.
const VERSION = 1;
const sequence = Array.from({ length: 64 }, (_, index) => (index + 1) ** 2);
const tools = [
  { type: "function", function: { name: "sum_numbers", description: "Add the provided integers.", parameters: { type: "object", properties: { numbers: { type: "array", items: { type: "integer" } } }, required: ["numbers"], additionalProperties: false } } },
  { type: "function", function: { name: "get_fixed_label", description: "Read the fixed label for the provided ID.", parameters: { type: "object", properties: { id: { type: "string", enum: ["fixture"] } }, required: ["id"], additionalProperties: false } } },
];
const TASKS = [
  { id: "squares-64", prompt: "Return the squares of integers 1 through 64 in order, as a comma-separated list. Output only the list.", answer: sequence },
  { id: "arithmetic", prompt: "Compute (137 * 29) - 418. Output only the integer answer.", answer: 3555 },
  { id: "tool-sum", prompt: "Use the sum_numbers tool to add 17 and 25. After receiving its result, output only the integer answer.", tool: "sum_numbers", args: { numbers: [17, 25] }, answer: 42 },
  { id: "tool-label", prompt: "Use get_fixed_label with id fixture. After receiving its result, output only that exact label.", tool: "get_fixed_label", args: { id: "fixture" }, answer: "AITOOL_FIXED_TOOL_OK" },
];
function request(task, model, history = []) {
  if (!TASKS.includes(task)) throw new Error("Unknown fixed task");
  return { model, stream: true, stream_options: { include_usage: true }, max_tokens: task.id === "squares-64" ? 1024 : 256,
    messages: [{ role: "user", content: task.prompt }, ...history], ...(task.tool ? { tools, tool_choice: "auto" } : {}) };
}
function answerMatches(task, value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (Array.isArray(task.answer)) {
    const pieces = text.split(/\s*,\s*/); return pieces.length === task.answer.length && pieces.every((piece, index) => /^\d+$/.test(piece) && Number(piece) === task.answer[index]);
  }
  return text === String(task.answer);
}
function evaluateTool(task, calls) {
  if (!task.tool || !Array.isArray(calls) || calls.length !== 1) return { matched: false, reason: "tool-count" };
  const call = calls[0];
  if (!call || typeof call.id !== "string" || !call.id || call.id.length > 256 || /[\u0000-\u001f\u007f]/.test(call.id) || call.type !== "function" || call.function?.name !== task.tool) return { matched: false, reason: "tool-selection" };
  let args; try { args = JSON.parse(call.function.arguments); } catch { return { matched: false, reason: "tool-arguments" }; }
  const valid = args && typeof args === "object" && !Array.isArray(args) && Object.keys(args).length === 1 &&
    (task.tool === "sum_numbers" ? Array.isArray(args.numbers) && args.numbers.length === 2 && args.numbers[0] === 17 && args.numbers[1] === 25 : args.id === "fixture");
  if (!valid) return { matched: false, reason: "tool-arguments" };
  // Execute only these two fixed, local operations. Never dispatch a command,
  // URL or tool chosen by arbitrary upstream output.
  const result = task.tool === "sum_numbers" ? args.numbers.reduce((sum, number) => sum + number, 0) : "AITOOL_FIXED_TOOL_OK";
  return { matched: true, history: [{ role: "assistant", content: null, tool_calls: [call] }, { role: "tool", tool_call_id: call.id, content: String(result) }] };
}
function summary() { return { version: VERSION, tasks: TASKS.map(task => ({ id: task.id, tool: task.tool || null, max_calls: task.tool ? 2 : 1 })), max_calls_per_repeat: 6 }; }
module.exports = { VERSION, TASKS, request, answerMatches, evaluateTool, summary };
