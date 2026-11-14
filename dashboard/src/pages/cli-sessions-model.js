import { toolCallPayloadText } from "../lib/session-export";
import { mergeProcessSteps } from "./cli-session-tools";
import { sessionReaderStyle } from "./cli-session-styles";
import { toolCategory } from "./cli-session-tools";
import { copy } from "../lib/copy";

const APP_LABELS = {
  claude: "pswitch.tab.claude",
  codex: "pswitch.tab.codex",
  gemini: "pswitch.tab.gemini",
  agy: "pswitch.tab.agy",
  opencode: "pswitch.tab.opencode",
  hermes: "pswitch.tab.hermes",
  grokbuild: "pswitch.tab.grokbuild",
  pi: "pswitch.tab.pi",
  omp: "pswitch.tab.omp",
  dsh: "pswitch.tab.dsh",
  mcode: "pswitch.tab.mcode",
  kimi: "pswitch.tab.kimi",
  openclaw: "pswitch.tab.openclaw",
  copilot: "pswitch.tab.copilot",
};
export const sessionAppLabel = (app) =>
  APP_LABELS[app] ? copy(APP_LABELS[app]) : app;
export const sessionIconButton =
  "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-oai-gray-600 dark:text-oai-gray-400 hover:bg-oai-gray-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-oai-brand-500 disabled:opacity-40 dark:hover:bg-oai-gray-800";

// Interaction model follows cc-switch SessionManagerPage / reader/turns.ts
// (5ae6ad3). Adapt the local read-only API without changing the source logs.
export const SESSION_PREFS = {
  group: "aitool.cli-sessions.group",
  collapsed: "aitool.cli-sessions.collapsed",
  expanded: "aitool.cli-sessions.v2.expanded-projects",
  outline: "aitool.cli-sessions.outline",
  processes: "aitool.cli-sessions.processes",
};

export function readPreference(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function writePreference(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Optional preference. */
  }
}

export function sessionKey(session) {
  return `${session.appId}:${session.sourcePath || session.sessionId}`;
}

export function baseName(path) {
  return (
    path
      ?.replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .pop() || ""
  );
}

export function sessionTime(session) {
  return session.lastActiveAt ?? session.createdAt ?? 0;
}

export function filterSessions(sessions, query) {
  const needle = query.trim().toLowerCase();
  return sessions
    .filter((session) =>
      [
        session.title,
        session.summary,
        session.projectDir,
        session.sessionId,
      ].some((value) =>
        String(value ?? "")
          .toLowerCase()
          .includes(needle),
      ),
    )
    .sort(
      (a, b) =>
        sessionTime(b) - sessionTime(a) ||
        sessionKey(a).localeCompare(sessionKey(b)),
    );
}

export function projectGroupKey(directory) {
  const value = String(directory || "");
  // Only Windows paths are case-insensitive. POSIX backslashes and case are
  // meaningful; preserve them regardless of which OS renders the history.
  if (/^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(value)) {
    return value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  }
  return value.replace(/\/+$/, "") || (value.startsWith("/") ? "/" : "");
}

export function groupSessions(sessions, mode, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const week = new Date(today);
  week.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const groups = new Map();
  for (const session of sessions) {
    const time = sessionTime(session);
    const chatRoot = session.appId === "codex" || session.providerId === "codex"
      ? session.projectDir?.match(/^(.*[\\/]Documents[\\/]Codex)[\\/]\d{4}-\d{2}-\d{2}[\\/][^\\/]+[\\/]*$/i)?.[1]
      : null;
    const key =
      mode === "project"
        ? chatRoot ? `__codex_chats__:${projectGroupKey(chatRoot)}` : projectGroupKey(session.projectDir)
        : time >= today
          ? "today"
          : time >= yesterday
            ? "yesterday"
            : time >= week
              ? "week"
              : "earlier";
    if (!groups.has(key))
      groups.set(key, {
        key,
        projectDir: mode === "project" && chatRoot ? chatRoot : session.projectDir || "",
        codexChats: mode === "project" && Boolean(chatRoot),
        sessions: [],
        latest: time,
      });
    groups.get(key).sessions.push(session);
  }
  return [...groups.values()];
}

export function stepText(step) {
  return [
    step.message?.content,
    step.message?.thinking,
    step.call?.name,
    step.call && toolCallPayloadText(step.call),
    step.call?.patch?.body,
    step.result?.diff,
    step.result?.structuredPatch && JSON.stringify(step.result.structuredPatch),
    step.output,
    step.block?.text,
  ]
    .filter(Boolean)
    .join("\n");
}

export function isChangeStep(step) {
  return (
    Boolean(
      step.call?.patch ||
      step.call?.patchRef ||
      step.result?.diff ||
      step.result?.diffRef ||
      step.result?.structuredPatch ||
      step.result?.structuredPatchRef,
    ) || toolCategory(step.call) === "edit"
  );
}

export function isFailedStep(step) {
  return (
    step.call?.patch?.error ||
    step.call?.patch?.status === "failed" ||
    step.status === "failed" ||
    step.status === "interrupted" ||
    step.failed
  );
}

export function messageBlocks(message) {
  if (Array.isArray(message.blocks)) return message.blocks;
  const blocks = [];
  if (message.role === "user")
    for (const result of message.toolResults || [])
      blocks.push({ type: "tool_result", result });
  if (message.thinking)
    blocks.push({
      type: "thinking",
      text: message.thinking,
      textRef: message.thinkingRef,
    });
  if (
    message.content &&
    !(message.role === "tool" && message.toolResults?.length)
  )
    blocks.push({
      type: "text",
      text: message.content,
      textRef: message.contentRef,
    });
  for (const call of message.toolCalls || [])
    blocks.push({ type: "tool_call", call });
  if (message.role !== "user")
    for (const result of message.toolResults || [])
      blocks.push({ type: "tool_result", result });
  for (const image of message.images || [])
    blocks.push({ type: "image", image });
  return blocks;
}

export function buildSessionTurns(messages) {
  const turns = [],
    calls = new Map();
  let turn;
  const begin = (index, message) => {
    turn = {
      key: `turn-${index}`,
      nativeId: message.turnId,
      question: null,
      steps: [],
      final: null,
      injected: [],
      aborted: false,
    };
    turns.push(turn);
  };
  messages.forEach((message, index) => {
    const key = `message-${index}`;
    if (message.injected) {
      if (!turn) begin(index, message);
      turn.injected.push({ ...message, key });
      return;
    }
    if (
      message.turnId &&
      turn?.nativeId &&
      message.turnId !== turn.nativeId &&
      message.role !== "user"
    )
      begin(index, message);
    let questionStarted = false;
    const ensureQuestion = () => {
      if (questionStarted) return;
      if (
        !turn ||
        ((turn.question || turn.steps.length) &&
          (!message.turnId || message.turnId !== turn.nativeId))
      )
        begin(index, message);
      if (!turn.question)
        turn.question = {
          ...message,
          content: "",
          images: [],
          thinking: null,
          blocks: undefined,
          messageIndex: index,
        };
      turn.nativeId = message.turnId;
      questionStarted = true;
    };
    for (const [blockIndex, block] of messageBlocks(message).entries()) {
      if (
        block.type === "text" &&
        message.role === "user" &&
        block.text?.trim()
      ) {
        ensureQuestion();
        (turn.question.contentParts ??= []).push({
          text: block.text,
          reference: block.textRef,
        });
        turn.question.content = [turn.question.content, block.text]
          .filter(Boolean)
          .join("\n");
        if (block.textRef) turn.question.contentRef = block.textRef;
        continue;
      }
      if (block.type === "image" && message.role === "user") {
        ensureQuestion();
        turn.question.images.push(block.image);
        continue;
      }
      if (!turn) begin(index, message);
      const stepKey = `${key}-${blockIndex}`;
      if (block.type === "tool_result") {
        const result = block.result,
          id = result.toolUseId ?? result.callId;
        const output = result.output ?? result.content ?? "",
          reference = result.outputRef || result.contentRef;
        const failed =
          result.isError === true ||
          result.is_error === true ||
          result.status === "failed" ||
          (result.exitCode != null && result.exitCode !== 0);
        const status =
          result.status ||
          (failed ? "failed" : "toolUseId" in result ? "success" : undefined);
        const step = calls.get(id) || {
          key: stepKey,
          kind: "result",
          messageIndex: index,
        };
        if (!calls.has(id)) turn.steps.push(step);
        step.output = [step.output, output].filter(Boolean).join("\n");
        (step.outputParts ??= []).push({ key: stepKey, output, reference });
        step.failed ||= failed;
        step.status = status ?? step.status;
        step.result = { ...result };
        step.exitCode = result.exitCode;
        step.durationMs = result.durationMs;
      } else if (block.type === "tool_call") {
        const call = block.call,
          step = {
            key: stepKey,
            kind: "tool",
            call,
            message: { ts: message.ts },
            messageIndex: index,
          };
        turn.steps.push(step);
        if (call.id ?? call.callId) calls.set(call.id ?? call.callId, step);
      } else if (block.type === "step") {
        (turn.stats ??= []).push(block);
      } else if (block.type === "thinking") {
        turn.steps.push({
          key: stepKey,
          kind: "thinking",
          message: {
            ...message,
            content: "",
            thinking: block.text,
            thinkingRef: block.textRef || block.full,
          },
          messageIndex: index,
        });
      } else if (block.type === "event") {
        turn.steps.push({
          key: stepKey,
          kind: "event",
          block,
          messageIndex: index,
        });
        turn.aborted ||= block.kind === "aborted";
      } else if (block.type === "text" && block.text?.trim()) {
        const markers = new Set(
          (message.toolCalls || []).map((call) => `[Tool: ${call.name}]`),
        );
        const content = block.text
          .split("\n")
          .filter((line) => !markers.has(line.trim()))
          .join("\n")
          .trim();
        if (content)
          turn.steps.push({
            key: stepKey,
            kind: "message",
            message: {
              ...message,
              blocks: undefined,
              content,
              contentRef: block.textRef,
              model: message.model || message.meta?.model,
              toolCalls: null,
              thinking: null,
              images: [],
            },
            messageIndex: index,
          });
      } else if (block.type === "image") {
        const last = turn.steps.at(-1);
        if (last?.kind === "message" && last.message.role === "assistant")
          (last.message.images ??= []).push(block.image);
        else
          turn.steps.push({
            key: stepKey,
            kind: "message",
            message: { role: message.role, content: "", images: [block.image] },
            messageIndex: index,
          });
      }
    }
  });
  for (const entry of turns) {
    const combineRef = (parts) => {
      if (parts.length < 2 || !parts.some((part) => part.reference))
        return null;
      return {
        id: parts
          .map((part, index) => part.reference?.id || `text-${index}`)
          .join("|"),
        parts,
        length:
          parts.reduce(
            (total, part) =>
              total + (part.reference?.length ?? part.text.length),
            0,
          ) +
          parts.length -
          1,
      };
    };
    if (entry.question)
      entry.question.contentRef =
        combineRef(entry.question.contentParts || []) ||
        entry.question.contentRef;
    const lastIndex = entry.steps.findLastIndex(
      (step) => step.kind !== "event",
    );
    const last = entry.steps[lastIndex];
    if (last?.kind === "message" && last.message.role === "assistant") {
      const finals = [];
      let index = lastIndex;
      while (
        index >= 0 &&
        entry.steps[index].kind === "message" &&
        entry.steps[index].message.role === "assistant" &&
        entry.steps[index].messageIndex === last.messageIndex
      )
        finals.unshift(entry.steps[index--]);
      entry.final = {
        ...last.message,
        messageIndex: last.messageIndex,
        content: finals
          .map((step) => step.message.content)
          .filter(Boolean)
          .join("\n\n"),
        images: finals.flatMap((step) => step.message.images || []),
      };
      // A reference belongs to one block, never to concatenated prose.
      if (finals.length > 1) {
        const parts = finals.map((step) => ({
          text: step.message.content,
          reference: step.message.contentRef,
        }));
        entry.final.contentRef = combineRef(parts);
        entry.final.content = parts.map((part) => part.text).join("\n");
      }
      entry.steps.splice(index + 1, finals.length);
    }
  }
  return turns;
}

export function findSessionMatches(turns, query) {
  if (!query) return [];
  const hits = [];
  const add = (turn, part, step, value, messageIndex) => {
    const text = String(value || "").toLowerCase();
    let offset = 0,
      occurrence = 0;
    while ((offset = text.indexOf(query.toLowerCase(), offset)) >= 0) {
      hits.push({
        turnKey: turn.key,
        part,
        stepKey: step?.key,
        offset,
        occurrence: occurrence++,
        messageIndex,
      });
      offset += query.length;
    }
  };
  for (const turn of turns) {
    add(
      turn,
      "question",
      null,
      turn.question?.content,
      turn.question?.messageIndex,
    );
    for (const step of turn.steps)
      add(turn, "step", step, stepText(step), step.messageIndex);
    add(turn, "answer", null, turn.final?.content, turn.final?.messageIndex);
  }
  return hits;
}

export function sessionReaderRows(
  turns,
  {
    filter = "all",
    expandAll,
    overrides = new Map(),
    query = "",
    appId,
    showInjected = false,
  },
) {
  const rows = [];
  for (const [index, turn] of turns.entries()) {
    const steps =
      filter === "changes" ? turn.steps.filter(isChangeStep) : turn.steps;
    if (filter === "changes" && !steps.length) continue;
    const add = (kind, extra = {}) =>
      rows.push({
        key: `${turn.key}:${kind}:${extra.step?.key || ""}`,
        kind,
        turn,
        index,
        ...extra,
      });
    if (index) add("divider");
    if (showInjected && filter === "all")
      for (const message of turn.injected)
        add("injected", { step: { key: message.key }, message });
    if (turn.question) add("question");
    if (filter !== "conversation" && steps.length) {
      const forced = steps.some(
        (step) => query && stepText(step).toLowerCase().includes(query),
      );
      const open =
        forced ||
        (overrides.get(turn.key) ?? (expandAll || !turn.final || turn.aborted));
      const single = steps.length === 1 && !isFailedStep(steps[0]);
      if (filter === "all" && !single)
        add("timeline", {
          open,
          hiddenFailures: Math.max(0, steps.filter(isFailedStep).length - 3),
        });
      const shown =
        filter === "changes" || open || single
          ? steps
          : steps.filter(isFailedStep).slice(0, 3);
      for (const step of mergeProcessSteps(shown, sessionReaderStyle(appId)))
        add(step.kind === "event" ? "event" : "step", { step });
    }
    if (turn.final && filter !== "changes") add("answer");
    if (!turn.final && filter !== "changes") add("unfinished");
  }
  const seen = new Set();
  return rows.map((row) => {
    const agent = ["timeline", "step", "answer", "unfinished"].includes(
      row.kind,
    );
    const first = agent && !seen.has(row.turn.key);
    if (agent) seen.add(row.turn.key);
    return { ...row, agent, first };
  });
}

export function turnText(turn) {
  return [
    turn.question?.content,
    ...turn.steps.map(stepText),
    turn.final?.content,
  ]
    .filter(Boolean)
    .join("\n");
}

export function turnPreview(turn) {
  return (turn.question?.content || turn.final?.content || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}
