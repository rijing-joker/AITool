// Session transcript → Markdown export (cc-switch exportMarkdown.ts port,
// minimal): one section per message with role heading, thinking block, tool
// calls as fenced code. Plain text construction — no JSX.
const ROLE_HEADINGS = {
  user: "## User",
  assistant: "## Assistant",
  tool: "## Tool",
};

const THINKING_OPEN = "<details><summary>@@@</summary>".replace(
  "@@@",
  "Thinking",
);

function roleHeading(role) {
  return ROLE_HEADINGS[role] || "## Message";
}

// Each reader in src/lib/sessions.js names the tool payload after its own log
// format: claude emits `input` (object), gemini `args` (object), codex
// `arguments` (a JSON *string*). Shared with the on-screen renderer so the
// transcript and the Markdown export never disagree about what a call carried.
export function toolCallPayloadText(call) {
  if (call?.input != null) return stringifyPayload(call.input);
  if (call?.args != null) return stringifyPayload(call.args);
  if (typeof call?.arguments === "string" && call.arguments) {
    try {
      return stringifyPayload(JSON.parse(call.arguments));
    } catch {
      return call.arguments;
    }
  }
  return "";
}

function stringifyPayload(payload) {
  return typeof payload === "string"
    ? payload
    : JSON.stringify(payload, null, 2);
}

export function exportSessionMarkdown(session, messages, formatTime, roleKey) {
  const lines = [`# ${session?.title || "CLI session"}`, ""];
  for (const message of messages) {
    if (message.injected) continue;
    lines.push(roleHeading(roleKey(message.role)));
    if (message.ts != null) lines.push(`_${formatTime(message.ts)}_`);
    if (message.thinking) {
      lines.push(THINKING_OPEN);
      lines.push("", message.thinking, "");
      lines.push("</details>", "");
    }
    if (message.content) lines.push(message.content, "");
    for (const call of Array.isArray(message.toolCalls)
      ? message.toolCalls
      : []) {
      const payloadText = toolCallPayloadText(call);
      lines.push(`**Tool: ${call.name}**`, "", "```", payloadText, "```", "");
    }
    // Claude mixed rows and Gemini embed results on user/assistant messages.
    // Ordinary tool rows already carry their raw transcript output above.
    if (message.role !== "tool") {
      for (const result of message.toolResults || []) {
        lines.push("", "```", result.output ?? result.content ?? "", "```", "");
      }
    }
  }
  return lines.join("\n");
}

// The reader's turns are the copy/export source. Presentation-only step
// merging never changes the original calls and results written here.
export function conversationMarkdown(session, turns, { includeThinking = false, formatTime = String } = {}) {
  const lines = [`# ${session.title || session.sessionId}`, ""];
  const fence = (value, language = "") => {
    const text = String(value || "");
    const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(match => match[0].length));
    const marker = "`".repeat(longest + 1);
    return [marker + language, text, marker, ""];
  };
  for (const turn of turns) {
    if (turn.question) lines.push("## User", turn.question.ts == null ? "" : `_${formatTime(turn.question.ts)}_`, "", turn.question.content || "", "");
    for (const step of turn.steps) {
      if (step.kind === "thinking") { if (includeThinking) lines.push("<details><summary>Thinking</summary>", "", step.message.thinking || "", "", "</details>", ""); }
      else if (step.kind === "message") lines.push(step.message.content || "", "");
      else if (step.kind === "event") lines.push(`_${step.block.kind}: ${step.block.text || ""}_`, "");
      else {
        if (step.call) lines.push(`**${step.call.name}**`, ...fence(toolCallPayloadText(step.call)));
        if (step.output) lines.push(...fence(step.output));
        if (step.result?.diff) lines.push(...fence(step.result.diff, "diff"));
      }
    }
    if (turn.final) lines.push("## Assistant", "", turn.final.content || "", "");
  }
  return lines.join("\n");
}
