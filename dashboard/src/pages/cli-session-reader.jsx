import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  List,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ProviderIcon } from "../ui/dashboard/components/ProviderIcon";
import { copy } from "../lib/copy";
import { conversationMarkdown } from "../lib/session-export";
import { SessionMenu } from "./cli-session-controls";
import { PathChip } from "./cli-session-media";
import {
  formatTime,
  MessageContent,
  ProcessStep,
  UsageChips,
} from "./cli-session-content";
import { toolCategory, toolPath } from "./cli-session-tools";
import { sessionReaderStyle } from "./cli-session-styles";
import {
  buildSessionTurns,
  findSessionMatches,
  isChangeStep,
  isFailedStep,
  readPreference,
  SESSION_PREFS,
  sessionAppLabel,
  sessionReaderRows,
  stepText,
  turnPreview,
  writePreference,
} from "./cli-sessions-model";

const snippet = (text) =>
  String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*`~|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

export function SessionReader({
  session,
  messages,
  usage,
  error,
  onBack,
  onReload,
  onCopy,
  onLoadFull,
  preview = false,
  initialSearch = "",
  initialMessageIndex,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onLaunch,
  onDelete,
  onSettings,
  terminalAvailable = false,
  streaming = false,
  progress,
}) {
  const titleRef = useRef(null),
    searchRef = useRef(null),
    searchButton = useRef(null),
    scrollRef = useRef(null),
    outlineRef = useRef(null),
    jumpFrame = useRef(null),
    jumping = useRef(false),
    pendingMessage = useRef(initialMessageIndex);
  const [search, setSearch] = useState(initialSearch),
    [findOpen, setFindOpen] = useState(Boolean(initialSearch));
  const query = useDeferredValue(findOpen ? search.trim().toLowerCase() : "");
  const [filter, setFilter] = useState("all"),
    [expandAll, setExpandAll] = useState(
      () => readPreference(SESSION_PREFS.processes, false) === true,
    );
  const [outline, setOutline] = useState(
      () =>
        window.innerWidth >= 1024 &&
        readPreference(SESSION_PREFS.outline, true) === true,
    ),
    [showInjected, setShowInjected] = useState(false),
    [includeThinking, setIncludeThinking] = useState(false);
  const [overrides, setOverrides] = useState(new Map()),
    [activeTurn, setActiveTurn] = useState(null),
    [hitIndex, setHitIndex] = useState(0),
    [atBottom, setAtBottom] = useState(false);
  const [fullBusy, setFullBusy] = useState(false),
    [fullError, setFullError] = useState(false);
  const fullPending = useRef(null);
  const style = sessionReaderStyle(session.appId);
  const turns = useMemo(() => buildSessionTurns(messages ?? []), [messages]);
  const completeQuery = preview ? "" : query;
  const hits = useMemo(
    () => findSessionMatches(turns, completeQuery),
    [turns, completeQuery],
  );
  const effectiveFilter = query ? "all" : filter;
  const rows = useMemo(
    () =>
      sessionReaderRows(turns, {
        filter: effectiveFilter,
        expandAll,
        overrides,
        query: completeQuery,
        appId: session.appId,
        showInjected,
      }),
    [
      turns,
      effectiveFilter,
      expandAll,
      overrides,
      completeQuery,
      session.appId,
      showInjected,
    ],
  );
  const visibleTurns = useMemo(
    () =>
      turns.filter(
        (turn) =>
          effectiveFilter !== "changes" || turn.steps.some(isChangeStep),
      ),
    [turns, effectiveFilter],
  );
  const virtual = rows.length > 60;
  const virtualizer = useVirtualizer({
    count: virtual ? rows.length : 0,
    getScrollElement: () => scrollRef.current,
    getItemKey: (index) => rows[index].key,
    estimateSize: (index) =>
      ({
        question: 110,
        answer: 180,
        step: 40,
        timeline: 36,
        event: 32,
        divider: 40,
        unfinished: 28,
      })[rows[index]?.kind] || 40,
    overscan: 8,
  });
  const jumpTo = useCallback(
    (key, part = "question", hit = null) => {
      let index = rows.findIndex((row) => {
        return (
          row.turn.key === key &&
          (hit?.stepKey
            ? row.step?.key === hit.stepKey ||
              row.step?.children?.some((child) => child.key === hit.stepKey)
            : row.kind === (part === "answer" ? "answer" : "question"))
        );
      });
      if (index < 0)
        index = rows.findIndex((row) => {
          return row.turn.key === key;
        });
      if (index < 0) return;
      cancelAnimationFrame(jumpFrame.current);
      jumping.current = true;
      setActiveTurn(key);
      if (virtual) virtualizer.scrollToIndex(index, { align: "start" });
      let attempts = 0;
      const locate = () => {
        const root = scrollRef.current;
        const row = root?.querySelector(
          `[data-reader-row="${rows[index].key}"]`,
        );
        const scope = hit?.stepKey
          ? row?.querySelector(`[data-step-key="${hit.stepKey}"]`) || row
          : row;
        const all = hit
          ? [...(scope?.querySelectorAll("[data-session-hit]") || [])]
          : [];
        const marks = all.filter((mark) => !mark.closest("summary"));
        const mark =
          marks[
            Math.min(hit?.occurrence || 0, Math.max(0, marks.length - 1))
          ] || all[0];
        const target = mark || row;
        if (target && (!hit || mark || attempts >= 15)) {
          root
            .querySelectorAll("[data-active-hit]")
            .forEach((node) => node.removeAttribute("data-active-hit"));
          if (mark) mark.dataset.activeHit = "true";
          let parent = target.parentElement;
          while (parent && parent !== root) {
            if (
              /(auto|scroll)/.test(getComputedStyle(parent).overflowY) &&
              parent.scrollHeight > parent.clientHeight
            )
              parent.scrollTop +=
                target.getBoundingClientRect().top -
                parent.getBoundingClientRect().top -
                parent.clientHeight / 3;
            parent = parent.parentElement;
          }
          root.scrollTop +=
            target.getBoundingClientRect().top -
            root.getBoundingClientRect().top -
            (hit ? 64 : 16);
        }
        if (++attempts < 18) jumpFrame.current = requestAnimationFrame(locate);
        else jumping.current = false;
      };
      jumpFrame.current = requestAnimationFrame(locate);
    },
    [rows, virtual, virtualizer],
  );
  useEffect(() => () => cancelAnimationFrame(jumpFrame.current), []);
  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const cancel = () => {
      jumping.current = false;
      cancelAnimationFrame(jumpFrame.current);
    };
    root.addEventListener("wheel", cancel, { passive: true });
    root.addEventListener("touchstart", cancel, { passive: true });
    return () => {
      root.removeEventListener("wheel", cancel);
      root.removeEventListener("touchstart", cancel);
    };
  }, []);
  useEffect(() => {
    const pane = outlineRef.current,
      current = pane?.querySelector(`[data-outline-turn="${activeTurn}"]`);
    if (!pane || !current) return;
    const top = current.offsetTop - pane.offsetTop,
      bottom = top + current.offsetHeight;
    if (top < pane.scrollTop) pane.scrollTop = top;
    else if (bottom > pane.scrollTop + pane.clientHeight)
      pane.scrollTop = bottom - pane.clientHeight;
  }, [activeTurn, outline]);
  const requestFull = useCallback(async () => {
    if (streaming) return null;
    if (fullPending.current) return fullPending.current;
    setFullBusy(true);
    setFullError(false);
    const task = (async () => {
      try {
        return onLoadFull ? await onLoadFull() : messages;
      } catch {
        setFullError(true);
        return null;
      } finally {
        setFullBusy(false);
        fullPending.current = null;
      }
    })();
    fullPending.current = task;
    return task;
  }, [streaming, onLoadFull, messages]);
  useEffect(() => {
    if (query && preview && !streaming && !fullBusy && !fullError)
      void requestFull();
  }, [query, preview, streaming, fullBusy, fullError, requestFull]);
  useEffect(() => {
    setHitIndex(0);
    if (hits.length) {
      const initial = pendingMessage.current;
      const index =
        initial == null
          ? 0
          : Math.max(
              0,
              hits.findIndex((hit) => hit.messageIndex === initial),
            );
      pendingMessage.current = undefined;
      setHitIndex(index);
      jumpTo(hits[index].turnKey, hits[index].part, hits[index]);
    }
  }, [hits, jumpTo]);
  const stepHit = (direction) => {
    if (!hits.length) return;
    const index = (hitIndex + direction + hits.length) % hits.length;
    setHitIndex(index);
    jumpTo(hits[index].turnKey, hits[index].part, hits[index]);
  };
  const openFind = () => {
    setFindOpen(true);
    if (searchRef.current) searchRef.current.focus();
    else requestAnimationFrame(() => searchRef.current?.focus());
  };
  const closeFind = () => {
    setFindOpen(false);
    setSearch("");
    searchButton.current?.focus();
  };
  useEffect(() => {
    const handler = (event) => {
      if (event.defaultPrevented || document.querySelector('[role="dialog"]'))
        return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        openFind();
        return;
      }
      if (event.key === "Escape") {
        if (findOpen) closeFind();
        else if (outline && window.innerWidth < 1024) setOutline(false);
        else onBack();
        return;
      }
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.target?.closest(
          "input,textarea,[contenteditable=true],[role=menu]",
        )
      )
        return;
      if (["j", "k"].includes(event.key)) {
        const current = Math.max(
          0,
          visibleTurns.findIndex((turn) => turn.key === activeTurn),
        );
        const next = visibleTurns[current + (event.key === "j" ? 1 : -1)];
        if (next) {
          event.preventDefault();
          jumpTo(next.key);
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });
  const markdown = async (turnKey) => {
    const full = await requestFull();
    if (!full) return null;
    const all = buildSessionTurns(full);
    return conversationMarkdown(
      session,
      turnKey ? all.filter((turn) => turn.key === turnKey) : all,
      { includeThinking, formatTime },
    );
  };
  const exportMarkdown = async () => {
    const text = await markdown();
    if (text == null) return;
    const url = URL.createObjectURL(
      new Blob([text], { type: "text/markdown;charset=utf-8" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${(session.title || session.sessionId).replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80)}.md`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const toggleOutline = () => {
    setOutline(!outline);
    writePreference(SESSION_PREFS.outline, !outline);
  };
  const timeline = (row) => {
    const steps = row.turn.steps;
    const workCount =
      steps.filter((step) => ["tool", "result"].includes(step.kind)).length ||
      steps.length;
    const commands = steps.filter(
      (step) => toolCategory(step.call) === "command",
    ).length;
    const files = new Set(
      steps
        .filter(isChangeStep)
        .flatMap(
          (step) =>
            step.call?.patch?.files?.map((file) => file.path) || [
              toolPath(step.call),
            ],
        )
        .filter(Boolean),
    ).size;
    const failures = steps.filter(isFailedStep).length,
      duration = steps.reduce((total, step) => {
        return total + (step.durationMs || 0);
      }, 0);
    return (
      <div className="cs-timeline">
        <button
          type="button"
          aria-expanded={row.open}
          onClick={() =>
            setOverrides((current) =>
              new Map(current).set(row.turn.key, !row.open),
            )
          }
        >
          <span className="flex min-w-0 items-center gap-2">
            <ChevronRight
              size={14}
              className={row.open ? "rotate-90 shrink-0" : "shrink-0"}
            />
            <span className="truncate">
              {copy("clisessions.process", { count: workCount })}
              {commands
                ? ` · ${copy("clisessions.process_commands", { count: commands })}`
                : ""}
              {files
                ? ` · ${copy("clisessions.process_files", { count: files })}`
                : ""}
              {failures ? (
                <span className="cs-danger-text">
                  <span aria-hidden="true"> · </span>
                  <span>
                    {copy("clisessions.process_failed", { count: failures })}
                  </span>
                </span>
              ) : null}
              {duration ? ` · ${(duration / 1000).toFixed(1)}s` : ""}
              {row.hiddenFailures
                ? ` · ${copy("clisessions.more_failures", { count: row.hiddenFailures })}`
                : ""}
            </span>
          </span>
        </button>
        <button
          type="button"
          className="cs-icon"
          aria-label={copy("clisessions.copy_turn")}
          disabled={streaming || fullBusy}
          onClick={() => {
            void markdown(row.turn.key).then((text) => {
              if (text != null) onCopy(text);
            });
          }}
        >
          <Copy size={13} />
        </button>
      </div>
    );
  };
  const renderRow = (row) => {
    let content;
    if (row.kind === "divider") {
      content = <div className="cs-turn-divider" />;
    } else if (row.kind === "question") {
      content = (
        <MessageContent
          message={row.turn.question}
          query={query}
          onCopy={onCopy}
        />
      );
    } else if (row.kind === "answer") {
      content = (
        <MessageContent
          message={row.turn.final}
          query={query}
          onCopy={onCopy}
          hideHeader
        />
      );
    } else if (row.kind === "timeline") {
      content = timeline(row);
    } else if (row.kind === "step") {
      content = (
        <div data-step-key={row.step.key}>
          <ProcessStep
            step={row.step}
            query={query}
            onCopy={onCopy}
            projectDir={session.projectDir}
          />
        </div>
      );
    } else if (row.kind === "event") {
      content = (
        <div className="my-2 text-xs cs-muted">
          {copy(`clisessions.event.${row.step.block.kind}`)}
          {row.step.block.text ? ` · ${row.step.block.text}` : ""}
        </div>
      );
    } else if (row.kind === "injected") {
      content = (
        <details className="my-2 text-xs cs-muted">
          <summary>{copy("clisessions.injected")}</summary>
          <MessageContent
            message={row.message}
            query={query}
            onCopy={onCopy}
            compact
          />
        </details>
      );
    } else if (row.kind === "unfinished") {
      content = (
        <p className="py-1 text-xs cs-muted">
          {copy(
            row.turn.aborted
              ? "clisessions.event.aborted"
              : "clisessions.no_final",
          )}
        </p>
      );
    }
    return (
      <div
        data-reader-row={row.key}
        data-turn-key={row.turn.key}
        data-turn-part={
          row.kind === "answer"
            ? "answer"
            : row.kind === "question"
              ? "question"
              : undefined
        }
        className="cs-reader-row"
      >
        <div className={row.agent ? "cs-agent-row" : ""}>
          {row.first ? (
            <>
              <span className="cs-agent-avatar">
                <ProviderIcon provider={session.appId} size={18} />
              </span>
              <div className="cs-agent-header">
                <span className="sr-only">
                  {copy("clisessions.role.assistant")}
                </span>
                <span>{sessionAppLabel(session.appId)}</span>
                <span className="tabular-nums">
                  {row.turn.final?.ts
                    ? new Date(row.turn.final.ts).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : ""}
                </span>
                <span className="truncate">{row.turn.final?.model || ""}</span>
              </div>
            </>
          ) : null}
          {content}
        </div>
      </div>
    );
  };
  const available = Boolean(messages?.length) && !error && !streaming;
  const renderPlaceholder = () => {
    if (messages === null) {
      return <p className="cs-muted">{copy("clisessions.loading")}</p>;
    }
    if (!rows.length && !error) {
      return (
        <p className="cs-muted">
          {copy(
            streaming
              ? "clisessions.loading"
              : effectiveFilter === "changes"
                ? "clisessions.no_changes"
                : "clisessions.empty_transcript",
          )}
        </p>
      );
    }
    return null;
  };
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-reader-style={session.appId}
      style={{ "--reader-accent": `var(--cs-${style.accent})` }}
    >
      <header className="cs-reader-header">
        <button
          type="button"
          className="cs-icon"
          aria-label={copy("clisessions.back")}
          onClick={onBack}
        >
          <ArrowLeft size={16} />
        </button>
        <ProviderIcon provider={session.appId} size={16} />
        <h1
          ref={titleRef}
          tabIndex={-1}
          className="min-w-0 flex-1 truncate text-sm font-semibold outline-none"
        >
          {session.title || copy("clisessions.untitled")}
        </h1>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            className="cs-icon"
            disabled={!hasPrev}
            aria-label={copy("clisessions.previous_session")}
            onClick={onPrev}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="cs-icon"
            disabled={!hasNext}
            aria-label={copy("clisessions.next_session")}
            onClick={onNext}
          >
            <ChevronRight size={16} />
          </button>
        </div>
        <button
          type="button"
          className="cs-button cs-primary"
          disabled={!session.resumeCommand}
          onClick={() =>
            terminalAvailable
              ? onLaunch?.(session)
              : onCopy(session.resumeCommand)
          }
        >
          <Play size={14} />
          {copy(
            terminalAvailable
              ? "clisessions.resume"
              : "clisessions.copy_resume",
          )}
        </button>
        <SessionMenu
          items={[
            {
              label: copy("clisessions.copy_markdown"),
              disabled: !available || fullBusy,
              onClick: () => {
                void markdown().then((text) => {
                  if (text != null) onCopy(text);
                });
              },
            },
            {
              label: copy("clisessions.export"),
              disabled: !available || fullBusy,
              onClick: () => void exportMarkdown(),
            },
            {
              label: copy("clisessions.include_thinking"),
              checked: includeThinking,
              onClick: () => setIncludeThinking(!includeThinking),
            },
            { separator: true },
            {
              label: copy("clisessions.copy_resume"),
              disabled: !session.resumeCommand,
              onClick: () => onCopy(session.resumeCommand),
            },
            {
              label: copy("clisessions.copy_cd_resume"),
              disabled: !session.resumeCommand || !session.projectDir,
              onClick: () =>
                onCopy(
                  `cd '${session.projectDir.replaceAll("'", "'\\''")}' && ${session.resumeCommand}`,
                ),
            },
            {
              label: copy("clisessions.copy_id"),
              onClick: () => onCopy(session.sessionId),
            },
            {
              label: copy("clisessions.copy_path"),
              onClick: () => onCopy(session.sourcePath),
            },
            {
              label: copy("clisessions.terminal_settings"),
              onClick: onSettings,
            },
            { label: copy("clisessions.reload"), onClick: onReload },
            { separator: true },
            {
              label: copy("clisessions.delete"),
              danger: true,
              disabled:
                !onDelete ||
                session.canDelete === false ||
                ["agy", "mcode", "dsh", "copilot"].includes(session.appId),
              onClick: () => onDelete?.([session]),
            },
          ]}
        />
      </header>
      <div className="cs-reader-toolbar shrink-0">
        <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-48">
            {session.projectDir ? (
              <PathChip path={session.projectDir} projectRelative={false} />
            ) : (
              <span className="cs-muted">
                {copy("clisessions.unknown_project")}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <div className="cs-segments">
              {["all", "conversation", "changes"].map((value) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={effectiveFilter === value}
                  onClick={() => {
                    setSearch("");
                    setFilter(value);
                  }}
                >
                  {copy(`clisessions.filter.${value}`)}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="cs-icon"
              aria-label={copy("clisessions.outline")}
              aria-pressed={outline}
              onClick={toggleOutline}
            >
              <List size={16} />
            </button>
            <SessionMenu
              label={copy("clisessions.reader_settings")}
              items={[
                {
                  label: copy(
                    expandAll
                      ? "clisessions.collapse_processes"
                      : "clisessions.expand_processes",
                  ),
                  checked: expandAll,
                  onClick: () => {
                    setExpandAll(!expandAll);
                    setOverrides(new Map());
                    writePreference(SESSION_PREFS.processes, !expandAll);
                  },
                },
                {
                  label: copy("clisessions.show_injected"),
                  checked: showInjected,
                  onClick: () => setShowInjected(!showInjected),
                },
              ]}
            >
              <SlidersHorizontal size={16} />
            </SessionMenu>
            <button
              type="button"
              className="cs-icon"
              aria-label={copy("clisessions.export")}
              disabled={!available || fullBusy}
              onClick={() => void exportMarkdown()}
            >
              <Download size={16} />
            </button>
            {!findOpen ? (
              <button
                type="button"
                ref={searchButton}
                className="cs-icon"
                aria-label={copy("clisessions.find")}
                onClick={openFind}
              >
                <Search size={16} />
              </button>
            ) : null}
          </div>
          {findOpen ? (
            <div role="search" className="flex min-w-0 items-center gap-0.5">
              <input
                ref={searchRef}
                className="cs-search max-w-[180px]"
                aria-label={copy("clisessions.find")}
                placeholder={copy("clisessions.find")}
                value={search}
                onChange={(event) => {
                  setFullError(false);
                  setSearch(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    stepHit(event.shiftKey ? -1 : 1);
                  }
                }}
              />
              <span
                role="status"
                className="px-1 text-xs tabular-nums cs-muted"
              >
                {preview && query
                  ? copy(
                      fullError
                        ? "clisessions.content_retry"
                        : "clisessions.loading",
                    )
                  : copy("clisessions.find_count", {
                      current: hits.length
                        ? Math.min(hitIndex + 1, hits.length)
                        : 0,
                      count: hits.length,
                    })}
              </span>
              <button
                type="button"
                className="cs-icon"
                aria-label={copy("clisessions.find_previous")}
                disabled={!hits.length}
                onClick={() => stepHit(-1)}
              >
                <ArrowUp size={15} />
              </button>
              <button
                type="button"
                className="cs-icon"
                aria-label={copy("clisessions.find_next")}
                disabled={!hits.length}
                onClick={() => stepHit(1)}
              >
                <ArrowDown size={15} />
              </button>
              <button
                type="button"
                className="cs-icon"
                aria-label={copy("clisessions.find_clear")}
                onClick={closeFind}
              >
                <X size={15} />
              </button>
            </div>
          ) : null}
        </div>
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs cs-muted">
          <span>
            {formatTime(session.createdAt)}
            {session.lastActiveAt && session.lastActiveAt !== session.createdAt
              ? ` – ${formatTime(session.lastActiveAt)}`
              : ""}
          </span>
          {!error && messages !== null ? (
            <span>
              {copy("clisessions.turn_count", { count: turns.length })}
            </span>
          ) : null}
          {streaming ? (
            <span role="status">
              {copy("clisessions.stream_progress", {
                loaded: messages?.length || 0,
                total: progress?.total || 0,
              })}
            </span>
          ) : null}
          <UsageChips usage={usage} />
        </div>
        {fullError ? (
          <div
            role="alert"
            className="mt-2 flex items-center gap-2 text-xs cs-danger-text"
          >
            {copy("clisessions.content_failed")}
            <button
              type="button"
              className="cs-button"
              onClick={() => void requestFull()}
            >
              {copy("clisessions.content_retry")}
            </button>
            <button type="button" className="cs-button" onClick={onReload}>
              {copy("clisessions.reload")}
            </button>
          </div>
        ) : null}
      </div>
      <div className="relative flex min-h-0 flex-1">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            ref={scrollRef}
            className="cs-reader-scroll overflow-y-auto"
            onScroll={(event) => {
              const root = event.currentTarget;
              setAtBottom(
                root.scrollTop + root.clientHeight >= root.scrollHeight - 24,
              );
              if (!jumping.current) {
                const top = root.getBoundingClientRect().top + 80;
                const row = [...root.querySelectorAll("[data-turn-key]")].find(
                  (node) => node.getBoundingClientRect().bottom > top,
                );
                if (row) setActiveTurn(row.dataset.turnKey);
              }
            }}
          >
            {error ? (
              <div role="alert" className="mx-auto max-w-xl py-6">
                <p className="font-medium">{copy("clisessions.read_failed")}</p>
                <p className="mt-2 cs-muted">
                  {copy("clisessions.read_failed_hint")}
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    className="cs-button cs-primary"
                    onClick={onReload}
                  >
                    {copy("clisessions.reload")}
                  </button>
                  <button type="button" className="cs-button" onClick={onBack}>
                    {copy("clisessions.back")}
                  </button>
                </div>
                <details className="mt-2 cs-muted">
                  <summary>{copy("clisessions.error_details")}</summary>
                  <pre className="whitespace-pre-wrap break-words">{error}</pre>
                </details>
              </div>
            ) : null}
            {renderPlaceholder()}
            {virtual ? (
              <div
                className="relative w-full"
                style={{ height: virtualizer.getTotalSize() }}
              >
                {virtualizer.getVirtualItems().map((item) => (
                  <div
                    key={item.key}
                    data-index={item.index}
                    ref={virtualizer.measureElement}
                    className="absolute left-0 top-0 w-full"
                    style={{ transform: `translateY(${item.start}px)` }}
                  >
                    {renderRow(rows[item.index])}
                  </div>
                ))}
              </div>
            ) : (
              rows.map((row) => (
                <React.Fragment key={row.key}>{renderRow(row)}</React.Fragment>
              ))
            )}
          </div>
          {!atBottom && Boolean(rows[7]) && !error ? (
            <button
              type="button"
              className="cs-button absolute bottom-4 right-6 shadow-md"
              onClick={() => {
                if (virtual)
                  virtualizer.scrollToIndex(rows.length - 1, { align: "end" });
                else
                  scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
              }}
            >
              {copy("clisessions.latest")}
              <ArrowDown size={14} />
            </button>
          ) : null}
        </div>
        {outline && turns.length && !error ? (
          <nav className="cs-outline" aria-label={copy("clisessions.outline")}>
            <div className="flex h-9 shrink-0 items-center justify-between px-4 text-xs cs-muted">
              <span>
                {copy("clisessions.outline")} · {visibleTurns.length}
              </span>
              <button
                type="button"
                className="cs-icon lg:hidden"
                aria-label={copy("clisessions.close_outline")}
                onClick={() => setOutline(false)}
              >
                <X size={14} />
              </button>
            </div>
            <div ref={outlineRef} className="cs-outline-scroll">
              {visibleTurns.map((turn) => (
                <div
                  key={turn.key}
                  data-outline-turn={turn.key}
                  data-active={
                    activeTurn === turn.key ||
                    (activeTurn === null && visibleTurns[0] === turn)
                  }
                  className="cs-outline-entry"
                >
                  {turn.question ? (
                    <button
                      type="button"
                      className="cs-outline-question text-xs"
                      aria-current={
                        activeTurn === turn.key ? "location" : undefined
                      }
                      onClick={() => {
                        jumpTo(turn.key);
                        if (window.innerWidth < 1024) setOutline(false);
                      }}
                    >
                      <span className="line-clamp-2 break-words">
                        {turns.indexOf(turn) + 1} {turnPreview(turn)}
                      </span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="cs-outline-answer"
                    aria-label={copy("clisessions.jump_answer", {
                      count: turns.indexOf(turn) + 1,
                    })}
                    onClick={() => {
                      jumpTo(turn.key, "answer");
                      if (window.innerWidth < 1024) setOutline(false);
                    }}
                  >
                    <ProviderIcon provider={session.appId} size={15} />
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 break-words">
                        {snippet(turn.final?.content) ||
                          copy("clisessions.no_final")}
                      </span>
                      {turn.steps.length ? (
                        <span className="cs-muted">
                          {copy("clisessions.process", {
                            count: turn.steps.length,
                          })}
                        </span>
                      ) : null}
                      {turn.steps.some(isFailedStep) || turn.aborted ? (
                        <span className="cs-danger-text">
                          {" "}
                          ·{" "}
                          {copy("clisessions.process_failed", {
                            count: turn.steps.filter(isFailedStep).length,
                          })}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </div>
              ))}
            </div>
          </nav>
        ) : null}
      </div>
    </div>
  );
}
