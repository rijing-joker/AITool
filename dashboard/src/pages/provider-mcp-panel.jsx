import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Import, Pencil, Plus, Server, Trash2, Activity } from "lucide-react";
import { copy } from "../lib/copy";
import { mcpApi } from "../lib/provider-switch-api";
import { Button, Card, ConfirmModal } from "../ui/components";
import { ProviderPanelEditor, useProviderPanelEditor } from "./provider-panel-editor";
import { McpJsonExchange } from "./mcp-json-exchange";
import { McpHubKeyControls } from "./mcp-hub-key-controls";
import { showToast } from "../ui/components/Toast";

// MCP server management (cc-switch's unified mcp_servers panel): one list of
// server specs shared by every agent, each with per-app toggles that project
// the spec into the app's native MCP config (codex [mcp_servers.*] tables,
// ~/.claude.json, gemini settings, opencode.json, hermes YAML, MiniMax's
// mcp.json). The spec is edited as JSON — the shape every app already
// documents — with a few well-known presets to start from.

const MCP_APPS = [
  { id: "openclaw", labelKey: "pswitch.tab.openclaw" },
  { id: "claude", labelKey: "pswitch.tab.claude" },
  { id: "codex", labelKey: "pswitch.tab.codex" },
  { id: "gemini", labelKey: "pswitch.tab.gemini" },
  { id: "agy", labelKey: "pswitch.tab.agy" },
  { id: "grokbuild", labelKey: "pswitch.tab.grokbuild" },
  { id: "opencode", labelKey: "pswitch.tab.opencode" },
  { id: "hermes", labelKey: "pswitch.tab.hermes" },
  { id: "mcode", labelKey: "pswitch.tab.mcode" },
  { id: "pi", labelKey: "pswitch.tab.pi" },
  { id: "kimi", labelKey: "pswitch.tab.kimi" },
  { id: "omp", labelKey: "pswitch.tab.omp" },
  { id: "dsh", labelKey: "pswitch.tab.dsh" },
];

const MCP_PRESETS = [
  {
    id: "fetch",
    name: "mcp-server-fetch",
    server: { type: "stdio", command: "uvx", args: ["mcp-server-fetch"] },
    homepage: "https://github.com/modelcontextprotocol/servers",
  },
  {
    id: "time",
    name: "@modelcontextprotocol/server-time",
    server: { type: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-time"] },
    homepage: "https://github.com/modelcontextprotocol/servers",
  },
  {
    id: "memory",
    name: "@modelcontextprotocol/server-memory",
    server: { type: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-memory"] },
    homepage: "https://github.com/modelcontextprotocol/servers",
  },
  {
    id: "sequential-thinking",
    name: "@modelcontextprotocol/server-sequential-thinking",
    server: { type: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-sequential-thinking"] },
    homepage: "https://github.com/modelcontextprotocol/servers",
  },
  {
    id: "context7",
    name: "@upstash/context7-mcp",
    server: { type: "stdio", command: "npx", args: ["-y", "@upstash/context7-mcp"] },
    homepage: "https://context7.com",
  },
];

const inputClass = "h-9 w-full rounded-lg border border-oai-gray-200 bg-transparent px-3 text-sm placeholder:text-oai-gray-400 focus:outline-none focus:ring-2 focus:ring-oai-brand-500 dark:border-oai-gray-700";
const chipOn = "bg-oai-brand-600 text-white border-oai-brand-600";
const chipOff = "bg-transparent text-oai-gray-500 border-oai-gray-200 hover:border-oai-gray-300 dark:border-oai-gray-700 dark:text-oai-gray-400";

function specSummary(spec) {
  if (!spec || typeof spec !== "object") return "";
  const type = specTransport(spec);
  if (type === "stdio") {
    return String(spec.command || "");
  }
  return safeMetadataUrl(spec.url);
}
function safeMetadataUrl(value) { try { const url = new URL(value); url.username = ""; url.password = ""; url.search = ""; url.hash = ""; return url.toString(); } catch { return ""; } }

function specTransport(spec) {
  const has = (key) => typeof spec?.[key] === "string" && spec[key].trim() !== "";
  const explicit = typeof spec?.type === "string" ? spec.type : null;
  if ((explicit === null || explicit === "stdio") && !has("command") && has("url")) return "http";
  return explicit || "stdio";
}

function searchHay(server) {
  const spec = server.server || {};
  return [
    server.id, server.name, server.description, ...(Array.isArray(server.tags) ? server.tags : []),
    spec.command, ...(Array.isArray(spec.args) ? spec.args : []), spec.url,
  ].filter((value) => typeof value === "string").join("\n").toLowerCase();
}

function specJsonOf(server) {
  const spec = server?.server && typeof server.server === "object" ? server.server : { type: "stdio", command: "" };
  return JSON.stringify(spec, null, 2);
}

export function ProviderMcpPanel({ onEditorStateChange }) {
  const [servers, setServers] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const [hub, setHub] = useState(null);
  const [connection, setConnection] = useState(null);
  const [checks, setChecks] = useState({});
  const [toolFilterApps, setToolFilterApps] = useState([]);
  const [search, setSearch] = useState("");
  const [transport, setTransport] = useState("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [jsonEditor, setJsonEditor] = useState({ dirty: false, busy: false });
  const [keyEditor, setKeyEditor] = useState({ dirty: false, busy: false });
  const [serverEditor, setServerEditor] = useState({ open: false, dirty: false, busy: false });
  useEffect(() => { onEditorStateChange?.({ open: serverEditor.open, dirty: jsonEditor.dirty || serverEditor.dirty || keyEditor.dirty, busy: busy || serverEditor.busy || keyEditor.busy }); return () => onEditorStateChange?.({ open: false, dirty: false, busy: false }); }, [onEditorStateChange, jsonEditor.dirty, serverEditor, busy, keyEditor]);

  const load = useCallback(async () => {
    try {
      const data = await mcpApi.list();
      setServers(data.servers);
      setHub(data.hub);
      setChecks(data.checks || {});
      setToolFilterApps(data.toolFilterApps || []);
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const run = useCallback(async (action, { successTitle } = {}) => {
    if (operation.current) return null;
    operation.current = true;
    setBusy(true);
    try {
      const result = await action();
      if (result && Array.isArray(result.servers)) setServers(result.servers);
      // A projection failure leaves the live config unwritten while the store
      // already flipped, so it has to surface even for actions (toggles) that
      // ask for no success toast.
      const failures = result && Array.isArray(result.failures) ? result.failures : [];
      if (failures.length) {
        showToast({ title: `${successTitle || copy("pswitch.mcp.toast_error")} — ${failures[0]}` });
      } else if (successTitle) {
        showToast({ title: successTitle });
      }
      return result;
    } catch (error) {
      showToast({ title: `${copy("pswitch.mcp.toast_error")} — ${error instanceof Error ? error.message : String(error)}` });
      return null;
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }, []);

  const handleToggle = (server, app) => {
    const enabled = !(server.apps && server.apps[app] === true);
    void run(() => mcpApi.toggle(server.id, app, enabled));
  };

  const handleBulkToggle = (app) => {
    const list = servers || [];
    const allOn = list.every((server) => server.apps && server.apps[app] === true);
    void run(async () => {
      const failures = [];
      let last = null;
      for (const server of list) {
        const enabled = server.apps && server.apps[app] === true;
        if (enabled === !allOn) continue;
        const result = await mcpApi.toggle(server.id, app, !allOn);
        if (result.failures && result.failures.length) failures.push(...result.failures);
        last = result;
      }
      return { ...(last || { servers }), failures };
    });
  };

  const handleDelete = () => {
    if (!deleteTarget) return;
    void run(async () => {
      const result = await mcpApi.remove(deleteTarget.id);
      setDeleteTarget(null);
      return result;
    }, { successTitle: copy("pswitch.mcp.toast_deleted") });
  };

  const handleImport = () => {
    void run(async () => {
      const result = await mcpApi.import();
      if (result.changed === 0 && result.skipped.length === 0) {
        showToast({ title: copy("pswitch.mcp.import_none") });
      } else if (result.skipped.length) {
        showToast({ title: `${copy("pswitch.mcp.import_done", { count: result.changed })} — ${result.skipped[0]}` });
      } else {
        showToast({ title: copy("pswitch.mcp.import_done", { count: result.changed }) });
      }
      return result;
    });
  };

  const filtered = useMemo(() => {
    const list = servers || [];
    const needle = search.trim().toLowerCase();
    return list.filter(server => (transport === "all" || specTransport(server.server) === transport) && (!needle || searchHay(server).includes(needle)));
  }, [servers, search, transport]);

  const countFor = (app) => (servers || []).filter((server) => server.apps && server.apps[app] === true).length;
  const showNoMatch = servers !== null && servers.length > 0 && filtered.length === 0;

  const openAdd = () => { setEditing(null); setDialogOpen(true); };
  const openEdit = (server) => { setEditing(server); setDialogOpen(true); };
  const closeDialog = () => { setDialogOpen(false); setEditing(null); };

  if (dialogOpen) {
    return (
      <McpServerEditor
        editing={editing}
        busy={busy}
        existingIds={(servers || []).map((server) => server.id)}
        onClose={closeDialog}
        onEditorStateChange={setServerEditor}
        onSaved={(result) => {
          setServers(result.servers);
          setChecks({});
          closeDialog();
          showToast({ title: result.failures.length
            ? `${copy("pswitch.mcp.toast_saved")} — ${result.failures[0]}`
            : copy("pswitch.mcp.toast_saved") });
        }}
      />
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold">{copy("pswitch.mcp.title", { count: (servers || []).length })}</p>
            <p className="mt-1 text-xs text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.subtitle")}</p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" disabled={busy} onClick={handleImport}>
              <Import /> {copy("pswitch.mcp.import")}
            </Button>
            <Button size="sm" disabled={busy} onClick={openAdd}>
              <Plus /> {copy("pswitch.mcp.add")}
            </Button>
          </div>
        </div>
        <div className="mt-4 space-y-2 border-t border-oai-gray-200 pt-3 dark:border-oai-gray-800">
          <div className="flex flex-wrap items-center gap-3"><label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={hub?.enabled || false} disabled={busy || !hub} onChange={event => { const enabled = event.target.checked; void run(async () => { const result = await mcpApi.setHub(enabled); setHub(result.hub); setConnection(null); if (result.hub.failures.length) throw new Error(result.hub.failures.join("\n")); await load(); }); }} />{copy("pswitch.mcp.hub.title")}</label>
            {hub?.enabled ? <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run(async () => setConnection((await mcpApi.hubConnection()).connection))}>{copy("pswitch.mcp.hub.connect")}</Button> : null}
            {hub?.recoveryRequired ? <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run(async () => { const result = await mcpApi.setHub(false); setHub(result.hub); if (result.hub.failures.length) throw new Error(result.hub.failures.join("\n")); await load(); })}>{copy("pswitch.mcp.hub.recover")}</Button> : null}
          </div>
          <p className="text-xs text-oai-gray-500">{copy("pswitch.mcp.hub.hint")}</p>
          <McpHubKeyControls servers={servers || []} apps={MCP_APPS} disabled={busy || serverEditor.open || jsonEditor.dirty} onStateChange={setKeyEditor} />
          {hub?.address ? <p className="break-all text-xs">{hub.address}</p> : null}
          {connection ? <div className="space-y-2"><p className="text-xs text-oai-gray-500">{copy("pswitch.mcp.hub.secret")}</p><textarea readOnly rows={8} aria-label={copy("pswitch.mcp.hub.connect")} className="w-full rounded-lg border border-oai-gray-300 bg-transparent p-3 text-sm dark:border-oai-gray-700" value={JSON.stringify(connection, null, 2)} /><Button size="sm" variant="secondary" onClick={() => setConnection(null)}>{copy("shared.dialog.close")}</Button></div> : null}
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-oai-gray-100 pt-3 dark:border-oai-gray-800">
          {MCP_APPS.map((app) => (
            <button
              key={app.id}
              type="button"
              disabled={busy || !servers || servers.length === 0}
              title={copy("pswitch.mcp.bulk_hint")}
              onClick={() => handleBulkToggle(app.id)}
              className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${countFor(app.id) > 0 ? chipOn : chipOff}`}
            >
              {`${copy(app.labelKey)} · ${countFor(app.id)}`}
            </button>
          ))}
        </div>
        {loadError ? <p className="mt-2 text-xs text-red-600 dark:text-red-400">{loadError}</p> : null}
      </Card>

      <McpJsonExchange disabled={busy} run={run} onSaved={load} onEditorStateChange={setJsonEditor} />
      <label className="flex flex-wrap items-center gap-2 text-sm">{copy("pswitch.mcp.transport_filter")}<select value={transport} onChange={event => setTransport(event.target.value)} className="h-10 rounded-lg border border-oai-gray-300 bg-transparent px-3 dark:border-oai-gray-700"><option value="all">{copy("pswitch.mcp.transport_all")}</option>{["stdio", "http", "sse"].map(type => <option key={type} value={type}>{type.toUpperCase()}</option>)}</select></label>
      <input
        value={search}
        onChange={(event) => setSearch(event.currentTarget.value)}
        placeholder={copy("pswitch.mcp.search")}
        aria-label={copy("pswitch.mcp.search")}
        className={inputClass}
      />

      {servers !== null && servers.length === 0 ? (
        <Card>
          <div className="flex flex-col items-center gap-2 py-10 text-center">
            <Server className="h-8 w-8 text-oai-gray-300 dark:text-oai-gray-600" />
            <p className="text-sm font-medium">{copy("pswitch.mcp.empty_title")}</p>
            <p className="max-w-md text-xs text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.empty_hint")}</p>
          </div>
        </Card>
      ) : null}

      {showNoMatch ? (
        <p className="py-6 text-center text-sm text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.no_match")}</p>
      ) : null}

      <div className="flex min-w-0 flex-col gap-2">
        {filtered.map((server) => (
          <McpServerCard
            key={server.id}
            server={server}
            busy={busy}
            onToggle={handleToggle}
            onEdit={openEdit}
            onDelete={setDeleteTarget}
            check={checks[server.id]}
            toolFilterApps={toolFilterApps}
            onTool={(app, tool, enabled, revision) => run(() => mcpApi.tool(server.id, app, tool, enabled, revision))}
          />
        ))}
      </div>

      <ConfirmModal
        open={deleteTarget !== null}
        title={copy("pswitch.mcp.delete_title")}
        description={copy("pswitch.mcp.delete_hint", { id: deleteTarget ? (deleteTarget.name || deleteTarget.id) : "" })}
        confirmLabel={copy("pswitch.action.delete")}
        cancelLabel={copy("pswitch.action.cancel")}
        destructive
        busy={busy}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

function McpServerCard({ server, busy, onToggle, onEdit, onDelete, check, toolFilterApps, onTool }) {
  const summary = specSummary(server.server);
  const description = String(server.description || "").trim();
  const summaryText = summary || copy("pswitch.mcp.spec_empty");
  return (
    <Card>
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <strong className="min-w-0 truncate text-sm font-medium text-oai-black dark:text-white" title={server.name}>
              {server.name}
            </strong>
            <code className="shrink-0 rounded bg-oai-gray-100 px-1.5 py-0.5 font-mono text-xs text-oai-gray-500 dark:bg-oai-gray-800 dark:text-oai-gray-400">
              {server.id}
            </code>
            {Array.isArray(server.tags) && server.tags.length ? (
              <span className="shrink-0 truncate text-xs text-oai-gray-400 dark:text-oai-gray-500">{server.tags.join(" · ")}</span>
            ) : null}
          </div>
          {description ? (
            <p className="mt-1 line-clamp-2 text-xs text-oai-gray-500 dark:text-oai-gray-400">{description}</p>
          ) : null}
          <details className="mt-2"><summary className="min-h-10 cursor-pointer text-xs">{copy("shared.card_layout.details")}</summary><dl className="space-y-2 break-words text-xs"><dt>{copy("pswitch.mcp.transport_filter")}</dt><dd>{specTransport(server.server).toUpperCase()}</dd><dt>{copy("pswitch.mcp.detail.variables")}</dt><dd>{Object.keys(server.server.env || {}).concat(Object.keys(server.server.headers || {})).join(", ") || copy("pswitch.mcp.spec_empty")}</dd>{server.homepage ? <dd>{safeMetadataUrl(server.homepage)}</dd> : null}{server.docs ? <dd>{safeMetadataUrl(server.docs)}</dd> : null}<dd>{server.hubMode || "shared"}</dd></dl></details>
          <p className="mt-1 truncate font-mono text-xs text-oai-gray-500 dark:text-oai-gray-400" title={summaryText}>
            {summaryText}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => onEdit(server)} aria-label={copy("pswitch.mcp.edit")}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => onDelete(server)} aria-label={copy("pswitch.mcp.delete_title")}>
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5 border-t border-oai-gray-100 pt-2 dark:border-oai-gray-800">
        {MCP_APPS.map((app) => {
          const enabled = server.apps && server.apps[app.id] === true;
          const label = copy(app.labelKey);
          return (
            <button
              key={app.id}
              type="button"
              disabled={busy}
              aria-pressed={enabled}
              onClick={() => onToggle(server, app.id)}
              className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors disabled:opacity-50 ${enabled ? chipOn : chipOff}`}
            >
              {label}
            </button>
          );
        })}
      </div>
      {specTransport(server.server) === "sse" ? <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{copy("pswitch.mcp.sse_notice")}</p> : null}
      <McpHealth key={JSON.stringify(server.server)} server={server} initialCheck={check} busy={busy} toolFilterApps={toolFilterApps} onTool={onTool} />
    </Card>
  );
}

function McpHealth({ server, initialCheck, busy, toolFilterApps, onTool }) {
  const [check, setCheck] = useState(initialCheck || null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [app, setApp] = useState("codex");
  const controller = useRef(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => { if (!running) setCheck(initialCheck || null); }, [initialCheck]);
  const start = async () => {
    if (controller.current) return;
    const request = new AbortController(); controller.current = request;
    setRunning(true); setError("");
    try {
      const result = await mcpApi.check(server.id, request.signal);
      if (!request.signal.aborted) setCheck(result.check);
    } catch (failure) {
      if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (controller.current === request) { controller.current = null; setRunning(false); }
    }
  };
  const cancel = () => {
    controller.current?.abort();
    setCheck({ status: "cancelled", tools: [] });
  };
  const statusKey = running ? "pswitch.mcp.health_checking" : check?.status === "healthy" ? "pswitch.mcp.health_healthy"
    : check?.status === "auth-required" ? "pswitch.mcp.health_auth_required" : check?.status === "failed" ? "pswitch.mcp.health_failed" : check?.status === "cancelled" ? "pswitch.mcp.health_cancelled"
      : check?.status === "stale" ? "pswitch.mcp.health_stale" : "pswitch.mcp.health_unknown";
  const reasonKeys = {
    timeout: "pswitch.mcp.reason_timeout", authorization: "pswitch.mcp.reason_authorization", environment: "pswitch.mcp.reason_environment",
    notfound: "pswitch.mcp.reason_notfound", launcher: "pswitch.mcp.reason_launcher", protocol: "pswitch.mcp.reason_protocol",
    pagination: "pswitch.mcp.reason_protocol", size: "pswitch.mcp.reason_size", url: "pswitch.mcp.reason_url", endpoint: "pswitch.mcp.reason_url",
    exited: "pswitch.mcp.reason_exited", start: "pswitch.mcp.reason_exited", unreachable: "pswitch.mcp.reason_unreachable", http: "pswitch.mcp.reason_http",
  };
  const stageKeys = { connect: "pswitch.mcp.stage_connect", initialize: "pswitch.mcp.stage_initialize", initialized: "pswitch.mcp.stage_initialized", tools: "pswitch.mcp.stage_tools" };
  const supported = toolFilterApps.includes(app);
  return (
    <div className="mt-3 border-t border-oai-gray-100 pt-3 dark:border-oai-gray-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-xs text-oai-gray-600 dark:text-oai-gray-300">
          {copy(statusKey)}
          {!running && check?.status === "healthy" ? ` · ${copy("pswitch.mcp.tools_count", { count: check.tools.length })}` : ""}
        </p>
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => running ? cancel() : void start()}>
          <Activity className="h-3.5 w-3.5" />{copy(running ? "pswitch.mcp.check_cancel" : "pswitch.mcp.check")}
        </Button>
      </div>
      {!check && !running ? <p className="mt-1 text-xs text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.check_hint")}</p> : null}
      {error ? <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p> : null}
      {check?.status === "failed" && !running ? (
        <p className="mt-2 text-xs text-red-600 dark:text-red-400">
          {copy(reasonKeys[check.reason] || "pswitch.mcp.reason_unreachable")}
          {stageKeys[check.stage] ? ` · ${copy(stageKeys[check.stage])}` : ""}
        </p>
      ) : null}
      {check?.status === "healthy" && Boolean(check.tools.length) && !running ? (
        <details className="mt-3">
          <summary className="cursor-pointer rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500">{copy("pswitch.mcp.tools")}</summary>
          <div className="mt-3 flex flex-col gap-2">
            <label className="flex flex-wrap items-center gap-2 text-xs">
              <span>{copy("pswitch.mcp.tool_app")}</span>
              <select value={app} onChange={event => setApp(event.currentTarget.value)} className={`${inputClass} max-w-48`}>
                {MCP_APPS.map(item => <option key={item.id} value={item.id}>{copy(item.labelKey)}</option>)}
              </select>
            </label>
            {!supported ? <p className="text-xs text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.tool_unsupported")}</p> : <p className="text-xs text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.tool_hint")}</p>}
            <ul className="max-h-96 overflow-y-auto divide-y divide-oai-gray-100 dark:divide-oai-gray-800">
              {check.tools.map(tool => (
                <li key={tool.name} className="flex items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="break-all font-mono text-xs font-medium">{tool.name}</p>
                    {tool.description ? <p className="mt-1 whitespace-pre-wrap break-words text-xs text-oai-gray-500 dark:text-oai-gray-400">{tool.description}</p> : null}
                  </div>
                  <label className="flex min-h-10 shrink-0 items-center gap-2 text-xs">
                    <input type="checkbox" className="h-4 w-4 accent-oai-brand-600" checked={!server.disabledTools?.[app]?.includes(tool.name)} disabled={busy || !supported}
                      aria-label={copy("pswitch.mcp.tool_toggle", { tool: tool.name, app: copy(MCP_APPS.find(item => item.id === app).labelKey) })}
                      onChange={event => void onTool(app, tool.name, event.currentTarget.checked, check.revision)} />
                    {copy("pswitch.mcp.tool_enabled")}
                  </label>
                </li>
              ))}
            </ul>
          </div>
        </details>
      ) : null}
    </div>
  );
}

function McpServerEditor({ editing, busy, existingIds, onClose, onSaved, onEditorStateChange }) {
  const [id, setId] = useState(editing?.id || "");
  const [name, setName] = useState(editing?.name || "");
  const [configText, setConfigText] = useState(() => specJsonOf(editing));
  const [configError, setConfigError] = useState("");
  const [apps, setApps] = useState(editing?.apps || {});
  const [defaultsText, setDefaultsText] = useState(() => editing?.toolDefaults ? JSON.stringify(editing.toolDefaults, null, 2) : "");
  const [hubMode, setHubMode] = useState(editing?.hubMode || "shared");
  const [description, setDescription] = useState(editing?.description || "");
  const [homepage, setHomepage] = useState(editing?.homepage || "");
  const [docs, setDocs] = useState(editing?.docs || "");
  const [tags, setTags] = useState(editing?.tags?.join(", ") || "");
  const editor = useProviderPanelEditor({
    snapshot: JSON.stringify([id, name, configText, hubMode, defaultsText, Object.keys(apps).filter((app) => apps[app]).sort(), description, homepage, docs, tags]),
    busy, onClose, onEditorStateChange,
  });

  const parseSpec = () => {
    try {
      const spec = JSON.parse(configText);
      if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
        return { error: copy("pswitch.mcp.json_object") };
      }
      return { spec };
    } catch (error) {
      return { error: `${copy("pswitch.mcp.json_invalid")}: ${error instanceof Error ? error.message : String(error)}` };
    }
  };

  const applyPreset = (presetId) => {
    const preset = MCP_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    const nextId = editing ? editing.id : uniqueId(preset.id, existingIds);
    setId(nextId);
    if (!name) setName(preset.name);
    setConfigText(JSON.stringify(preset.server, null, 2));
    setDefaultsText("");
    setHomepage(preset.homepage || "");
    setConfigError("");
  };

  const idTaken = !editing && existingIds.includes(id.trim());
  const idValid = /^[A-Za-z0-9_-]{1,64}$/.test(id.trim());
  const parsed = parseSpec();
  let defaults;
  try { defaults = JSON.parse(defaultsText.trim() || "{}"); } catch { defaults = null; }
  const isMap = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const validDefaults = isMap(defaults) && Object.values(defaults).every(isMap);
  const canSave = !editor.busy && id.trim() !== "" && idValid && !idTaken && !parsed.error && validDefaults && configError === "";

  const save = async () => {
    if (!canSave || !editor.beginSave()) return;
    try {
      const result = await mcpApi.upsert({
        id: id.trim(),
        name: name.trim() || id.trim(),
        server: parsed.spec,
        ...(editing?.toolDefaults || defaultsText.trim() ? { toolDefaults: defaults } : {}),
        hubMode,
        apps,
        description,
        homepage,
        docs,
        tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean),
      });
      onSaved(result);
    } catch (error) {
      showToast({ title: `${copy("pswitch.mcp.toast_error")} — ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      editor.endSave();
    }
  };

  return (
    <ProviderPanelEditor title={editing ? copy("pswitch.mcp.edit") : copy("pswitch.mcp.add")} editor={editor} canSave={canSave} onSave={() => void save()}>
      <div className="flex min-w-0 flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.field_id")}</span>
            <input
              value={id}
              disabled={Boolean(editing)}
              onChange={(event) => setId(event.currentTarget.value)}
              placeholder="fetch"
              spellCheck={false}
              className={`${inputClass} font-mono`}
            />
            <span className={`block text-xs ${idValid && !idTaken ? "text-oai-gray-400 dark:text-oai-gray-500" : "text-red-600 dark:text-red-400"}`}>
              {idTaken ? copy("pswitch.mcp.id_taken") : !idValid ? copy("pswitch.mcp.id_invalid") : copy("pswitch.mcp.id_hint")}
            </span>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.field_name")}</span>
            <input value={name} onChange={(event) => setName(event.currentTarget.value)} className={inputClass} />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.preset")}</span>
          <select
            value=""
            onChange={(event) => applyPreset(event.currentTarget.value)}
            className={inputClass}
          >
            <option value="">{copy("pswitch.mcp.preset_none")}</option>
            {MCP_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>{preset.name}</option>
            ))}
          </select>
        </label>

        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.field_spec")}</span>
            <button
              type="button"
              className="text-xs font-medium text-oai-gray-500 hover:text-oai-black dark:hover:text-white"
              onClick={() => {
                if (parsed.error) { setConfigError(parsed.error); return; }
                setConfigText(JSON.stringify(parsed.spec, null, 2));
                setConfigError("");
              }}
            >
              {copy("pswitch.mcp.format")}
            </button>
          </div>
          <textarea
            aria-label={copy("pswitch.mcp.field_spec")}
            rows={16}
            spellCheck={false}
            value={configText}
            onChange={(event) => {
              setConfigText(event.currentTarget.value);
              setConfigError("");
            }}
            className="w-full resize-y rounded-lg border border-oai-gray-200 dark:border-oai-gray-700 bg-oai-gray-50 dark:bg-oai-gray-950 p-3 font-mono text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-oai-brand-500"
          />
          {configError || parsed.error ? (
            <p className="text-xs text-red-600 dark:text-red-400">{configError || parsed.error}</p>
          ) : null}
          <p className="text-xs text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.envrefs_hint")}</p>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.apps")}</legend>
          <div className="flex flex-wrap gap-1.5">
            {MCP_APPS.map((app) => {
              const enabled = apps[app.id] === true;
              const label = copy(app.labelKey);
              return (
                <button
                  key={app.id}
                  type="button"
                  aria-pressed={enabled}
                  onClick={() => setApps((current) => ({ ...current, [app.id]: !enabled }))}
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors ${enabled ? chipOn : chipOff}`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-oai-gray-400 dark:text-oai-gray-500">{copy("pswitch.mcp.apps_hint")}</p>
        </fieldset>

        <label className="block space-y-1">
          <span className="text-sm font-medium">{copy("pswitch.mcp.mode.title")}</span>
          <select aria-label={copy("pswitch.mcp.mode.title")} value={hubMode} onChange={event => setHubMode(event.target.value)} className="h-10 w-full rounded-lg border border-oai-gray-300 bg-oai-white px-3 text-sm dark:border-oai-gray-700 dark:bg-oai-gray-900">
            <option value="shared">{copy("pswitch.mcp.mode.shared")}</option>
            <option value="direct">{copy("pswitch.mcp.mode.direct")}</option>
          </select>
          <p className="text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.mcp.mode.hint")}</p>
        </label>
        <details open={Boolean(editing?.toolDefaults && Object.keys(editing.toolDefaults).length)}>
          <summary className="cursor-pointer text-sm font-medium">{copy("pswitch.mcp.defaults.title")}</summary>
          <p className="mt-2 text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy("pswitch.mcp.defaults.hint")}</p>
          <textarea aria-label={copy("pswitch.mcp.defaults.title")} spellCheck={false} rows={4}
            className={inputClass + " mt-2 font-mono"} value={defaultsText}
            placeholder={copy("pswitch.mcp.defaults.example")}
            onChange={event => setDefaultsText(event.target.value)} aria-invalid={!validDefaults} />
          {!validDefaults ? <p role="alert" className="text-xs text-red-600">{copy("pswitch.mcp.defaults.invalid")}</p> : null}
        </details>
        <details>
          <summary className="cursor-pointer text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.metadata")}</summary>
          <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.field_description")}</span>
              <input value={description} onChange={(event) => setDescription(event.currentTarget.value)} className={inputClass} />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.field_homepage")}</span>
              <input value={homepage} onChange={(event) => setHomepage(event.currentTarget.value)} className={inputClass} />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.field_docs")}</span>
              <input value={docs} onChange={(event) => setDocs(event.currentTarget.value)} className={inputClass} />
            </label>
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.mcp.field_tags")}</span>
              <input value={tags} onChange={(event) => setTags(event.currentTarget.value)} placeholder="stdio, web" className={inputClass} />
            </label>
          </div>
        </details>

      </div>
    </ProviderPanelEditor>
  );
}

function uniqueId(base, existing) {
  let candidate = base;
  let index = 2;
  while (existing.includes(candidate)) {
    candidate = `${base}-${index}`;
    index += 1;
  }
  return candidate;
}
