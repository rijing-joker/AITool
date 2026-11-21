import { getLocalApiAuthHeaders } from "./local-api-auth";

export interface SessionIdentity {
  app: string;
  sessionId: string;
  sourcePath: string;
  revision?: string;
}
export interface ContentReference {
  id: string;
  length: number;
  encoding?: "json";
}
export interface SessionBlock {
  type:
    | "text"
    | "thinking"
    | "tool_call"
    | "tool_result"
    | "image"
    | "event"
    | "step";
  text?: string;
  textRef?: ContentReference;
  kind?: string;
  call?: Record<string, unknown>;
  result?: Record<string, unknown>;
  image?: Record<string, unknown>;
}
export interface SessionMessage {
  role: string;
  content: string;
  id?: string;
  turnId?: string;
  ts?: number;
  injected?: boolean;
  blocks?: SessionBlock[];
  meta?: Record<string, unknown>;
}
export type TranscriptChunk =
  | {
      type: "header";
      schemaVersion: 2;
      revision: string;
      total: number;
      usage?: unknown;
      turns: unknown[];
    }
  | { type: "messages"; start: number; messages: SessionMessage[] }
  | { type: "done"; revision: string }
  | { type: "error"; error: string };
export async function sessionRequest(
  path: string,
  body?: unknown,
  method = "POST",
  signal?: AbortSignal,
) {
  const response = await fetch(
    `/api/cli-sessions${path}`,
    body === undefined
      ? { cache: "no-store", signal, ...(method === "GET" ? { headers: await getLocalApiAuthHeaders() } : {}) }
      : {
          method,
          signal,
          headers: {
            ...(await getLocalApiAuthHeaders()),
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        },
  );
  const data = await response.json();
  if (!response.ok || !data.ok)
    throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}
export async function streamSession(
  params: URLSearchParams,
  signal: AbortSignal,
  onChunk: (chunk: TranscriptChunk) => void,
) {
  const response = await fetch(`/api/cli-sessions/stream?${params}`, {
    signal,
    cache: "no-store",
  });
  if (
    response.status === 404 ||
    !response.body ||
    !response.headers?.get("content-type")?.includes("ndjson")
  )
    return false;
  if (!response.ok) throw new Error((await response.json()).error);
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let pending = "",
    complete = false,
    revision = "",
    next = 0,
    total: number | null = null;
  try {
    while (true) {
      const value = await reader.read();
      pending += decoder.decode(value.value, { stream: !value.done });
      let newline: number;
      while ((newline = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, newline);
        pending = pending.slice(newline + 1);
        if (!line) continue;
        const chunk = JSON.parse(line) as TranscriptChunk;
        if (chunk.type === "error") throw new Error(chunk.error);
        if (chunk.type === "header") {
          if (revision) throw new Error("Duplicate session header");
          revision = chunk.revision;
          total = chunk.total;
        }
        if (chunk.type === "messages") {
          if (!revision || chunk.start !== next)
            throw new Error("Invalid session stream order");
          next += chunk.messages.length;
        }
        if (chunk.type === "done") {
          if (chunk.revision !== revision || next !== total)
            throw new Error("Session changed during reading");
          complete = true;
        }
        if (!signal.aborted) onChunk(chunk);
      }
      if (value.done) break;
    }
    if (!complete || pending.trim())
      throw new Error("Session stream interrupted; reload the session");
    return true;
  } finally {
    if (signal.aborted) await reader.cancel();
    reader.releaseLock();
  }
}
