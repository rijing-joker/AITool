import React, { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { copy } from "../lib/copy";
import { proxyApi, configErrorMessage } from "../lib/proxy-api";
import { Button, Card } from "../ui/components";
import { ProxyOptionalSettings } from "./proxy-optional-settings";
import { AdvancedProxySettings, validConfigDuration } from "./advanced-proxy-settings";
import { UnsavedChangesGuard } from "../ui/components/UnsavedChangesGuard";

// ---------------------------------------------------------------------------
// Settings tab (设置) — EasyCLIProxyAPI's ConfigPanel general/network/routing/
// retry/diagnostics sections, ported interaction-for-interaction: per-section
// drafts with dirty tracking, validated numeric fields, selects for routing
// strategy, and section-scoped save buttons that PATCH individual config.yaml
// fields (the running core hot-reloads, exactly like the Rust GUI). The
// desktop-only software/TLS sections and the raw YAML editor remain: YAML
// stays as the advanced escape hatch.
// ---------------------------------------------------------------------------

const inputClass = "h-10 w-full rounded-lg border border-oai-gray-200 bg-transparent px-3 text-sm placeholder:text-oai-gray-400 focus:outline-none focus:ring-2 focus:ring-oai-brand-500 dark:border-oai-gray-700";

function Toggle({ checked, onChange, label, hint, disabled }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm font-semibold">{label}</p>
        {hint ? <p className="mt-0.5 text-xs text-oai-gray-500 dark:text-oai-gray-400">{hint}</p> : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 disabled:opacity-50 ${
          checked ? "bg-oai-brand-600" : "bg-oai-gray-300 dark:bg-oai-gray-600"
        }`}
      >
        <span
          className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-[24px]" : "translate-x-[3px]"
          }`}
        />
      </button>
    </div>
  );
}

function NumberField({ label, hint, value, onChange, error }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        inputMode="numeric"
        className={inputClass}
      />
      <span className={`block text-xs ${error ? "text-red-600 dark:text-red-400" : "text-oai-gray-400 dark:text-oai-gray-500"}`}>
        {error || hint}
      </span>
    </label>
  );
}

const integerOrNull = (value) => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^-?\d+$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
};

// Serialize only changed controls. Unset fields must continue to inherit
// the answering core's defaults, including when those differ by version.
function changedFields(draft, saved) {
  const options = {
    host: ["server.host", value => value.trim()],
    port: ["server.port", integerOrNull],
    proxyUrl: ["requests.proxy-url", value => value.trim() || null],
    strategy: ["routing.strategy", value => value === "round-robin" ? null : value],
    nativeEntrypoints: ["upstream.claude.header-defaults.native-entrypoints",
      value => [...new Set(value.split(",").map(item => item.trim().toLowerCase()).filter(Boolean))]],
    sessionAffinity: ["routing.session-affinity"],
    sessionTtl: ["routing.session-affinity-ttl", value => value.trim() || null],
    sessionRebind: ["routing.session-affinity-rebind-on"],
    disableCooling: ["routing.cooldown.disable-cooling"],
    requestRetry: ["routing.retry.request-retry", value => integerOrNull(value) ?? 0],
    maxRetryCredentials: ["routing.retry.max-retry-credentials", value => integerOrNull(value) ?? 0],
    maxRetryInterval: ["routing.retry.max-retry-interval", value => integerOrNull(value) ?? 30],
    streamingBootstrapRetries: ["requests.streaming.bootstrap-retries", value => integerOrNull(value) ?? 0],
    debug: ["observability.logs.debug"],
    loggingToFile: ["observability.logs.logging-to-file"],
    usageStatistics: ["observability.usage.usage-statistics-enabled"],
    redisRetention: ["observability.usage.redis-usage-queue-retention-seconds", value => integerOrNull(value) ?? 3600],
    codexApplyPatch: ["client.codex.enable-apply-patch"],
    codexOptimizeMultiAgent: ["client.codex.optimize-multi-agent-v2"],
  };
  return Object.fromEntries(Object.entries(draft)
    .filter(([name, value]) => saved[name] !== value)
    .map(([name, value]) => {
      const [path, convert] = options[name];
      return [path, convert ? convert(value) : value];
    }));
}

function normalizedDrafts(next) {
  const read = (key, fallback) => next[key] ?? fallback;
  return {
    network: {
      host: String(read("server.host", "127.0.0.1")),
      port: String(read("server.port", 8318)),
      proxyUrl: String(read("requests.proxy-url", "")),
    },
    routing: {
      nativeEntrypoints: (read("upstream.claude.header-defaults.native-entrypoints", []) || []).join(", "),
      strategy: String(read("routing.strategy", "round-robin")),
      sessionAffinity: Boolean(read("routing.session-affinity", false)),
      sessionTtl: String(read("routing.session-affinity-ttl", "")),
      sessionRebind: String(read("routing.session-affinity-rebind-on", "any")),
      disableCooling: Boolean(read("routing.cooldown.disable-cooling", false)),
      requestRetry: String(read("routing.retry.request-retry", 0)),
      maxRetryCredentials: String(read("routing.retry.max-retry-credentials", 0)),
      maxRetryInterval: String(read("routing.retry.max-retry-interval", 30)),
      streamingBootstrapRetries: String(read("requests.streaming.bootstrap-retries", 0)),
    },
    diagnostics: {
      debug: Boolean(read("observability.logs.debug", false)),
      loggingToFile: Boolean(read("observability.logs.logging-to-file", false)),
      usageStatistics: Boolean(read("observability.usage.usage-statistics-enabled", true)),
      redisRetention: String(read("observability.usage.redis-usage-queue-retention-seconds", 3600)),
    },
    codex: {
      codexApplyPatch: Boolean(read("client.codex.enable-apply-patch", false)),
      codexOptimizeMultiAgent: Boolean(read("client.codex.optimize-multi-agent-v2", false)),
    },
  };
}

export function SettingsTab({ status, onRefresh, onInstallCore }) {
  const [fields, setFields] = useState(null);
  const [optionalDirty, setOptionalDirty] = useState(false);
  const [advancedDirty, setAdvancedDirty] = useState(false);
  const [fieldsEtag, setFieldsEtag] = useState(null);
  const [yamlEtag, setYamlEtag] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const [busyField, setBusyField] = useState("");
  const [refreshNotice, setRefreshNotice] = useState("");
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [autoStart, setAutoStart] = useState(status?.core.autoStart ?? true);
  useEffect(() => {
    if (typeof status?.core?.autoStart === "boolean") setAutoStart(status.core.autoStart);
  }, [status?.core?.autoStart]);

  // Core update check (easy parity: VersionManagementPage checks on page
  // entry). A failed check stays invisible — the fetch/update button keeps
  // working regardless.
  const [updateCheck, setUpdateCheck] = useState(null);
  const loadUpdateCheck = useCallback(async () => {
    try {
      const data = await proxyApi.coreUpdateCheck();
      setUpdateCheck(data.update ?? null);
    } catch {
      setUpdateCheck(null);
    }
  }, []);
  useEffect(() => {
    void loadUpdateCheck();
  }, [loadUpdateCheck]);
  const [yaml, setYaml] = useState(null);
  const [yamlDirty, setYamlDirty] = useState(false);
  const [yamlError, setYamlError] = useState(null);
  const yamlReadVersion = useRef(0);
  const [savedDrafts, setSavedDrafts] = useState(null);
  const busyRef = useRef(false);

  // Drafts (strings for inputs; null = not loaded)
  const [host, setHost] = useState("");
  const [port, setPort] = useState("");
  const [proxyUrl, setProxyUrl] = useState("");
  const [nativeEntrypoints, setNativeEntrypoints] = useState("");
  const [strategy, setStrategy] = useState("round-robin");
  const [sessionAffinity, setSessionAffinity] = useState(false);
  const [sessionTtl, setSessionTtl] = useState("");
  const [sessionRebind, setSessionRebind] = useState("any");
  const [disableCooling, setDisableCooling] = useState(false);
  const [requestRetry, setRequestRetry] = useState("");
  const [maxRetryCredentials, setMaxRetryCredentials] = useState("");
  const [maxRetryInterval, setMaxRetryInterval] = useState("");
  const [streamingBootstrapRetries, setStreamingBootstrapRetries] = useState("");
  const [debug, setDebug] = useState(false);
  const [loggingToFile, setLoggingToFile] = useState(false);
  const [usageStatistics, setUsageStatistics] = useState(true);
  const [redisRetention, setRedisRetention] = useState("");
  const [openLogBusy, setOpenLogBusy] = useState(false);
  const [openLogError, setOpenLogError] = useState("");
  const [codexApplyPatch, setCodexApplyPatch] = useState(false);
  const [codexOptimizeMultiAgent, setCodexOptimizeMultiAgent] = useState(false);

  const drafts = {
    network: { host, port, proxyUrl },
    routing: { nativeEntrypoints, strategy, sessionAffinity, sessionTtl, sessionRebind, disableCooling, requestRetry, maxRetryCredentials, maxRetryInterval, streamingBootstrapRetries },
    diagnostics: { debug, loggingToFile, usageStatistics, redisRetention },
    codex: { codexApplyPatch, codexOptimizeMultiAgent },
  };
  const dirtySections = Object.keys(drafts).filter((section) => savedDrafts &&
    JSON.stringify(drafts[section]) !== JSON.stringify(savedDrafts[section]));
  const structuredDirty = dirtySections.length > 0;
  const revertSection = (section) => {
    const setters = { host: setHost, port: setPort, proxyUrl: setProxyUrl, strategy: setStrategy, sessionAffinity: setSessionAffinity, sessionTtl: setSessionTtl, disableCooling: setDisableCooling, requestRetry: setRequestRetry, maxRetryCredentials: setMaxRetryCredentials, maxRetryInterval: setMaxRetryInterval, streamingBootstrapRetries: setStreamingBootstrapRetries, debug: setDebug, loggingToFile: setLoggingToFile, usageStatistics: setUsageStatistics, redisRetention: setRedisRetention, codexApplyPatch: setCodexApplyPatch, codexOptimizeMultiAgent: setCodexOptimizeMultiAgent };
    setters.sessionRebind = setSessionRebind; setters.nativeEntrypoints = setNativeEntrypoints;
    for (const [key, value] of Object.entries(savedDrafts[section])) setters[key](value);
  };
  const applyFields = useCallback((next, edits = {}) => {
    const latest = normalizedDrafts(next);
    const normalized = Object.fromEntries(Object.entries(latest).map(([section, values]) => [section, { ...values, ...edits[section] }]));
    setHost(normalized.network.host);
    setPort(normalized.network.port);
    setProxyUrl(normalized.network.proxyUrl);
    setStrategy(normalized.routing.strategy);
    setNativeEntrypoints(normalized.routing.nativeEntrypoints);
    setSessionAffinity(normalized.routing.sessionAffinity);
    setSessionTtl(normalized.routing.sessionTtl);
    setSessionRebind(normalized.routing.sessionRebind);
    setDisableCooling(normalized.routing.disableCooling);
    setRequestRetry(normalized.routing.requestRetry);
    setMaxRetryCredentials(normalized.routing.maxRetryCredentials);
    setMaxRetryInterval(normalized.routing.maxRetryInterval);
    setStreamingBootstrapRetries(normalized.routing.streamingBootstrapRetries);
    setDebug(normalized.diagnostics.debug);
    setLoggingToFile(normalized.diagnostics.loggingToFile);
    setUsageStatistics(normalized.diagnostics.usageStatistics);
    setRedisRetention(normalized.diagnostics.redisRetention);
    setCodexApplyPatch(normalized.codex.codexApplyPatch);
    setCodexOptimizeMultiAgent(normalized.codex.codexOptimizeMultiAgent);
    setSavedDrafts(latest);
  }, []);

  const acceptAdvancedSnapshot = (data) => {
    // Rebase other sections field by field so a refreshed shared ETag never
    // pairs with stale untouched values or discards another section's edits.
    const edits = Object.fromEntries(Object.entries(drafts).map(([section, values]) => [section,
      Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== savedDrafts?.[section]?.[key])),
    ]));
    applyFields(data.fields, edits);
    setFields(data.fields); setFieldsEtag(data.etag);
    void loadYaml();
  };

  const loadFields = useCallback(async () => {
    try {
      const data = await fetch("/api/proxy/config-fields", { cache: "no-store" }).then((response) => response.json());
      if (!data?.ok) throw new Error(data?.error || "HTTP config-fields");
      applyFields(data.fields);
      setFields(data.fields);
      setFieldsEtag(data.etag ?? null);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, [applyFields]);

  useEffect(() => {
    void loadFields();
  }, [loadFields]);

  const loadYaml = useCallback(async () => {
    const version = ++yamlReadVersion.current;
    try {
      const data = await proxyApi.configYaml();
      if (version !== yamlReadVersion.current) return;
      setYaml(data.yaml);
      setYamlEtag(data.etag ?? null);
      setYamlDirty(false);
      setYamlError(null);
    } catch (error) {
      if (version === yamlReadVersion.current) {
        setYaml(null);
        setYamlError(error instanceof Error ? error.message : String(error));
      }
    }
  }, []);
  useEffect(() => {
    void loadYaml();
    return () => { yamlReadVersion.current += 1; };
  }, [loadYaml]);
  const revertYaml = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyField("yaml-read");
    try { await loadYaml(); }
    finally { busyRef.current = false; setBusyField(""); }
  };

  const patchFields = async (section) => {
    if (busyRef.current) return;
    busyRef.current = true;
    const submittedDraft = drafts[section];
    const patch = changedFields(submittedDraft, savedDrafts[section]);
    setBusyField(section);
    setError(null);
    setNotice(null);
    try {
      const { getLocalApiAuthHeaders } = await import("../lib/local-api-auth");
      const response = await fetch("/api/proxy/config-fields", {
        method: "PATCH",
        headers: { ...(await getLocalApiAuthHeaders()), "content-type": "application/json" },
        body: JSON.stringify({ fields: patch, etag: fieldsEtag }),
      });
      const data = await response.json().catch(() => null);
      if (!data?.ok) throw new Error(data?.error || `HTTP ${response.status}`);
      setFields(data.fields);
      setFieldsEtag(data.etag ?? null);
      setSavedDrafts((previous) => ({ ...previous, [section]: submittedDraft }));
      // Keep the YAML view in sync; it cannot be edited while a section saves.
      await loadYaml();
      onRefresh?.();
      setNotice(copy("proxy.settings.sectionSaved"));
      return true;
    } catch (e) {
      setError(configErrorMessage(e));
      // Preserve every draft on failure so the user can retry.
      return false;
    } finally {
      busyRef.current = false;
      setBusyField("");
    }
  };

  // cc-switch's settings.advanced.logConfig.openLog: reveal the proxy log
  // directory. The folder opens on the machine running the CLI server; a
  // remote browser session only sees the failure message.
  const openLogFolder = async () => {
    if (openLogBusy) return;
    setOpenLogBusy(true);
    setOpenLogError("");
    try {
      await proxyApi.openLogs();
    } catch (e) {
      setOpenLogError(copy("proxy.settings.diagnostics.openLogFailed", { error: e instanceof Error ? e.message : String(e) }));
    } finally {
      setOpenLogBusy(false);
    }
  };

  const toggleAutoStart = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyField("autostart");
    const next = !autoStart;
    setAutoStart(next);
    try {
      await proxyApi.setSettings({ autoStart: next });
    } catch (e) {
      setAutoStart(!next);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      busyRef.current = false;
      setBusyField("");
    }
  };

  const portValue = integerOrNull(port);
  const portError = portValue === undefined || portValue === null || portValue < 1 || portValue > 65535
    ? copy("proxy.settings.errors.port")
    : "";
  const hostError = !host.trim() ? copy("proxy.settings.errors.host") : "";
  const intField = (value, { min = 0, max = 4294967295 } = {}) => {
    const parsed = integerOrNull(value);
    if (parsed === undefined || parsed === null || parsed < min || parsed > max) {
      return copy("proxy.settings.errors.nonNegativeInteger");
    }
    return "";
  };
  const redisError = (() => {
    const parsed = integerOrNull(redisRetention);
    if (parsed === undefined || parsed === null || parsed < 1 || parsed > 3600) {
      return copy("proxy.settings.errors.redisRetention");
    }
    return "";
  })();

  const ttlError = sessionTtl.trim() && !validConfigDuration(sessionTtl.trim()) ? copy("proxy.settings.errors.duration") : "";
  const retryValues = [requestRetry, maxRetryCredentials, maxRetryInterval, streamingBootstrapRetries];
  const retryErrors = retryValues.map((value) => intField(value, { min: 0, max: 100000 }));

  return (
    <div className="flex flex-col gap-4">
      <UnsavedChangesGuard dirty={structuredDirty || advancedDirty || optionalDirty || yamlDirty} busy={busyField !== ""} />
      {loadError || error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2.5 text-sm text-amber-800 dark:text-amber-300">
          <span className="break-words">{error || loadError}</span>
          <button type="button" disabled={busyField !== ""} onClick={() => { void loadFields(); void loadYaml(); setError(null); }} className="shrink-0 underline">
            {copy("proxy.settings.reload")}
          </button>
        </div>
      ) : null}
      {notice ? (
        <div className="rounded-lg border border-oai-brand-200 dark:border-oai-brand-900 bg-oai-brand-50 dark:bg-oai-brand-950/40 px-3.5 py-2.5 text-sm text-oai-brand-700 dark:text-oai-brand-300">
          {notice}
        </div>
      ) : null}

      <Card>
        <Toggle
          disabled={!status || busyField !== ""}
          checked={autoStart}
          onChange={() => void toggleAutoStart()}
          label={copy("proxy.settings.autostart")}
          hint={copy("proxy.settings.autostart_hint")}
        />
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold">{copy("proxy.settings.core")}</p>
            <p className="mt-1 text-xs text-oai-gray-500 dark:text-oai-gray-400">
              {status?.core.version
                ? copy("proxy.settings.core_version", { version: status.core.version })
                : !status ? copy("proxy.state.unknown") : copy("proxy.core.missing_hint")}
            </p>
            {updateCheck ? (
              <p className={`mt-0.5 text-xs ${updateCheck.hasUpdate ? "font-medium text-amber-600 dark:text-amber-400" : "text-oai-gray-400 dark:text-oai-gray-500"}`}>
                {updateCheck.hasUpdate
                  ? copy("proxy.settings.update_available", { latest: updateCheck.latest })
                  : copy("proxy.settings.up_to_date", { latest: updateCheck.latest })}
              </p>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void loadUpdateCheck()}
              title={copy("proxy.settings.update_recheck")}
              aria-label={copy("proxy.settings.update_recheck")}
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
            <Button
              variant="secondary"
              disabled={busyField !== "" || !status}
              onClick={onInstallCore}
            >
              {copy("proxy.settings.fetch_core")}
            </Button>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button size="sm" variant="secondary" disabled={refreshingModels || busyField !== "" || !status?.core?.running} onClick={async () => {
            setRefreshingModels(true); setRefreshNotice("");
            try { const result = await proxyApi.refreshModels(); setRefreshNotice(copy(result.results.every(row => row.ok) ? "proxy.models.refreshed" : result.results.some(row => row.unsupported) ? "proxy.models.unsupported" : "proxy.models.failed")); }
            catch (error) { setRefreshNotice(configErrorMessage(String(error))); }
            finally { setRefreshingModels(false); }
          }}>{copy(refreshingModels ? "proxy.models.refreshing" : "proxy.models.refresh")}</Button>
          {refreshNotice ? <p role="status" className="text-xs text-oai-gray-500 dark:text-oai-gray-400">{refreshNotice}</p> : null}
        </div>
      </Card>

      <ProxyOptionalSettings disabled={busyField !== "" || yamlDirty} onDirty={setOptionalDirty} onBusy={value => { busyRef.current = value; setBusyField(value ? "optional" : ""); }} />
      <fieldset disabled={busyField !== "" || fields === null || yamlDirty} className="min-w-0 space-y-4">
      <AdvancedProxySettings fields={fields} etag={fieldsEtag} disabled={busyField !== "" || yamlDirty} onDirty={setAdvancedDirty} onBusy={(value) => { busyRef.current = value; setBusyField(value ? "advanced" : ""); }} onReloaded={acceptAdvancedSnapshot} onSaved={(data) => { acceptAdvancedSnapshot(data); onRefresh?.(); }} />
      {/* Network (server.host / server.port / proxy-url) */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold">{copy("proxy.settings.network.title")}</p>
            <p className="mt-1 text-xs text-oai-gray-500 dark:text-oai-gray-400">{copy("proxy.settings.network.hint")}</p>
          </div>
          <div className="flex items-center gap-2">
            {dirtySections.includes("network") ? <Button variant="ghost" size="sm" onClick={() => revertSection("network")}>{copy("proxy.action.revert")}</Button> : null}
          <Button
            disabled={Boolean(portError || hostError) || busyField !== "" || fields === null || !dirtySections.includes("network")}
            onClick={() => void patchFields("network")}
          >
            {busyField === "network" ? copy("proxy.settings.saving") : copy("proxy.action.save_config")}
          </Button>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("proxy.settings.network.host")}</span>
            <input value={host} onChange={(event) => setHost(event.currentTarget.value)} className={inputClass} />
            <span className={`block text-xs ${hostError ? "text-red-600 dark:text-red-400" : "text-oai-gray-400 dark:text-oai-gray-500"}`}>
              {hostError || copy("proxy.settings.network.hostHint")}
            </span>
          </label>
          <NumberField
            label={copy("proxy.settings.network.port")}
            hint={copy("proxy.settings.network.portHint")}
            value={port}
            onChange={setPort}
            error={portError}
          />
          <label className="block space-y-1">
            <span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("proxy.settings.network.proxyUrl")}</span>
            <input
              value={proxyUrl}
              onChange={(event) => setProxyUrl(event.currentTarget.value)}
              placeholder="socks5://127.0.0.1:1080"
              className={inputClass}
            />
            <span className="block text-xs text-oai-gray-400 dark:text-oai-gray-500">{copy("proxy.settings.network.proxyUrlHint")}</span>
          </label>
        </div>
      </Card>

      {/* Routing + retry */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold">{copy("proxy.settings.routing.title")}</p>
            <p className="mt-1 text-xs text-oai-gray-500 dark:text-oai-gray-400">{copy("proxy.settings.routing.hint")}</p>
          </div>
          <div className="flex items-center gap-2">
            {dirtySections.includes("routing") ? <Button variant="ghost" size="sm" onClick={() => revertSection("routing")}>{copy("proxy.action.revert")}</Button> : null}
          <Button
            disabled={Boolean(ttlError) || retryErrors.some(Boolean) || busyField !== "" || fields === null || !dirtySections.includes("routing")}
            onClick={() => void patchFields("routing")}
          >
            {busyField === "routing" ? copy("proxy.settings.saving") : copy("proxy.action.save_config")}
          </Button>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1"><span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("proxy.settings.native_entrypoints")}</span><input value={nativeEntrypoints} onChange={event => setNativeEntrypoints(event.target.value)} className={inputClass} /><span className="block text-xs text-oai-gray-500 dark:text-oai-gray-400">{copy("proxy.settings.native_entrypoints_hint")}</span></label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("proxy.settings.routing.strategy")}</span>
            <select value={strategy} onChange={(event) => setStrategy(event.currentTarget.value)} className={inputClass}>
              <option value="round-robin">{copy("proxy.settings.routing.roundRobin")}</option>
              <option value="fill-first">{copy("proxy.settings.routing.fillFirst")}</option>
            </select>
            <span className="block text-xs text-oai-gray-400 dark:text-oai-gray-500">{copy("proxy.settings.routing.strategyHint")}</span>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("proxy.settings.routing.sessionTtl")}</span>
            <input
              value={sessionTtl}
              onChange={(event) => setSessionTtl(event.currentTarget.value)}
              placeholder="8h"
              className={inputClass}
            />
            <span role={ttlError ? "alert" : undefined} className={`block text-xs ${ttlError ? "text-red-600 dark:text-red-400" : "text-oai-gray-500 dark:text-oai-gray-400"}`}>{ttlError || copy("proxy.settings.routing.sessionTtlHint")}</span>
          </label>
        </div>
        <div className="mt-3 space-y-3 border-t border-oai-gray-100 pt-3 dark:border-oai-gray-800">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">{copy("proxy.settings.routing.rebind")}</span>
            <select value={sessionRebind} onChange={(event) => setSessionRebind(event.currentTarget.value)} disabled={!sessionAffinity} className={inputClass}>
              <option value="any">{copy("proxy.settings.routing.rebindAny")}</option>
              <option value="quota">{copy("proxy.settings.routing.rebindQuota")}</option>
              <option value="never">{copy("proxy.settings.routing.rebindNever")}</option>
            </select>
            <span className="block text-xs text-oai-gray-400 dark:text-oai-gray-500">{copy("proxy.settings.routing.rebindHint")}</span>
          </label>
          <Toggle
            checked={sessionAffinity}
            onChange={setSessionAffinity}
            label={copy("proxy.settings.routing.affinity")}
            hint={copy("proxy.settings.routing.affinityHint")}
          />
          <Toggle
            checked={disableCooling}
            onChange={setDisableCooling}
            label={copy("proxy.settings.routing.disableCooling")}
            hint={copy("proxy.settings.routing.disableCoolingHint")}
          />
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 border-t border-oai-gray-100 pt-3 sm:grid-cols-4 dark:border-oai-gray-800">
          <NumberField
            label={copy("proxy.settings.routing.requestRetry")}
            hint={copy("proxy.settings.routing.requestRetryHint")}
            value={requestRetry}
            onChange={setRequestRetry}
            error={retryErrors[0]}
          />
          <NumberField
            label={copy("proxy.settings.routing.maxRetryCredentials")}
            hint={copy("proxy.settings.routing.maxRetryCredentialsHint")}
            value={maxRetryCredentials}
            onChange={setMaxRetryCredentials}
            error={retryErrors[1]}
          />
          <NumberField
            label={copy("proxy.settings.routing.maxRetryInterval")}
            hint={copy("proxy.settings.routing.maxRetryIntervalHint")}
            value={maxRetryInterval}
            onChange={setMaxRetryInterval}
            error={retryErrors[2]}
          />
          <NumberField
            label={copy("proxy.settings.routing.streamingBootstrapRetries")}
            hint={copy("proxy.settings.routing.streamingBootstrapRetriesHint")}
            value={streamingBootstrapRetries}
            onChange={setStreamingBootstrapRetries}
            error={retryErrors[3]}
          />
        </div>
      </Card>

      {/* Diagnostics */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold">{copy("proxy.settings.diagnostics.title")}</p>
            <p className="mt-1 text-xs text-oai-gray-500 dark:text-oai-gray-400">{copy("proxy.settings.diagnostics.hint")}</p>
          </div>
          <div className="flex items-center gap-2">
            {dirtySections.includes("diagnostics") ? <Button variant="ghost" size="sm" onClick={() => revertSection("diagnostics")}>{copy("proxy.action.revert")}</Button> : null}
          <Button
            disabled={Boolean(redisError) || busyField !== "" || fields === null || !dirtySections.includes("diagnostics")}
            onClick={() => void patchFields("diagnostics")}
          >
            {busyField === "diagnostics" ? copy("proxy.settings.saving") : copy("proxy.action.save_config")}
          </Button>
          </div>
        </div>
        <div className="mt-3 space-y-3">
          <Toggle checked={debug} onChange={setDebug} label={copy("proxy.settings.diagnostics.debug")} hint={copy("proxy.settings.diagnostics.debugHint")} />
          <Toggle checked={loggingToFile} onChange={setLoggingToFile} label={copy("proxy.settings.diagnostics.logToFile")} hint={copy("proxy.settings.diagnostics.logToFileHint")} />
          <Toggle checked={usageStatistics} onChange={setUsageStatistics} label={copy("proxy.settings.diagnostics.usageStatistics")} hint={copy("proxy.settings.diagnostics.usageStatisticsHint")} />
          <NumberField
            label={copy("proxy.settings.diagnostics.redisRetention")}
            hint={copy("proxy.settings.diagnostics.redisRetentionHint")}
            value={redisRetention}
            onChange={setRedisRetention}
            error={redisError}
          />
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold">{copy("proxy.settings.diagnostics.logDir")}</p>
              {openLogError ? <p className="mt-0.5 text-xs text-red-600 dark:text-red-400">{openLogError}</p> : null}
            </div>
            <Button variant="ghost" size="sm" disabled={openLogBusy} onClick={() => void openLogFolder()}>
              {copy("proxy.settings.diagnostics.openLog")}
            </Button>
          </div>
        </div>
      </Card>

      {/* Codex client (client.codex — core 8.0.11+) */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold">{copy("proxy.settings.codex.title")}</p>
            <p className="mt-1 text-xs text-oai-gray-500 dark:text-oai-gray-400">{copy("proxy.settings.codex.hint")}</p>
          </div>
          <div className="flex items-center gap-2">
            {dirtySections.includes("codex") ? <Button variant="ghost" size="sm" onClick={() => revertSection("codex")}>{copy("proxy.action.revert")}</Button> : null}
            <Button
              disabled={busyField !== "" || fields === null || !dirtySections.includes("codex")}
              onClick={() => void patchFields("codex")}
            >
              {busyField === "codex" ? copy("proxy.settings.saving") : copy("proxy.action.save_config")}
            </Button>
          </div>
        </div>
        <div className="mt-3 space-y-3">
          <Toggle checked={codexApplyPatch} onChange={setCodexApplyPatch} label={copy("proxy.settings.codex.applyPatch")} hint={copy("proxy.settings.codex.applyPatchHint")} />
          <Toggle checked={codexOptimizeMultiAgent} onChange={setCodexOptimizeMultiAgent} label={copy("proxy.settings.codex.optimizeMultiAgent")} hint={copy("proxy.settings.codex.optimizeMultiAgentHint")} />
        </div>
      </Card>

      </fieldset>

      {/* Raw YAML (advanced escape hatch) */}
      <Card>
        <p className="mb-3 text-xs text-oai-gray-500 dark:text-oai-gray-400">{copy("proxy.settings.edit_mode_hint")}</p>
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-semibold">{copy("proxy.settings.config")}</p>
          <div className="flex items-center gap-2">
            {yamlDirty ? (
              <button
                type="button"
                disabled={busyField !== ""}
                onClick={() => void revertYaml()}
                className="text-xs font-medium text-oai-gray-500 hover:text-oai-black dark:hover:text-white"
              >
                {copy("proxy.action.revert")}
              </button>
            ) : null}
            <Button
              disabled={!yamlDirty || busyField !== "" || structuredDirty}
              onClick={async () => {
                if (yaml === null || busyRef.current) return;
                busyRef.current = true;
                setBusyField("yaml");
                setError(null);
                try {
                  const saved = await proxyApi.putConfigYaml(yaml, yamlEtag);
                  setYamlEtag(saved.etag ?? null);
                  setYamlDirty(false);
                  await loadFields();
                  onRefresh?.();
                  setNotice(copy("proxy.settings.config_saved"));
                } catch (e) {
                  setError(e instanceof Error ? e.message : String(e));
                } finally {
                  busyRef.current = false;
                  setBusyField("");
                }
              }}
            >
              {copy("proxy.action.save_config")}
            </Button>
          </div>
        </div>
        {yamlError ? <div role="alert" className="mt-3 flex items-center justify-between gap-3 text-sm text-amber-700 dark:text-amber-300">
          <span className="break-words">{yamlError}</span>
          <Button size="sm" variant="secondary" disabled={busyField !== ""} onClick={() => void revertYaml()}>{copy("shared.action.retry")}</Button>
        </div> : null}
        <textarea
          aria-label={copy("proxy.settings.config")}
          disabled={structuredDirty || busyField !== "" || yaml === null}
          value={yaml ?? ""}
          onChange={(event) => {
            setYaml(event.currentTarget.value);
            setYamlDirty(true);
          }}
          spellCheck={false}
          rows={16}
          className="mt-3 w-full resize-y rounded-lg border border-oai-gray-200 dark:border-oai-gray-700 bg-oai-gray-50 dark:bg-oai-gray-950 p-3 font-mono text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-oai-brand-500"
          placeholder={copy("proxy.settings.config")}
        />
        <p className="mt-2 text-xs text-oai-gray-400 dark:text-oai-gray-500">{copy("proxy.settings.config_hint")}</p>
      </Card>
    </div>
  );
}
