import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Copy, Folder, Play } from "lucide-react";
import {
  observeElementOffset,
  observeElementRect,
  useVirtualizer,
} from "@tanstack/react-virtual";
import { ProviderIcon } from "../ui/dashboard/components/ProviderIcon";
import { copy } from "../lib/copy";
import {
  formatTime,
  HighlightedText,
  relativeFrom,
} from "./cli-session-content";
import { SessionMenu } from "./cli-session-controls";
import {
  baseName,
  groupSessions,
  readPreference,
  SESSION_PREFS,
  sessionAppLabel,
  sessionKey,
  sessionTime,
  writePreference,
} from "./cli-sessions-model";

export function SessionList({
  sessions,
  query,
  mode,
  hidden,
  onOpen,
  onCopy,
  showApp = false,
  selectionMode = false,
  selectedKeys = new Set(),
  onSelect,
  onDelete,
  onLaunch,
  terminalAvailable = false,
}) {
  const scrollRef = useRef(null);
  const [expanded, setExpanded] = useState(
    () => new Set(readPreference(SESSION_PREFS.expanded, [])),
  );

  const [sticky, setSticky] = useState(null);
  const legacyCollapsed = useRef(
    readPreference(SESSION_PREFS.expanded, null) === null
      ? readPreference(SESSION_PREFS.collapsed, null)
      : null,
  );
  const migratedGroups = useRef(new Set());
  const groups = useMemo(() => groupSessions(sessions, mode), [sessions, mode]);
  useEffect(() => {
    if (!groups.length || !Array.isArray(legacyCollapsed.current)) return;
    const next = new Set(expanded);
    let changed = false;
    for (const group of groups) {
      if (migratedGroups.current.has(group.key)) continue;
      migratedGroups.current.add(group.key);
      if (!legacyCollapsed.current.includes(`project:${group.key}`)) {
        next.add(group.key);
        changed = true;
      }
    }
    if (changed) {
      setExpanded(next);
      writePreference(SESSION_PREFS.expanded, [...next]);
    }
  }, [groups, expanded]);

  const rows = useMemo(
    () =>
      groups.flatMap((group) => [
        { key: `${mode}:${group.key}`, group },
        ...(mode === "time" || query || expanded.has(group.key)
          ? group.sessions.map((session) => ({
              key: sessionKey(session),
              session,
            }))
          : []),
      ]),
    [groups, mode, query, expanded],
  );
  const virtual = rows.length > 80;
  const height = (row) =>
    row.group
      ? mode === "project"
        ? 36
        : 28
      : 56 +
        (selectionMode
          ? 0
          : Math.max(0, (row.session.matchSnippets?.length || 1) - 1) * 20);
  const virtualizer = useVirtualizer({
    count: virtual ? rows.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => height(rows[index]),
    getItemKey: (index) => rows[index].key,
    overscan: 8,
    useCachedMeasurements: hidden,
    observeElementOffset: (instance, callback) =>
      observeElementOffset(instance, (offset, scrolling) =>
        callback(
          instance.options.useCachedMeasurements
            ? (instance.scrollOffset ?? offset)
            : offset,
          instance.options.useCachedMeasurements ? false : scrolling,
        ),
      ),
    observeElementRect: (instance, callback) =>
      observeElementRect(instance, (rect) => {
        if (rect.width || rect.height) callback(rect);
      }),
  });
  const update = (next) => {
    setExpanded(next);
    writePreference(SESSION_PREFS.expanded, [...next]);
  };
  const groupRow = (group, overlay = false) => {
    const open = mode === "time" || Boolean(query) || expanded.has(group.key);
    return (
      <button
        type="button"
        aria-expanded={mode === "project" ? open : undefined}
        disabled={Boolean(query) || mode === "time"}
        title={group.projectDir}
        onClick={() => {
          const next = new Set(expanded);
          open ? next.delete(group.key) : next.add(group.key);
          update(next);
        }}
        className={`cs-group-row ${mode === "time" ? "cs-time-group" : ""}`}
        style={
          !virtual && mode === "project" && !overlay
            ? { position: "sticky", top: 0, zIndex: 1 }
            : undefined
        }
      >
        {mode === "project" ? (
          <>
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <Folder size={14} />
          </>
        ) : null}
        <span className="shrink-0 font-medium">
          {mode === "project"
            ? group.codexChats ? copy("clisessions.codex_chats") : baseName(group.projectDir) || copy("clisessions.unknown_project")
            : copy(`clisessions.group.${group.key}`)}
        </span>
        {mode === "project" ? (
          <span className="hidden min-w-0 truncate text-xs cs-muted sm:block">
            {group.projectDir}
          </span>
        ) : null}
        <span className="ml-auto shrink-0 text-xs tabular-nums cs-muted">
          {group.sessions.length}
        </span>
      </button>
    );
  };
  const renderRow = (row) => {
    if (row.group) return groupRow(row.group);
    const session = row.session,
      key = sessionKey(session),
      canDelete =
        session.canDelete ??
        (Boolean(session.sourcePath) &&
          !["agy", "mcode", "dsh", "copilot"].includes(session.appId));
    return (
      <div>
        <div className="cs-session-row">
          {selectionMode ? (
            <input
              type="checkbox"
              checked={selectedKeys.has(key)}
              disabled={!canDelete}
              aria-label={copy("clisessions.select_session", {
                title: session.title || session.sessionId,
              })}
              onChange={(event) => onSelect?.(session, event.target.checked)}
            />
          ) : null}
          <button
            type="button"
            data-session-key={key}
            disabled={!session.sourcePath}
            onClick={() =>
              selectionMode
                ? canDelete && onSelect?.(session, !selectedKeys.has(key))
                : onOpen(session)
            }
            className="min-w-0 flex-1 text-left py-1"
          >
            <span className="flex min-w-0 items-center gap-2">
              {showApp ? (
                <ProviderIcon provider={session.appId} size={16} />
              ) : null}
              <span className="cs-row-title">
                <HighlightedText
                  text={session.title || copy("clisessions.untitled")}
                  query={query}
                />
              </span>
            </span>
            <span className={`cs-row-description ${showApp ? "pl-6" : ""}`}>
              {mode === "time" && session.projectDir ? (
                <>
                  <Folder size={13} className="shrink-0 mt-0.5" />
                  <span className="max-w-[30%] truncate">
                    {baseName(session.projectDir)}
                  </span>
                  <span>·</span>
                </>
              ) : null}
              <span className="min-w-0 truncate">
                {session.matchSnippet
                  ? copy("clisessions.body_prefix")
                  : copy("clisessions.last_prefix")}{" "}
                <HighlightedText
                  text={
                    session.matchSnippet ||
                    session.summary ||
                    session.sessionId ||
                    ""
                  }
                  query={query}
                />
              </span>
              {session.archived ||
              /[\\/]archived_sessions[\\/]/.test(session.sourcePath || "") ? (
                <span className="cs-badge">{copy("clisessions.archived")}</span>
              ) : null}
              {selectionMode && !canDelete ? (
                <span className="min-w-0 truncate">
                  {copy(`clisessions.delete_reason.${session.appId}`)}
                </span>
              ) : null}
            </span>
          </button>
          {!selectionMode ? (
            <div className="cs-row-actions">
              <time
                className="cs-row-time cs-muted"
                title={formatTime(sessionTime(session))}
              >
                {relativeFrom(sessionTime(session)) ||
                  formatTime(sessionTime(session))}
              </time>
              <div className="cs-row-action-buttons">
                <button
                  type="button"
                  className="cs-icon"
                  disabled={!session.resumeCommand || !terminalAvailable}
                  aria-label={copy("clisessions.resume")}
                  onClick={() => onLaunch?.(session)}
                >
                  <Play size={15} />
                </button>
                <button
                  type="button"
                  className="cs-icon"
                  disabled={!session.resumeCommand}
                  aria-label={copy("clisessions.copy_resume")}
                  onClick={() => onCopy(session.resumeCommand)}
                >
                  <Copy size={15} />
                </button>
                <SessionMenu
                  items={[
                    {
                      label: copy("clisessions.copy_id"),
                      onClick: () => onCopy(session.sessionId),
                    },
                    {
                      label: copy("clisessions.copy_path"),
                      onClick: () => onCopy(session.sourcePath),
                    },
                    { separator: true },
                    {
                      label: copy("clisessions.select"),
                      disabled: !canDelete,
                      onClick: () => onSelect?.(session, true),
                    },
                    {
                      label: copy("clisessions.delete"),
                      danger: true,
                      disabled: !canDelete || !onDelete,
                      onClick: () => onDelete?.([session]),
                    },
                    ...(!canDelete
                      ? [
                          {
                            label: copy(
                              `clisessions.delete_reason.${session.appId}`,
                            ),
                            disabled: true,
                          },
                        ]
                      : []),
                  ]}
                />
              </div>
            </div>
          ) : null}
        </div>
        {!selectionMode
          ? (session.matchSnippets || []).slice(1, 3).map((snippet, index) => (
              <button
                type="button"
                key={index}
                className="cs-snippet"
                onClick={() => onOpen({ ...session, selectedSnippet: snippet })}
              >
                <HighlightedText text={snippet.text} query={query} />
              </button>
            ))
          : null}
      </div>
    );
  };
  return (
    <div
      hidden={hidden}
      className={`${hidden ? "hidden" : "flex"} relative min-h-0 flex-1 flex-col`}
    >
      {groups.length && mode === "project" ? (
        <div className="flex shrink-0 justify-end px-3 py-1">
          <button
            type="button"
            className="text-xs cs-muted"
            disabled={Boolean(query)}
            onClick={() =>
              update(
                groups.every((group) => expanded.has(group.key))
                  ? new Set()
                  : new Set(groups.map((group) => group.key)),
              )
            }
          >
            {copy(
              groups.every((group) => expanded.has(group.key))
                ? "clisessions.collapse_groups"
                : "clisessions.expand_groups",
            )}
          </button>
        </div>
      ) : null}
      {virtual && mode === "project" && sticky ? (
        <div className="absolute left-0 right-0 top-7 z-10">
          {groupRow(sticky, true)}
        </div>
      ) : null}
      <div
        ref={scrollRef}
        className="cs-list-scroll flex-1"
        onScroll={() => {
          if (!virtual || mode !== "project") return;
          const first = virtualizer.range?.startIndex || 0;
          let index = first;
          while (index >= 0 && !rows[index]?.group) index--;
          setSticky(first > 0 ? rows[index]?.group || null : null);
        }}
      >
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
    </div>
  );
}
