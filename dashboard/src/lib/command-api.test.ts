import { afterEach, expect, it, vi } from "vitest";
import { commandApi, CommandApiError } from "./command-api";
vi.mock("./local-api-auth", () => ({ getLocalApiAuthHeaders: async () => ({ "x-tokentracker-local-auth": "fixture-private-auth" }) }));
afterEach(() => vi.unstubAllGlobals());
it("carries local auth, scope and CAS revision, URL-encodes ids and preserves abort", async () => {
  const fetcher = vi.fn(async (_url: unknown, _options?: RequestInit) => new Response(JSON.stringify({ ok: true }))); vi.stubGlobal("fetch", fetcher);
  const signal = new AbortController().signal;
  await commandApi.list(signal); await commandApi.get("id/path", signal); await commandApi.save({ name: "review", description: "", prompt: "Body", apps: [] }, '"revision"', "scope", signal);
  expect(fetcher.mock.calls[0]).toEqual(["/api/provider-switch/commands", expect.objectContaining({ signal, cache: "no-store", headers: { "x-tokentracker-local-auth": "fixture-private-auth" } })]);
  expect(fetcher.mock.calls[1][0]).toBe("/api/provider-switch/commands/id%2Fpath");
  expect(JSON.parse(fetcher.mock.calls[2][1]?.body as string)).toMatchObject({ scope: "scope", revision: '"revision"' });
});
it("exposes typed conflict facts and refuses malformed successful responses", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: "COMMAND_SCOPE_CHANGED" }), { status: 409 })).mockResolvedValueOnce(new Response("bad")));
  await expect(commandApi.list()).rejects.toMatchObject({ code: "COMMAND_SCOPE_CHANGED", status: 409 });
  await expect(commandApi.list()).rejects.toBeInstanceOf(CommandApiError);
});
