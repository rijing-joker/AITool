import { isPageVisible } from "../lib/page-visibility";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, RefreshCw, X } from "lucide-react";
import { copy } from "../lib/copy";
import { providerSwitchApi } from "../lib/provider-switch-api";
import { useQuotaDisplayMode, QUOTA_DISPLAY_MODES } from "../lib/quota-display";
import { OllamaProviderQuota } from "./ollama-provider-quota";

// Per-provider quota line (cc-switch's QuotaLines / quotaRules): renders what
// is LEFT per window (or what is used under the "used" display mode), colored
// on the number only — green while healthy, orange under 20%, red when used
// up; a click re-queries through the server's cache. Only providers whose
// base URL matches a supported plan provider (row.quotaProvider) render.

// Click-refresh feedback (cc-switch a7d3825): a request often settles in well
// under a second, so the icon spins for at least MIN_REFRESH_SPIN_MS and then
// shows a check or a cross for REFRESH_RESULT_MS before going back to idle.
const MIN_REFRESH_SPIN_MS = 600;
const REFRESH_RESULT_MS = 1000;
// Background quota refresh cadence: the server caches each answer for 60s.
const QUOTA_AUTO_REFRESH_MS = 60_000;

const TIER_LABEL_KEYS = {
  five_hour: "pswitch.quota.tier.five_hour",
  weekly: "pswitch.quota.tier.weekly",
  monthly: "pswitch.quota.tier.monthly",
  mcp: "proxy.zai.mcp",
};

function countdown(resetAt, now) {
  if (!resetAt) return null;
  const diffMs = new Date(resetAt).getTime() - now;
  if (!Number.isFinite(diffMs) || diffMs <= 0) return null;
  const hours = Math.floor(diffMs / (60 * 60 * 1000));
  const minutes = Math.floor((diffMs % (60 * 60 * 1000)) / (60 * 1000));
  if (hours > 24) return `${Math.floor(hours / 24)}d${hours % 24}h`;
  if (hours > 0) return `${hours}h${minutes}m`;
  return `${minutes}m`;
}

// Command Code credits: monthly/purchased/free are the REMAINING pools and
// spent is the period cost, so the visible balance is the sum of the pools.
function creditsRemaining(credits) {
  if (!credits || typeof credits !== "object") return null;
  const sum = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
  const total = sum(credits.monthly) + sum(credits.purchased) + sum(credits.free);
  if (total <= 0) return null;
  return Math.round(total * 10) / 10;
}

// Precomputed so the JSX text scan never sees a bare ternary chain in braces.
function RefreshIcon({ phase, busy }) {
  if (phase === "ok") { return <Check size={12} aria-hidden="true" className="text-emerald-600 dark:text-emerald-400" />; }
  if (phase === "failed") { return <X size={12} aria-hidden="true" className="text-red-500" />; }
  return (
    <RefreshCw
      size={11}
      aria-hidden="true"
      className={phase === "spinning" || busy ? "animate-spin motion-reduce:animate-none" : ""}
    />
  );
}

export function ProviderQuotaLine({ app, provider }) {
  return provider.quotaProvider === "ollama_cloud" ? <OllamaProviderQuota app={app} provider={provider} /> : <RegularProviderQuotaLine app={app} provider={provider} />;
}

function RegularProviderQuotaLine({ app, provider }) {
  const [quota, setQuota] = useState(null);
  const [loading, setLoading] = useState(false);
  // idle | spinning | ok | failed — driven by explicit click-refreshes only;
  // background/mount loads keep the plain dim behavior.
  const [refreshPhase, setRefreshPhase] = useState("idle");
  const [now, setNow] = useState(() => Date.now());
  const [quotaDisplayMode] = useQuotaDisplayMode();
  const refreshTimerRef = useRef(null);
  const requestRef = useRef(0);
  const providerId = provider.id;
  const grouped = provider.quotaProvider === "balance_groups";

  useEffect(() => () => clearTimeout(refreshTimerRef.current), []);

  const load = useCallback(async (nocache = false) => {
    const requestId = ++requestRef.current;
    setLoading(true);
    try {
      const response = await providerSwitchApi.getQuota(app, providerId, { nocache, ...(grouped ? { custom: true } : {}) });
      if (requestId !== requestRef.current) return false;
      setQuota(response.quota ?? null);
      setNow(Date.now());
      return response.quota?.ok === true && !response.quota.stale;
    } catch {
      if (requestId === requestRef.current) setQuota({ ok: false, provider: "", error: "network" });
      return false;
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [app, providerId, grouped, provider.updatedAt]);

  const refreshPhaseRef = useRef("idle");
  const refreshClicked = useCallback(async () => {
    // Phase machine lives on a ref: StrictMode replays state updaters, so the
    // click handler itself must stay free of setState-updater side effects.
    if (refreshPhaseRef.current === "spinning") return;
    refreshPhaseRef.current = "spinning";
    setRefreshPhase("spinning");
    const startedAt = Date.now();
    const ok = await load(true);
    refreshTimerRef.current = setTimeout(() => {
      refreshPhaseRef.current = ok ? "ok" : "failed";
      setRefreshPhase(ok ? "ok" : "failed");
      refreshTimerRef.current = setTimeout(() => {
        refreshPhaseRef.current = "idle";
        setRefreshPhase("idle");
      }, REFRESH_RESULT_MS);
    }, Math.max(0, MIN_REFRESH_SPIN_MS - (Date.now() - startedAt)));
  }, [load]);

  useEffect(() => {
    setQuota(null);
    if (provider.quotaProvider) void load();
    return () => { requestRef.current++; };
  }, [load, provider.quotaProvider]);

  // Auto-refresh while the tab is visible (cc-switch's per-provider
  // auto-query interval, adapted to the dashboard's shared cache: the server
  // holds each quota for 60s, so polling faster only burns requests). Cached
  // loads are cheap and never trip the click-refresh phase machine.
  const autoLoadRef = useRef(false);
  useEffect(() => {
    if (!provider.quotaProvider) return undefined;
    const poll = () => {
      if (!isPageVisible()) return;
      if (autoLoadRef.current || refreshPhaseRef.current === "spinning") return;
      autoLoadRef.current = true;
      void load().finally(() => {
        autoLoadRef.current = false;
      });
    };
    const timer = setInterval(poll, QUOTA_AUTO_REFRESH_MS);
    window.addEventListener("page:visibility", poll);
    return () => { clearInterval(timer); window.removeEventListener("page:visibility", poll); };
  }, [load, provider.quotaProvider]);

  // Keep the reset countdowns live without re-querying the server.
  useEffect(() => {
    if (!quota?.ok) return undefined;
    const timer = setInterval(() => { if (isPageVisible()) setNow(Date.now()); }, 30_000);
    return () => clearInterval(timer);
  }, [quota?.ok]);

  if (!provider.quotaProvider) return null;

  const tiers = quota?.ok ? quota.tiers ?? [] : [];
  // Colored on the number only (cc-switch 0be33a8): the label stays quiet and
  // the warning threshold keys off what is LEFT even in "used" display mode.
  const tierTone = (left) => {
    if (left <= 0) return "font-medium text-red-600 dark:text-red-400";
    if (left < 20) return "font-medium text-amber-600 dark:text-amber-400";
    return "font-medium text-emerald-600 dark:text-emerald-400";
  };

  let content;
  if (quota === null) {
    content = (
      <span className="inline-flex items-center gap-1 text-oai-gray-400" role="status">
        <RefreshCw size={11} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        {copy("pswitch.quota.loading")}
      </span>
    );
  } else if (!quota.ok) {
    content = (
      <button
        type="button"
        onClick={() => void refreshClicked()}
        aria-disabled={refreshPhase === "spinning"}
        className="min-h-6 inline-flex items-center gap-1 font-medium text-red-600 dark:text-red-400 disabled:opacity-40"
        title={quota.error || undefined}
      >
        <RefreshCw
          size={11}
          aria-hidden="true"
          className={refreshPhase === "failed" ? "hidden" : refreshPhase === "spinning" ? "animate-spin motion-reduce:animate-none" : ""}
        />
        {refreshPhase === "failed" ? <X size={11} aria-hidden="true" /> : null}
        {quota.credentialStatus === "expired"
          ? copy("pswitch.quota.expired")
          : copy("pswitch.quota.error")}
      </button>
    );
  } else {
    content = (
      <>
        {tiers.map((tier) => {
          const left = Math.max(0, Math.round(100 - (tier.used_percent ?? 0)));
          const showUsed = quotaDisplayMode === QUOTA_DISPLAY_MODES.USED;
          const shown = showUsed ? 100 - left : left;
          const reset = countdown(tier.reset_at, now);
          return (
            <span
              key={tier.id}
              className="inline-flex items-center gap-1 tabular-nums text-oai-gray-500 dark:text-oai-gray-400"
              title={tier.reset_at ? `${copy("pswitch.quota.reset_in", { time: reset ?? "—" })} (${new Date(tier.reset_at).toLocaleString()})` : undefined}
            >
              {copy(TIER_LABEL_KEYS[tier.id] ?? "proxy.zai.unknown")}
              <span className={tierTone(left)}>
                {copy(showUsed ? "pswitch.quota.used" : "pswitch.quota.left", { value: shown })}
              </span>
              {reset ? (
                <span className="text-oai-gray-400 dark:text-oai-gray-500">
                  · {copy("pswitch.quota.reset_in", { time: reset })}
                </span>
              ) : null}
            </span>
          );
        })}
        {creditsRemaining(quota.credits) !== null ? (
          <span
            className="inline-flex items-center gap-1 tabular-nums text-oai-gray-500 dark:text-oai-gray-400"
            title={copy("pswitch.quota.credits_breakdown", {
              monthly: quota.credits.monthly ?? 0,
              purchased: quota.credits.purchased ?? 0,
              free: quota.credits.free ?? 0,
            })}
          >
            {copy("pswitch.quota.credits", { value: creditsRemaining(quota.credits) })}
          </span>
        ) : null}
        {Array.isArray(quota.balances)
          ? quota.balances.map((line, index) => (
            <span
              key={`${line.label}-${index}`}
              className={`inline-flex items-center gap-1 tabular-nums ${line.isValid && (line.remaining == null || Number(line.remaining) > 0) ? "text-oai-gray-500 dark:text-oai-gray-400" : "font-medium text-red-600 dark:text-red-400"}`}
              title={line.invalidMessage || undefined}
            >
              {line.remainingKind === "keyLimit"
                ? copy("pswitch.quota.key_limit", { label: line.label, value: line.remaining, total: line.total, unit: line.unit })
                : line.remainingKind === "keyUsage"
                  ? copy("pswitch.quota.key_usage", { label: line.label, used: line.used, unit: line.unit })
                  : copy("pswitch.quota.balance", { label: line.label, value: line.remaining, unit: line.unit })}
              {line.granted != null && line.toppedUp != null ? <span className="text-xs">{copy("pswitch.quota.balance_parts", { granted: line.granted, toppedUp: line.toppedUp, unit: line.unit })}</span> : null}
            </span>
          ))
          : null}
        {quota.balanceGroups?.map(group => {
          const used = group.used?.toLocaleString();
          const limit = group.limit?.toLocaleString();
          const reset = countdown(group.resetAt, now);
          return (
            <span key={group.label} className="max-w-full break-words tabular-nums text-oai-gray-600 dark:text-oai-gray-400"
              title={group.models.length ? group.models.join(", ") : undefined}>
              <strong className="font-medium">{group.label}</strong>{" "}
              {used != null && limit != null ? copy("pswitch.quota_groups.usage", { used, limit }) : copy("pswitch.quota_groups.unknown")}
              {reset ? <span className="ms-1">{copy("pswitch.quota.reset_in", { time: reset })}</span> : null}
            </span>
          );
        })}
        {quota.stale && quota.checkedAt ? <span className="text-amber-700 dark:text-amber-300" role="status">
          {copy("pswitch.quota_groups.last_checked", { time: new Date(quota.checkedAt).toLocaleString() })}
        </span> : null}
        {quota.booster ? <span className="tabular-nums text-oai-gray-600 dark:text-oai-gray-400">{copy("quota.kimi.booster", { value: quota.booster.remaining, unit: quota.booster.unit })}</span> : null}
        {quota.plan ? (
          <span className="text-oai-gray-400" title={quota.status || undefined}>{quota.plan}</span>
        ) : null}
        <button
          type="button"
          onClick={() => void refreshClicked()}
          aria-disabled={refreshPhase === "spinning"}
          aria-label={copy("pswitch.quota.refresh")}
          title={copy("pswitch.quota.refresh")}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-oai-gray-400 hover:bg-oai-gray-100 hover:text-oai-gray-600 aria-disabled:opacity-40 dark:hover:bg-oai-gray-800"
        >
          <RefreshIcon phase={refreshPhase} busy={loading} />
        </button>
      </>
    );
  }

  const canRetryAt = now < Date.parse(quota?.retryAt);
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs leading-5">
      {content}
      {canRetryAt ? <span className="text-oai-gray-600 dark:text-oai-gray-400">
        {copy("pswitch.quota_groups.retry_after", { time: new Date(quota.retryAt).toLocaleTimeString() })}
      </span> : null}
    </div>
  );
}
