import React, { useEffect, useRef, useState } from "react";
import { Button } from "../ui/components";
import { copy } from "../lib/copy";
import { cloudPlanApi } from "../lib/cloud-plan-api";
import { CloudQuotaFacts, cloudPlanError } from "./cloud-plan-panel";

export function OllamaProviderQuota({ app, provider }) {
  const [result, setResult] = useState(null), [error, setError] = useState(""), [loading, setLoading] = useState(false);
  const generation = useRef(0), controller = useRef(null), pending = useRef(false);
  useEffect(() => {
    generation.current++; controller.current?.abort(); pending.current = false; setResult(null); setError(""); setLoading(false);
    return () => { generation.current++; controller.current?.abort(); };
  }, [app, provider.id, provider.quotaRevision]);
  const query = async () => {
    if (pending.current) return;
    pending.current = true; setLoading(true); setError(""); const own = ++generation.current, abort = new AbortController(); controller.current = abort;
    try {
      const value = await cloudPlanApi.provider(app, provider.id, provider.quotaRevision, abort.signal);
      if (own !== generation.current) return;
      if (!value.quota.ok) setError(cloudPlanError({ code: value.quota.errorCode }));
      else setResult(value.quota);
    } catch (failure) { if (own === generation.current) setError(/CHANGED/.test(failure.code || "") ? copy("cloud_plans.provider_changed") : cloudPlanError(failure)); }
    finally { if (own === generation.current) { pending.current = false; setLoading(false); } }
  };
  return <div className="mt-3 space-y-2">
    <Button variant="secondary" disabled={loading || !provider.quotaRevision} onClick={() => void query()}>{copy("cloud_plans.query")}</Button>
    {loading ? <p role="status" className="text-xs text-oai-gray-600 dark:text-oai-gray-300">{copy("cloud_plans.phase.querying")}</p> : null}
    {error ? <p role="alert" className="break-words text-sm leading-6 text-amber-800 dark:text-amber-300">{error}</p> : null}
    {result && error ? <p className="text-xs leading-5 text-amber-800 dark:text-amber-300">{copy("cloud_plans.provider_stale")}</p> : null}
    <CloudQuotaFacts quota={result} />
    {!result && !loading ? <p className="text-xs leading-5 text-oai-gray-600 dark:text-oai-gray-300">{copy("cloud_plans.provider_hint")}</p> : null}
  </div>;
}
