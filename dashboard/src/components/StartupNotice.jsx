import React, { useEffect, useState } from "react";
import { copy } from "../lib/copy";
export function StartupNotice() {
  const [phase, setPhase] = useState("ready");
  useEffect(() => {
    let cancelled = false, timer;
    const poll = async () => {
      try {
        const response = await fetch("/api/health", { cache: "no-store" });
        if (!response.ok) return;
        const data = await response.json();
        if (cancelled) return;
        const next = data.initialization?.phase || "ready";
        setPhase(next);
        if (next === "initializing") timer = setTimeout(poll, 2000);
      } catch { /* Hosted dashboards have no local startup state. */ }
    };
    void poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);
  return phase === "ready" ? null : <div role="status" className="px-4 py-2 text-sm text-oai-gray-600 dark:text-oai-gray-300 bg-oai-gray-50 dark:bg-oai-gray-900">{copy(phase === "failed" ? "startup.failed" : "startup.initializing")}</div>;
}
