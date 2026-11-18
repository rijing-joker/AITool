import React from "react";
import { copy } from "../../../lib/copy";

export function SessionPerformance({ performance, className = "", focusable = false, native = false, mixed = false }) {
  const speed = Number(performance?.estimated_tokens_per_second);
  const count = Number(performance?.estimated_request_count || 0);
  if (!Number.isFinite(speed) || speed <= 0 || count <= 0) return null;
  const method = copy(mixed ? "sessions.performance.mixed_method" : native ? "sessions.performance.native_method" : "sessions.performance.method");
  return (
    <span
      tabIndex={focusable ? 0 : undefined}
      aria-label={`${copy("sessions.performance.speed", { speed: Number(speed.toFixed(1)) })}; ${copy("sessions.performance.samples", { count })}; ${method}`}
      className={`rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 ${className}`}
      title={`${copy("sessions.performance.samples", { count })}\n${method}`}
    >
      {copy("sessions.performance.speed", { speed: Number(speed.toFixed(1)) })}
    </span>
  );
}
