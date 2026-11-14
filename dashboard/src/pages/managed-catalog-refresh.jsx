import React, { useRef, useState } from "react";
import { copy } from "../lib/copy";
import { getLocalApiAuthHeaders } from "../lib/local-api-auth";
import { Button } from "../ui/components";
export function ManagedCatalogRefresh({ onRefreshed }) {
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(""), [error, setError] = useState("");
  const operation = useRef(false);
  const run = async () => {
    if (operation.current) return; operation.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/provider-switch/codex/catalog/refresh", { method: "POST", headers: await getLocalApiAuthHeaders() });
      const data = await response.json(); if (!response.ok || !data.ok || data.reason === "refreshFailed") throw new Error(data.error || copy("pswitch.catalog.refresh_failed"));
      const partial = data.results.some(row => !row.ok);
      setNotice(copy(data.synced ? "pswitch.catalog.refreshed" : "pswitch.catalog.refreshed_unmanaged", { count: data.added || 0 }) + (partial ? ` ${copy("pswitch.catalog.refresh_partial")}` : ""));
      await onRefreshed?.();
    } catch (reason) { setError(reason.message); } finally { operation.current = false; setBusy(false); }
  };
  return <div className="mb-4 space-y-2"><Button variant="secondary" size="sm" disabled={busy} onClick={() => void run()}>{copy(busy ? "pswitch.models.fetching" : "pswitch.catalog.refresh")}</Button>{notice ? <p role="status" className="text-xs text-oai-gray-600 dark:text-oai-gray-400">{notice}</p> : null}{error ? <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p> : null}</div>;
}
