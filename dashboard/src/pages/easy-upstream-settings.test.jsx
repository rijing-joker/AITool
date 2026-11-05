import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdvancedProxySettings } from "./advanced-proxy-settings";
import { ProxyOptionalSettings } from "./proxy-optional-settings";
import { SkillFileReader } from "./skill-file-reader";
vi.mock("../lib/copy", () => ({ copy: (key, vars) => vars?.size ? `${vars.size} bytes` : key }));
vi.mock("../lib/local-api-auth", () => ({ getLocalApiAuthHeaders: async () => ({}) }));
vi.mock("../lib/proxy-api", () => ({ configErrorMessage: error => error.message }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it("native zero bootstrap timeout allows an unrelated save and conflicts preserve drafts", async () => {
  const fetchImpl = vi.fn(async () => ({ json: async () => ({ ok: false, error: "PROXY_CONFIG_CONFLICT" }) })); vi.stubGlobal("fetch", fetchImpl);
  render(<AdvancedProxySettings fields={{ "upstream.codex.stream-bootstrap-timeout": "0" }} etag={'"fixture"'} />);
  fireEvent.click(screen.getByText("proxy.advanced.title")); const input = screen.getByRole("textbox", { name: "proxy.advanced.searchTtl" }); fireEvent.change(input, { target: { value: "24h" } });
  const save = screen.getByRole("button", { name: "shared.action.save" }); expect(save.disabled).toBe(false); fireEvent.click(save); await screen.findByRole("alert"); expect(input.value).toBe("24h"); expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ fields: { "client.codex.web-search-result-cache.ttl": "24h" }, etag: '"fixture"' });
});
it("advanced reload keeps edited and cleared fields, refreshes untouched values and saves with the new revision", async () => {
  const latest = { "client.codex.web-search-result-cache.ttl": "2h", "client.codex.web-search-result-cache.limit": 100, "server.response-compression.min-bytes": 4096 };
  let writes = 0;
  const fetchImpl = vi.fn(async (_url, options) => ({ json: async () => {
    if (options.method === "PATCH") {
      if (++writes === 1) return { ok: false, error: "PROXY_CONFIG_CONFLICT" };
      return { ok: true, fields: { ...latest, ...JSON.parse(options.body).fields }, etag: '"saved"' };
    }
    return { ok: true, fields: latest, etag: '"latest"' };
  } }));
  vi.stubGlobal("fetch", fetchImpl);
  const onReloaded = vi.fn();
  render(<AdvancedProxySettings fields={{ "client.codex.web-search-result-cache.ttl": "1h", "client.codex.web-search-result-cache.limit": 10 }} etag={'"old"'} onReloaded={onReloaded} />);
  fireEvent.click(screen.getByText("proxy.advanced.title"));
  const ttl = screen.getByRole("textbox", { name: "proxy.advanced.searchTtl" });
  const limit = screen.getByRole("textbox", { name: "proxy.advanced.searchLimit" });
  fireEvent.change(ttl, { target: { value: "24h" } }); fireEvent.change(limit, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "shared.action.save" }));
  await screen.findByRole("alert");
  expect(screen.getByRole("button", { name: "shared.action.save" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "proxy.advanced.reload_keep" }));
  await screen.findByText("proxy.advanced.reloaded");
  expect(ttl).toHaveValue("24h"); expect(limit).toHaveValue("");
  expect(screen.getByRole("textbox", { name: "proxy.advanced.compressionMin" })).toHaveValue("4096");
  expect(onReloaded).toHaveBeenCalledWith({ ok: true, fields: latest, etag: '"latest"' });
  expect(writes).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: "shared.action.save" }));
  await screen.findByText("proxy.settings.sectionSaved");
  expect(JSON.parse(fetchImpl.mock.calls.at(-1)[1].body)).toEqual({ fields: { "client.codex.web-search-result-cache.ttl": "24h", "client.codex.web-search-result-cache.limit": null }, etag: '"latest"' });
  expect(ttl).toHaveValue("24h");
  expect(screen.getByRole("button", { name: "shared.action.save" })).toBeDisabled();
});
it("failed advanced reloads retain the draft and block stale saves while all requests remain single flight", async () => {
  let completeReload;
  const onReloaded = vi.fn();
  const fetchImpl = vi.fn(async (_url, options) => options.method === "PATCH"
    ? { json: async () => ({ ok: false, error: "PROXY_CONFIG_CONFLICT" }) }
    : new Promise(resolve => { completeReload = resolve; }));
  vi.stubGlobal("fetch", fetchImpl);
  render(<AdvancedProxySettings fields={{}} etag={'"old"'} onReloaded={onReloaded} />);
  fireEvent.click(screen.getByText("proxy.advanced.title"));
  const ttl = screen.getByRole("textbox", { name: "proxy.advanced.searchTtl" });
  fireEvent.change(ttl, { target: { value: "24h" } });
  const save = screen.getByRole("button", { name: "shared.action.save" });
  fireEvent.click(save); fireEvent.click(save);
  await screen.findByRole("alert");
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  const reload = screen.getByRole("button", { name: "proxy.advanced.reload_keep" });
  fireEvent.click(reload); fireEvent.click(reload); fireEvent.click(save);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect(ttl).toBeDisabled();
  completeReload({ json: async () => ({ ok: false, error: "Reload failed" }) });
  await screen.findByText("Reload failed");
  expect(ttl).toHaveValue("24h"); expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "proxy.advanced.reload_keep" }));
  completeReload({ json: async () => ({ ok: true, fields: { "client.codex.web-search-result-cache.ttl": "9h" } }) });
  await screen.findByText("PROXY_CONFIG_REVISION_REQUIRED");
  expect(ttl).toHaveValue("24h"); expect(save).toBeDisabled(); expect(onReloaded).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "proxy.action.revert" }));
  expect(ttl).toHaveValue("");
  expect(screen.getByRole("button", { name: "proxy.advanced.reload_keep" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "proxy.advanced.reload_keep" }));
  completeReload({ json: async () => ({ ok: true, fields: { "client.codex.web-search-result-cache.ttl": "9h" }, etag: '"latest"' }) });
  await screen.findByText("proxy.advanced.reloaded");
  expect(ttl).toHaveValue("9h"); expect(save).toBeDisabled();
});
it("a dirty advanced draft keeps its original revision when another section refreshes props", async () => {
  const fetchImpl = vi.fn(async () => ({ json: async () => ({ ok: false, error: "PROXY_CONFIG_CONFLICT" }) }));
  vi.stubGlobal("fetch", fetchImpl);
  const view = render(<AdvancedProxySettings fields={{}} etag={'"old"'} />);
  fireEvent.click(screen.getByText("proxy.advanced.title"));
  const ttl = screen.getByRole("textbox", { name: "proxy.advanced.searchTtl" });
  fireEvent.change(ttl, { target: { value: "24h" } });
  view.rerender(<AdvancedProxySettings fields={{ "client.codex.web-search-result-cache.ttl": "8h" }} etag={'"external"'} />);
  fireEvent.click(screen.getByRole("button", { name: "shared.action.save" }));
  await screen.findByRole("alert");
  expect(ttl).toHaveValue("24h");
  expect(JSON.parse(fetchImpl.mock.calls[0][1].body).etag).toBe('"old"');
});
it("TLS settings load only on demand and preserve changed paths after a revision conflict", async () => {
  const tls = { enabled: false, host: "127.0.0.1", port: 8443, certPath: "", keyPath: "", allowRemote: false, running: false, revision: "r1" }; const fetchImpl = vi.fn(async (_url, options) => ({ json: async () => options.method === "POST" ? ({ ok: false, error: "TLS settings changed; reload before saving" }) : ({ ok: true, tls }) })); vi.stubGlobal("fetch", fetchImpl);
  render(<ProxyOptionalSettings />); expect(fetchImpl).not.toHaveBeenCalled(); fireEvent.click(screen.getByText("proxy.optional.tls.title")); await screen.findByRole("textbox", { name: "proxy.optional.tls.certPath" }); const field = screen.getByRole("textbox", { name: "proxy.optional.tls.certPath" }); fireEvent.change(field, { target: { value: "/synthetic/cert.pem" } }); fireEvent.click(screen.getByRole("button", { name: "proxy.optional.apply" })); await screen.findByRole("alert"); expect(field.value).toBe("/synthetic/cert.pem");
});
it("Skill tree collapses directories, reads a bounded revision and offers reload on stale content", async () => {
  const fetchImpl = vi.fn(async url => ({ ok: true, json: async () => url.includes("mode=file&") ? ({ ok: false, error: "Skill file changed; reload" }) : ({ files: [{ path: "reference/example.md", size: 12, revision: "r1" }], truncated: false }) })); vi.stubGlobal("fetch", fetchImpl);
  render(<SkillFileReader skill={{ id: "synthetic", managed: true, targets: [] }} />); await screen.findByText("example.md"); fireEvent.click(screen.getByRole("button", { name: "example.md 12 bytes" })); await screen.findByRole("alert"); expect(fetchImpl.mock.calls[1][0]).toContain("revision=r1"); fireEvent.click(screen.getByRole("button", { name: "proxy.settings.reload" })); await waitFor(() => expect(screen.queryByRole("alert")).toBeNull()); expect(screen.getByText("reference").closest("details").open).toBe(true);
});
