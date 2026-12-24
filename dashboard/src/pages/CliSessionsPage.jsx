import {
  SessionSearchControls,
  useSessionContentSearch,
} from "./cli-session-search";
import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CheckSquare,
  History,
  LayoutGrid,
  RefreshCw,
  Search,
} from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { copy } from "../lib/copy";
import { Select } from "../ui/components";
import { ProviderIcon } from "../ui/dashboard/components/ProviderIcon";
import { sessionRequest, streamSession } from "../lib/cli-sessions-api";
import { LocalOnlyNotice } from "../components/LocalOnlyNotice.jsx";
import { isLocalDashboardHost } from "../lib/host-mode";
import { isMockEnabled } from "../lib/mock-data";
import { SessionList } from "./cli-session-list";
import { SessionReader } from "./cli-session-reader";
import {
  SessionActionsContext,
  SessionContentContext,
} from "./cli-session-lazy";
import { SessionDialog, SessionMenu } from "./cli-session-controls";
import {
  filterSessions,
  groupSessions,
  readPreference,
  SESSION_PREFS,
  sessionAppLabel,
  sessionKey,
  writePreference,
} from "./cli-sessions-model";
import "./cli-sessions.css";

const IS_LOCAL_HOST = isLocalDashboardHost();
async function readApi(url, signal) {
  const response = await fetch(url, { cache: "no-store", signal }),
    data = await response.json();
  if (response.ok === false || !data?.ok)
    throw new Error(data?.error || copy("clisessions.load_failed"));
  return data;
}
const canDelete = (session) =>
  session.canDelete ??
  (Boolean(session.sourcePath) &&
    !["agy", "mcode", "dsh", "copilot"].includes(session.appId) &&
    !(session.appId === "openclaw" && session.sourcePath.startsWith("sqlite:")));
const identity = (session) => ({
  app: session.appId,
  sessionId: session.sessionId,
  sourcePath: session.sourcePath,
});
function nativeOperationMessage(message) {
  const key = /AGY_DELETE_BUSY|NATIVE_LOCK_BUSY/.test(message) ? "busy" : /AGY_DELETE_CHANGED|RECOVERY_CHANGED/.test(message) ? "changed" : /RECOVERY_CONFLICT/.test(message) ? "conflict" : /UNKNOWN_INDEX|UNKNOWN_SCHEMA|AGY_DELETE_IDENTITY/.test(message) ? "schema" : /PATH_CHANGED|RECOVERY_INVALID/.test(message) ? "scope" : /AGY_DELETE_LIMIT/.test(message) ? "limit" : /RECOVERY_REQUIRED/.test(message) ? "pending" : /NATIVE_LOCK_|PLATFORM_UNVERIFIED/.test(message) ? "unavailable" : null;
  return key ? copy(`clisessions.agy_error.${key}`) : message;
}

function LocalCliSessionsPage() {
  const location = useLocation(),
    navigate = useNavigate(),
    routeParams = new URLSearchParams(location.search);
  const [operationAvailable, setOperationAvailable] = useState(false);
  const [apps, setApps] = useState(null),
    [sessions, setSessions] = useState(null),
    [search, setSearch] = useState("");
  const query = useDeferredValue(search.trim().toLowerCase());
  const [archive, setArchive] = useState("all");
  const [mode, setMode] = useState(() =>
    readPreference(SESSION_PREFS.group, "project") === "time"
      ? "time"
      : "project",
  );
  const [messages, setMessages] = useState(null),
    [usage, setUsage] = useState(null),
    [revision, setRevision] = useState(null),
    [preview, setPreview] = useState(false),
    [streaming, setStreaming] = useState(false),
    [progress, setProgress] = useState(null);
  const [loading, setLoading] = useState(false),
    [listError, setListError] = useState(null),
    [readError, setReadError] = useState(null),
    [notice, setNotice] = useState(null);
  const [selectionMode, setSelectionMode] = useState(false),
    [selectedKeys, setSelectedKeys] = useState(new Set());
  const [sourcesOpen, setSourcesOpen] = useState(false),
    [settingsOpen, setSettingsOpen] = useState(false),
    [settings, setSettings] = useState(null),
    [operationBusy, setOperationBusy] = useState(false),
    [operationError, setOperationError] = useState(null),
    [deletion, setDeletion] = useState(null);
  const fullRequest = useRef(null),
    sessionsController = useRef(null),
    transcriptController = useRef(null),
    opener = useRef(null);
  const operationPending = useRef(false), recoveryController = useRef(null);
  const [recoveries, setRecoveries] = useState([]), [recoveryError, setRecoveryError] = useState(null), [recoveryLoading, setRecoveryLoading] = useState(false);
  const availableApps = useMemo(
    () => (apps ?? []).filter((app) => app.available),
    [apps],
  );
  const requestedApp = routeParams.get("app"),
    defaultApp =
      availableApps.find((app) => app.id === "claude")?.id ??
      availableApps[0]?.id ??
      "claude";
  const activeApp =
    requestedApp === "all" ||
    availableApps.some((app) => app.id === requestedApp)
      ? requestedApp
      : defaultApp;
  const contentSearch = useSessionContentSearch(query, activeApp);
  const loadRecovery = useCallback(async () => {
    recoveryController.current?.abort();
    const controller = new AbortController(); recoveryController.current = controller;
    setRecoveryLoading(true);
    try {
      const data = await sessionRequest("/recovery", undefined, "GET", controller.signal);
      if (!controller.signal.aborted) { setRecoveries(data.records || []); setRecoveryError(null); }
    } catch (error) { if (!controller.signal.aborted) setRecoveryError(nativeOperationMessage(error.message)); }
    finally { if (!controller.signal.aborted) setRecoveryLoading(false); }
  }, []);
  useEffect(() => {
    if (operationAvailable && ["agy", "all"].includes(activeApp)) void loadRecovery();
    return () => recoveryController.current?.abort();
  }, [operationAvailable, activeApp, loadRecovery]);
  const selectedId = routeParams.get("session"),
    selectedApp = routeParams.get("sessionApp") || activeApp;
  const selected =
    sessions?.find(
      (session) =>
        session.appId === selectedApp && session.sessionId === selectedId,
    ) ?? null;
  const scoped = useMemo(
    () =>
      (sessions || []).filter(
        (session) => (activeApp === "all" || session.appId === activeApp) &&
          (activeApp !== "codex" || archive === "all" || Boolean(session.archived) === (archive === "archived")),
      ),
    [sessions, activeApp, archive],
  );
  const filtered = useMemo(() => {
    const matches = new Map(
      filterSessions(scoped, query).map((row) => [sessionKey(row), row]),
    );
    for (const hit of contentSearch.hits || []) {
      const row = scoped.find(
        (value) =>
          value.appId === hit.appId && value.sourcePath === hit.sourcePath,
      );
      if (row)
        matches.set(sessionKey(row), {
          ...row,
          matchSnippet: hit.snippet,
          matchSnippets: hit.snippets || [
            { text: hit.snippet, messageIndex: hit.messageIndex },
          ],
          searchRevision: hit.revision,
        });
    }
    return filterSessions([...matches.values()], "");
  }, [scoped, query, contentSearch.hits]);
  const listLocation = () => {
    const params = new URLSearchParams(location.search);
    params.delete("session");
    params.delete("sessionApp");
    return {
      pathname: location.pathname,
      search: params.toString(),
      hash: location.hash,
    };
  };
  useEffect(() => {
    const controller = new AbortController();
    readApi("/api/cli-sessions", controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setApps(data.apps || []);
          setOperationAvailable(data.schemaVersion === 2);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setApps([]);
          setListError(error.message);
        }
      });
    sessionRequest("/settings")
      .then(setSettings)
      .catch(() => {});
    return () => controller.abort();
  }, []);
  const loadSessions = useCallback(async () => {
    sessionsController.current?.abort();
    const controller = new AbortController();
    sessionsController.current = controller;
    setLoading(true);
    const partial = [];
    const responses = await Promise.allSettled(
      availableApps.map(async (app) => {
        const data = await readApi(
          `/api/cli-sessions/list?app=${encodeURIComponent(app.id)}`,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          partial.push(...(data.sessions || []));
          setSessions([...partial]);
        }
        return data;
      }),
    );
    if (controller.signal.aborted) return;
    const rows = [],
      errors = [];
    responses.forEach((response, index) =>
      response.status === "fulfilled"
        ? (rows.push(...(response.value.sessions || [])),
          errors.push(
            ...(response.value.errors || []).map(
              (error) => `${sessionAppLabel(error.app)}: ${error.error}`,
            ),
          ))
        : errors.push(
            `${sessionAppLabel(availableApps[index].id)}: ${response.reason.message}`,
          ),
    );
    setSessions(rows);
    setListError(errors.length ? errors.join("\n") : null);
    setLoading(false);
  }, [availableApps]);
  useEffect(() => {
    if (apps !== null) void loadSessions();
    return () => sessionsController.current?.abort();
  }, [apps, loadSessions]);
  useEffect(() => () => transcriptController.current?.abort(), []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 2500);
    return () => clearTimeout(timer);
  }, [notice]);
  const handleCopy = useCallback(async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(copy("clisessions.copied"));
    } catch {
      setNotice(copy("clisessions.copy_failed"));
    }
  }, []);
  const loadTranscript = useCallback(async (session) => {
    transcriptController.current?.abort();
    const controller = new AbortController();
    transcriptController.current = controller;
    controller.sessionKey = sessionKey(session);
    combined.current.clear();
    setMessages(null);
    setUsage(null);
    setRevision(null);
    setPreview(false);
    setStreaming(true);
    setProgress(null);
    fullRequest.current = null;
    setReadError(null);
    const params = new URLSearchParams({
      app: session.appId,
      path: session.sourcePath,
    });
    try {
      let started = false;
      try {
        const streamed = await streamSession(
          params,
          controller.signal,
          (chunk) => {
            if (
              controller.signal.aborted ||
              transcriptController.current !== controller
            )
              return;
            if (chunk.type === "header") {
              started = true;
              setMessages([]);
              setRevision(chunk.revision);
              setPreview(true);
              setUsage(chunk.usage || null);
              setProgress({ total: chunk.total });
            } else if (chunk.type === "messages")
              setMessages((current) => [...(current || []), ...chunk.messages]);
            else if (chunk.type === "done") setStreaming(false);
          },
        );
        if (streamed) return;
      } catch (error) {
        if (started || controller.signal.aborted) throw error;
      }
      const data = await readApi(
        `/api/cli-sessions/read?${new URLSearchParams({ ...Object.fromEntries(params), preview: "1", format: "blocks" })}`,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setMessages(data.messages || []);
      setUsage(data.usage || null);
      setRevision(data.revision || null);
      setPreview(data.preview === true);
      setStreaming(false);
    } catch (error) {
      if (!controller.signal.aborted) {
        setMessages((current) => current || []);
        setReadError(error.message);
        setStreaming(false);
      }
    }
  }, []);
  useEffect(() => {
    if (selected) void loadTranscript(selected);
    else {
      transcriptController.current?.abort();
      setMessages(null);
      setUsage(null);
      setReadError(null);
      const frame = requestAnimationFrame(() => {
        if (opener.current?.isConnected)
          opener.current.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(frame);
    }
    return () => transcriptController.current?.abort();
  }, [selected, loadTranscript]);
  const combined = useRef(new Map());
  const readContent = useCallback(
    async (reference, offset) => {
      if (
        !selected ||
        !revision ||
        transcriptController.current?.sessionKey !== sessionKey(selected)
      )
        throw new Error("Session content is unavailable");
      const signal = transcriptController.current.signal;
      if (reference.parts) {
        const key = `${revision}:${reference.id}`;
        if (!combined.current.has(key))
          combined.current.set(
            key,
            (async () => {
              const parts = [];
              for (const part of reference.parts) {
                if (!part.reference) {
                  parts.push(part.text);
                  continue;
                }
                let text = "";
                while (text.length < part.reference.length) {
                  const params = new URLSearchParams({
                    app: selected.appId,
                    path: selected.sourcePath,
                    revision,
                    ref: part.reference.id,
                    offset: String(text.length),
                  });
                  const page = await readApi(
                    `/api/cli-sessions/content?${params}`,
                    signal,
                  );
                  if (page.nextOffset <= text.length)
                    throw new Error("Invalid content page");
                  text += page.content;
                }
                parts.push(text);
              }
              return parts.join("\n");
            })().catch((error) => {
              combined.current.delete(key);
              throw error;
            }),
          );
        const text = await combined.current.get(key),
          end = Math.min(text.length, offset + 128 * 1024);
        return {
          content: text.slice(offset, end),
          nextOffset: end,
          total: text.length,
          complete: end === text.length,
        };
      }
      const params = new URLSearchParams({
        app: selected.appId,
        path: selected.sourcePath,
        revision,
        ref: reference.id,
        offset: String(offset),
      });
      return readApi(`/api/cli-sessions/content?${params}`, signal);
    },
    [selected, revision],
  );
  const loadFullTranscript = useCallback(async () => {
    if (streaming) throw new Error("Session is still loading");
    if (!preview) return messages;
    if (!fullRequest.current) {
      const controller = transcriptController.current;
      const params = new URLSearchParams({
        app: selected.appId,
        path: selected.sourcePath,
        format: "blocks",
      });
      fullRequest.current = readApi(
        `/api/cli-sessions/read?${params}`,
        controller.signal,
      )
        .then((data) => {
          if (controller.signal.aborted)
            throw new Error("Session request cancelled");
          if (revision && data.revision !== revision)
            throw new Error(
              "Session changed; reload before reading more content",
            );
          setMessages(data.messages || []);
          setPreview(false);
          return data.messages || [];
        })
        .catch((error) => {
          if (!controller.signal.aborted) fullRequest.current = null;
          throw error;
        });
    }
    return fullRequest.current;
  }, [streaming, preview, messages, selected, revision]);
  const openSession = (session) => {
    opener.current = selected ? opener.current : document.activeElement;
    const params = new URLSearchParams(location.search);
    params.set("app", activeApp);
    params.set("sessionApp", session.appId);
    params.set("session", session.sessionId);
    navigate(
      {
        pathname: location.pathname,
        search: params.toString(),
        hash: location.hash,
      },
      {
        replace: Boolean(selected),
        state: {
          cliSessionFromList: true,
          cliSessionSearch: session.matchSnippet
            ? {
                query,
                revision: session.searchRevision,
                messageIndex:
                  session.selectedSnippet?.messageIndex ??
                  session.matchSnippets?.[0]?.messageIndex,
              }
            : null,
        },
      },
    );
  };
  const backToList = () => {
    transcriptController.current?.abort();
    if (location.state?.cliSessionFromList) navigate(-1);
    else navigate(listLocation(), { replace: true });
  };
  const ordered = useMemo(
    () => groupSessions(filtered, mode).flatMap((group) => group.sessions),
    [filtered, mode],
  );
  const selectedPosition = ordered.findIndex(
    (row) => selected && sessionKey(row) === sessionKey(selected),
  );
  const launch = async (session) => {
    setOperationBusy(true);
    try {
      await sessionRequest("/launch", identity(session));
      setNotice(copy("clisessions.launched"));
    } catch (error) {
      setOperationError(error.message);
    } finally {
      setOperationBusy(false);
    }
  };
  const reveal = useCallback(async (path) => {
    try {
      await sessionRequest("/reveal", { path });
    } catch (error) {
      setOperationError(error.message);
    }
  }, []);
  const readImage = useCallback(
    async (image) => {
      if (!selected || !revision)
        throw new Error("Session image is unavailable");
      const params = new URLSearchParams({
        app: selected.appId,
        path: selected.sourcePath,
        revision,
        ...(image.imageRef
          ? { ref: image.imageRef.id }
          : { imagePath: image.path }),
      });
      const response = await fetch(`/api/cli-sessions/image?${params}`, {
        signal: transcriptController.current?.signal,
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Image could not be loaded");
      return URL.createObjectURL(await response.blob());
    },
    [selected, revision],
  );
  const actions = useMemo(
    () => ({
      appId: selected?.appId,
      projectDir: selected?.projectDir,
      onCopy: handleCopy,
      reveal,
      readImage,
    }),
    [selected?.appId, selected?.projectDir, handleCopy, reveal, readImage],
  );
  const select = (session, checked) => {
    if (!canDelete(session)) return;
    setSelectionMode(true);
    setSelectedKeys((current) => {
      const next = new Set(current);
      checked
        ? next.add(sessionKey(session))
        : next.delete(sessionKey(session));
      return next;
    });
  };
  const selectedSessions = filtered.filter(
    (row) => selectedKeys.has(sessionKey(row)) && canDelete(row),
  );
  const askDelete = async (targets) => {
    if (operationPending.current) return; operationPending.current = true;
    const archiveScope = activeApp === "codex" && archive !== "all" ? archive : null;
    setDeletion({ items: [], errors: [], archiveScope, query });
    setOperationBusy(true);
    setOperationError(null);
    try {
      const data = await sessionRequest("/delete-preview", {
        items: targets.map(identity),
      });
      setDeletion({
        items: data.outcomes.filter((row) => row.ok),
        errors: data.outcomes.filter((row) => !row.ok),
        archiveScope,
        query,
      });
    } catch (error) {
      setDeletion({ items: [], errors: [{ error: error.message }], archiveScope, query });
    } finally {
      operationPending.current = false;
      setOperationBusy(false);
    }
  };
  const confirmDelete = async () => {
    if (operationPending.current) return; operationPending.current = true;
    setOperationBusy(true);
    try {
      const data = await sessionRequest("/delete", {
        items: deletion.items.map(
          ({ app, sessionId, sourcePath, revision }) => ({
            app,
            sessionId,
            sourcePath,
            revision,
          }),
        ),
      });
      const removed = new Set(
        data.outcomes
          .filter((row) => row.ok)
          .map((row) => `${row.app}:${row.sourcePath}`),
      );
      setSessions((current) =>
        current.filter((row) => !removed.has(sessionKey(row))),
      );
      setSelectedKeys(
        (current) => new Set([...current].filter((key) => !removed.has(key))),
      );
      if (selected && removed.has(sessionKey(selected))) backToList();
      const failures = data.outcomes.filter((row) => !row.ok);
      if (failures.length) setDeletion({ items: [], errors: failures });
      else setDeletion(null);
      if (data.outcomes.some((row) => row.indexCleanupFailed)) {
        setNotice(copy("clisessions.deleted_index_cleanup_failed", { count: removed.size }));
      } else if (!failures.length) {
        setNotice(copy("clisessions.deleted", { count: removed.size }));
      }
      if (data.outcomes.some(row => row.app === "agy")) await loadRecovery();
    } catch (error) {
      setDeletion((current) => ({
        ...current,
        errors: [{ error: error.message }],
      }));
    } finally {
      operationPending.current = false;
      setOperationBusy(false);
    }
  };
  const restoreSession = async record => {
    if (operationPending.current) return; operationPending.current = true; setOperationBusy(true);
    try {
      await sessionRequest("/recover", record);
      setDeletion(null); setNotice(copy("clisessions.agy_restored"));
      await loadRecovery(); await loadSessions();
    } catch (error) {
      setRecoveryError(nativeOperationMessage(error.message));
      setDeletion(current => current ? { ...current, errors: [{ ...record, error: error.message, recovery: { id: record.recoveryId, revision: record.recoveryRevision, sourcePath: record.sourcePath, sessionId: record.sessionId } }] } : current);
    } finally { operationPending.current = false; setOperationBusy(false); }
  };
  const sourceOptions = [
    {
      value: "all",
      label: (
        <span className="flex items-center gap-2">
          <LayoutGrid size={14} />
          {copy("clisessions.all_apps")}
          <span className="ml-auto tabular-nums cs-muted">
            {sessions?.length || 0}
          </span>
        </span>
      ),
    },
    ...[...availableApps]
      .sort(
        (a, b) =>
          (sessions?.filter((row) => row.appId === b.id).length || 0) -
          (sessions?.filter((row) => row.appId === a.id).length || 0),
      )
      .map((app) => ({
        value: app.id,
        label: (
          <span className="flex items-center gap-2">
            <ProviderIcon provider={app.id} size={14} />
            {sessionAppLabel(app.id)}
            <span className="ml-auto tabular-nums cs-muted">
              {sessions?.filter((row) => row.appId === app.id).length || 0}
            </span>
          </span>
        ),
      })),
  ];
  return (
    <div className="cli-sessions flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden">
      {notice ? (
        <div role="status" className="shrink-0 px-4 py-2 text-xs cs-muted">
          {notice}
        </div>
      ) : null}
      {operationAvailable && ["agy", "all"].includes(activeApp) && (recoveries.length || recoveryError) ? <section aria-labelledby="agy-recovery-title" aria-busy={recoveryLoading || operationBusy} className="shrink-0 border-b border-oai-gray-200 px-4 py-3 dark:border-oai-gray-800">
        <h2 id="agy-recovery-title" className="text-sm font-semibold">{copy("clisessions.agy_recovery_title")}</h2>
        <p className="mt-1 text-xs cs-muted">{copy("clisessions.agy_recovery_hint")}</p>
        {recoveryError ? <div className="mt-2 flex flex-wrap items-center gap-2"><p role="alert" className="min-w-0 break-words text-sm cs-danger-text">{recoveryError}</p><button type="button" className="cs-button min-h-10" disabled={operationBusy || recoveryLoading} onClick={() => void loadRecovery()}>{copy("clisessions.agy_recovery_reload")}</button></div> : null}
        {recoveryLoading ? <p role="status" className="mt-2 text-sm cs-muted">{copy("clisessions.loading")}</p> : null}
        <ul className="mt-2 max-h-40 overflow-y-auto">{recoveries.map(record => <li key={record.recoveryId} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2"><span className="min-w-0 break-all text-sm">{record.sessionId}</span><button type="button" className="cs-button min-h-10" disabled={operationBusy || recoveryLoading} onClick={() => void restoreSession(record)}>{copy("clisessions.agy_restore")}</button></li>)}</ul>
      </section> : null}
      <div
        hidden={Boolean(selected)}
        className={selected ? "hidden" : "flex min-h-0 flex-1 flex-col"}
      >
        <header className="cs-page-header">
          <h1>
            <History size={20} />
            {copy("clisessions.title")}
          </h1>
          <SessionMenu
            items={[
              {
                label: copy("clisessions.refresh"),
                disabled: loading,
                onClick: () => void loadSessions(),
              },
              {
                label: copy("clisessions.select"),
                onClick: () => setSelectionMode(!selectionMode),
              },
              {
                label: copy("clisessions.terminal_settings"),
                onClick: () => setSettingsOpen(true),
              },
              {
                label: copy("clisessions.content_search"),
                checked: contentSearch.status?.enabled || false,
                disabled: !contentSearch.status || contentSearch.busy,
                onClick: contentSearch.toggle,
              },
              ...(contentSearch.status?.enabled
                ? [
                    {
                      label: copy(
                        contentSearch.status.running
                          ? "clisessions.content_search_cancel"
                          : "clisessions.content_search_refresh",
                      ),
                      disabled: contentSearch.busy,
                      onClick: contentSearch.status.running
                        ? contentSearch.cancel
                        : contentSearch.refresh,
                    },
                  ]
                : []),
              {
                label: copy("clisessions.sources"),
                onClick: () => setSourcesOpen(true),
              },
            ]}
          />
        </header>
        <div className="cs-list-controls">
          {availableApps.length ? (
            <Select
              className="cs-source-select"
              popupClassName="cli-sessions cs-menu"
              value={activeApp}
              options={sourceOptions}
              ariaLabel={copy("clisessions.choose_app")}
              onValueChange={(app) => {
                const next = listLocation(),
                  params = new URLSearchParams(next.search);
                params.set("app", app);
                navigate(
                  { ...next, search: params.toString() },
                  { replace: true },
                );
              }}
            />
          ) : (
            <span className="cs-muted">{copy("clisessions.no_apps")}</span>
          )}
          {activeApp === "codex" ? (
            <Select
              className="cs-source-select"
              popupClassName="cli-sessions cs-menu"
              value={archive}
              ariaLabel={copy("clisessions.archive.label")}
              options={["all", "active", "archived"].map(value => ({ value, label: copy(`clisessions.archive.${value}`) }))}
              onValueChange={(value) => {
                setArchive(value);
                setSelectedKeys(new Set());
              }}
            />
          ) : null}
          <div className="cs-search-wrapper relative min-w-0 flex-1">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-2.5 cs-muted"
            />
            <input
              className="cs-search pl-8"
              aria-label={copy("clisessions.search")}
              placeholder={copy("clisessions.search")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="cs-segments">
            {["time", "project"].map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={mode === value}
                onClick={() => {
                  setMode(value);
                  writePreference(SESSION_PREFS.group, value);
                }}
              >
                {copy(`clisessions.group.${value}`)}
              </button>
            ))}
          </div>
        </div>
        {contentSearch.status?.running ? (
          <p role="status" className="mx-6 mt-2 text-xs cs-muted">
            {copy("clisessions.content_search_progress", contentSearch.status)}
          </p>
        ) : null}
        {contentSearch.error || contentSearch.status?.limited ? (
          <p role="status" className="mx-6 mt-2 text-xs cs-muted">
            {contentSearch.error || copy("clisessions.content_search_limited")}
          </p>
        ) : null}
        {listError ? (
          <details role="alert" className="cs-inline-alert text-xs">
            <summary>{copy("clisessions.partial_sources")}</summary>
            <pre className="whitespace-pre-wrap">{listError}</pre>
            <button
              type="button"
              className="cs-button"
              onClick={() => void loadSessions()}
            >
              {copy("clisessions.refresh")}
            </button>
          </details>
        ) : null}
        {selectedId && sessions !== null && !loading && !selected ? (
          <div role="alert" className="cs-inline-alert">
            {copy("clisessions.unavailable")}
            <button
              type="button"
              className="cs-button ml-2"
              onClick={() => navigate(listLocation(), { replace: true })}
            >
              {copy("clisessions.back")}
            </button>
          </div>
        ) : null}
        {selectionMode ? (
          <div className="mx-6 mt-2 flex items-center gap-3 text-xs cs-muted">
            <button
              type="button"
              onClick={() =>
                setSelectedKeys(
                  (current) =>
                    new Set([
                      ...current,
                      ...filtered.filter(canDelete).map(sessionKey),
                    ]),
                )
              }
            >
              {copy("clisessions.select_visible")}
            </button>
            <button type="button" onClick={() => setSelectedKeys(new Set())}>
              {copy("clisessions.clear_selection")}
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectionMode(false);
                setSelectedKeys(new Set());
              }}
            >
              {copy("clisessions.cancel")}
            </button>
          </div>
        ) : null}
        <span role="status" className="sr-only">
          {copy("clisessions.count", { count: filtered.length })}
        </span>
        <div className="cs-list-panel flex min-h-0 flex-1 flex-col">
          {sessions === null || !filtered.length ? (
            <div className="px-5 py-16 text-center cs-muted">
              <History size={28} className="mx-auto mb-4" />
              {copy(
                sessions === null || contentSearch.searching
                  ? "clisessions.loading"
                  : query
                    ? "clisessions.no_matches"
                    : "clisessions.empty",
              )}
            </div>
          ) : null}
          <SessionList
            sessions={filtered}
            query={query}
            mode={mode}
            hidden={Boolean(selected)}
            onOpen={openSession}
            onCopy={handleCopy}
            showApp={activeApp === "all"}
            selectionMode={selectionMode}
            selectedKeys={selectedKeys}
            onSelect={select}
            onDelete={
              operationAvailable
                ? (targets) => void askDelete(targets)
                : undefined
            }
            onLaunch={launch}
            terminalAvailable={settings?.canLaunch}
          />
        </div>
        {selectionMode ? (
          <div className="cs-selection-bar">
            <CheckSquare size={16} />
            <span className="min-w-0 flex-1">
              {copy("clisessions.selected_count", {
                count: selectedSessions.length,
              })}
            </span>
            <button
              type="button"
              className="cs-button cs-danger"
              disabled={
                !operationAvailable || !selectedSessions.length || operationBusy
              }
              onClick={() => void askDelete(selectedSessions)}
            >
              {copy("clisessions.delete")}
            </button>
          </div>
        ) : null}
      </div>
      {selected ? (
        <SessionActionsContext.Provider value={actions}>
          <SessionContentContext.Provider value={readContent}>
            <SessionReader
              key={`${sessionKey(selected)}:${revision || "loading"}`}
              session={selected}
              messages={
                transcriptController.current?.sessionKey ===
                sessionKey(selected)
                  ? messages
                  : null
              }
              usage={
                transcriptController.current?.sessionKey ===
                sessionKey(selected)
                  ? usage
                  : null
              }
              error={
                transcriptController.current?.sessionKey ===
                sessionKey(selected)
                  ? readError
                  : null
              }
              onBack={backToList}
              onReload={() => void loadTranscript(selected)}
              onCopy={handleCopy}
              onLoadFull={loadFullTranscript}
              preview={
                transcriptController.current?.sessionKey ===
                  sessionKey(selected) && preview
              }
              streaming={
                transcriptController.current?.sessionKey !==
                  sessionKey(selected) || streaming
              }
              progress={
                transcriptController.current?.sessionKey ===
                sessionKey(selected)
                  ? progress
                  : null
              }
              initialSearch={location.state?.cliSessionSearch?.query || ""}
              initialMessageIndex={
                location.state?.cliSessionSearch?.messageIndex
              }
              hasPrev={selectedPosition > 0}
              hasNext={
                selectedPosition >= 0 && Boolean(ordered[selectedPosition + 1])
              }
              onPrev={() => openSession(ordered[selectedPosition - 1])}
              onNext={() => openSession(ordered[selectedPosition + 1])}
              onLaunch={launch}
              onDelete={
                operationAvailable
                  ? (targets) => void askDelete(targets)
                  : undefined
              }
              onSettings={() => setSettingsOpen(true)}
              terminalAvailable={settings?.canLaunch}
            />
          </SessionContentContext.Provider>
        </SessionActionsContext.Provider>
      ) : null}
      <SessionDialog
        open={sourcesOpen}
        title={copy("clisessions.sources")}
        onClose={() => setSourcesOpen(false)}
      >
        <p className="mb-3 text-sm cs-muted">
          {copy("clisessions.sources_hint")}
        </p>
        {(apps || []).map((app) => (
          <div key={app.id} className="mb-3 text-sm">
            <p className="font-medium">{sessionAppLabel(app.id)}</p>
            <p className="break-all font-mono text-xs cs-muted">
              {app.roots?.join("\n") || "—"}
            </p>
          </div>
        ))}
        <SessionSearchControls search={contentSearch} />
      </SessionDialog>
      <SessionDialog
        open={settingsOpen}
        title={copy("clisessions.terminal_settings")}
        onClose={() => setSettingsOpen(false)}
      >
        <p className="mb-3 text-sm cs-muted">
          {copy("clisessions.terminal_hint")}
        </p>
        {settings ? (
          <Select
            value={settings.preferredTerminal}
            options={[
              { value: "auto", label: copy("clisessions.terminal_auto") },
              ...(settings.terminals || []).map((row) => ({
                value: row.id,
                label: row.label,
              })),
            ]}
            ariaLabel={copy("clisessions.terminal_settings")}
            disabled={operationBusy}
            popupClassName="cli-sessions cs-menu"
            onValueChange={async (value) => {
              setOperationBusy(true);
              try {
                setSettings(
                  await sessionRequest(
                    "/settings",
                    { preferredTerminal: value },
                    "PUT",
                  ),
                );
              } catch (error) {
                setOperationError(error.message);
              } finally {
                setOperationBusy(false);
              }
            }}
          />
        ) : (
          <p>{copy("clisessions.operations_unavailable")}</p>
        )}
      </SessionDialog>
      <SessionDialog
        open={Boolean(deletion)}
        title={copy("clisessions.delete_title")}
        description={copy("clisessions.delete_hint")}
        busy={operationBusy}
        onClose={() => setDeletion(null)}
        footer={
          <>
            <button
              type="button"
              className="cs-button"
              disabled={operationBusy}
              onClick={() => setDeletion(null)}
            >
              {copy("clisessions.cancel")}
            </button>
            <button
              type="button"
              className="cs-button cs-danger"
              disabled={operationBusy || !deletion?.items.length}
              onClick={() => void confirmDelete()}
            >
              {copy(
                operationBusy
                  ? "clisessions.loading"
                  : "clisessions.delete_confirm",
              )}
            </button>
          </>
        }
      >
        {operationBusy && !deletion?.items.length ? (
          <p role="status">{copy("clisessions.loading")}</p>
        ) : null}
        {deletion?.archiveScope ? <p className="mb-2 text-sm cs-muted">{copy(`clisessions.archive.${deletion.archiveScope}`)}</p> : null}
        {deletion?.query ? <p className="mb-2 break-all text-sm cs-muted">{copy("clisessions.archive.delete_search", { query: deletion.query })}</p> : null}
        {deletion?.items.map((item) => (
          <p key={item.sourcePath} className="mb-2 text-sm">
            {item.title || item.sessionId}
          </p>
        ))}
        {deletion?.errors.map((item, index) => (
          <div key={index}>
          <p
            role="alert"
            key={index}
            className="mb-2 break-words text-sm cs-danger-text"
          >
            {item.sessionId ? `${item.sessionId}: ` : ""}
            {nativeOperationMessage(item.error)}
          </p>
          {item.recovery ? <button type="button" className="cs-button mb-2 min-h-10" disabled={operationBusy} onClick={() => void restoreSession({ app: "agy", sessionId: item.recovery.sessionId || item.sessionId, sourcePath: item.recovery.sourcePath || item.sourcePath, recoveryId: item.recovery.id, recoveryRevision: item.recovery.revision })}>{copy("clisessions.agy_restore")}</button> : null}
          </div>
        ))}
      </SessionDialog>
      <SessionDialog
        open={Boolean(operationError)}
        title={copy("clisessions.operation_failed")}
        onClose={() => setOperationError(null)}
      >
        <p className="text-sm cs-muted">
          {copy("clisessions.operation_retry")}
        </p>
        <details className="mt-3 text-xs">
          <summary>{copy("clisessions.error_details")}</summary>
          <pre className="whitespace-pre-wrap break-words">
            {operationError}
          </pre>
        </details>
      </SessionDialog>
    </div>
  );
}
export function CliSessionsPage() {
  if (!IS_LOCAL_HOST && !isMockEnabled()) {
    return (
      <div className="flex flex-1 flex-col">
        <LocalOnlyNotice />
      </div>
    );
  }
  return <LocalCliSessionsPage />;
}
