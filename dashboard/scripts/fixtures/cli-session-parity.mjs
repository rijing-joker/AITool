// Synthetic, shared data for both renderers. No real transcripts are captured.
import { createRequire } from "node:module";
const { transcriptBlocks } = createRequire(import.meta.url)("../../../src/lib/session-blocks.js");
export const now = Date.parse("2026-11-09T02:00:00Z");
export const project = "/work/AITool";
export const sessions = Array.from({ length: 12 }, (_, index) => ({ appId: "claude", sessionId: `session-${index}`, title: index ? `Review session ${index + 1}` : "Session reader parity review", summary: "Inspect transcript rendering, tools and navigation", projectDir: project, sourcePath: `/fixture/session-${index}.jsonl`, createdAt: now - 100000, lastActiveAt: now - index * 60000, resumeCommand: `claude --resume session-${index}`, canDelete: true }));
export const messages = [
  { role: "user", content: "Compare PARITY_TOKEN with PARITY_TOKEN and update the session reader.\n\n```tsx\nconst mode = \"conversation\";\n```", ts: now - 90000 },
  { role: "assistant", thinking: "Inspect the current UI and keep source records complete.", content: "I will inspect the components first.", ts: now - 85000, model: "claude-sonnet-4-6", toolCalls: [{ id: "read", name: "Read", input: { file_path: "/work/AITool/dashboard/src/pages/cli-session-reader.jsx" } }] },
  { role: "tool", content: "source", toolResults: [{ toolUseId: "read", content: "export function SessionReader() {}" }] },
  { role: "assistant", content: "", toolCalls: [{ id: "cmd", name: "Bash", input: { command: "npm test" } }] },
  { role: "tool", content: "PARITY_TOKEN: 52 passed", toolResults: [{ toolUseId: "cmd", content: "PARITY_TOKEN: 52 passed", status: "success", exitCode: 0, durationMs: 2123 }] },
  { role: "assistant", content: "## Result\n\nPARITY_TOKEN is aligned. The **reader layout** is ready.\n\n```tsx\nconst width = 820;\n```", model: "claude-sonnet-4-6", ts: now - 80000 },
  { role: "user", content: "How should terminal recovery work?", ts: now - 60000 },
  { role: "assistant", content: "Restore the session in the selected terminal and preserve its project directory.", model: "claude-sonnet-4-6", ts: now - 50000 },
];
export const canonical = transcriptBlocks({ revision: "fixture-v1", messages, usage: null }, false);
export const preview = transcriptBlocks({ revision: "fixture-v1", messages, usage: null }, true);
export const ccSessions = sessions.map(({ appId, ...row }) => ({ ...row, providerId: appId }));
export const ccMessages = canonical.messages.map(row => ({ ...row, blocks: row.blocks.map(block => {
  if (block.type === "tool_call") {
    const call = block.call, args = call.input || {}, title = args.command || args.file_path || call.name;
    return { type: "tool_call", id: call.id, rawName: call.name, kind: call.name === "Bash" ? "shell" : "read", title, inputPreview: JSON.stringify(args), inputTotalLen: JSON.stringify(args).length };
  }
  if (block.type === "tool_result") {
    const result = block.result, output = result.content || result.output || "";
    return { type: "tool_result", callId: result.toolUseId || result.callId, status: result.status === "failed" ? "error" : "success", preview: output, totalLen: output.length, lineCount: output.split("\n").length, truncated: false, exitCode: result.exitCode, durationMs: result.durationMs, images: [] };
  }
  return block;
}) }));
