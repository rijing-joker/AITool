import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SettingsTab } from "./settings-tab";

vi.mock("../lib/copy", () => ({ copy: (key) => key }));
vi.mock("../lib/local-api-auth", () => ({ getLocalApiAuthHeaders: async () => ({}) }));
vi.mock("../lib/proxy-api", async importOriginal => ({ ...(await importOriginal()), proxyApi: { configYaml: async () => ({ yaml: "server: {}", etag: '"initial"' }) } }));
let fields, failSave, revision;
beforeEach(() => {
  fields = { "server.host": "127.0.0.1", "server.port": 8318, "routing.retry.request-retry": 0 };
  failSave = false;
  revision = '"initial"';
  vi.stubGlobal("fetch", vi.fn(async (_url, options) => {
    if (options?.method === "PATCH") {
      if (failSave) return { json: async () => ({ ok: false, error: typeof failSave === "string" ? failSave : "Save failed" }) };
      expect(JSON.parse(options.body).etag).toBe(revision);
      Object.assign(fields, JSON.parse(options.body).fields);
      revision = '"saved"';
    }
    return { json: async () => ({ ok: true, fields, etag: revision }) };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
async function setup() {
  const router = createMemoryRouter([
    { path: "/settings", element: <SettingsTab status={{ core: { autoStart: true, version: "1" } }} /> },
    { path: "/other", element: <div>{"Destination"}</div> },
  ], { initialEntries: ["/settings"] });
  render(<RouterProvider router={router} />);
  const port = screen.getByRole("textbox", { name: /^proxy.settings.network.port/ });
  await waitFor(() => expect(port).toHaveValue("8318"));
  return { router, port, retry: screen.getByRole("textbox", { name: /^proxy.settings.routing.requestRetry/ }) };
}
it("saving one section preserves another section's dirty values and can save them later", async () => {
  const { port, retry } = await setup();
  fireEvent.change(port, { target: { value: "8320" } });
  fireEvent.change(retry, { target: { value: "5" } });
  fireEvent.click(screen.getAllByRole("button", { name: "proxy.action.save_config" })[0]);
  await screen.findByText("proxy.settings.sectionSaved");
  expect(fields["server.port"]).toBe(8320);
  expect(JSON.parse(fetch.mock.calls.find(([, opts]) => opts?.method === "PATCH")[1].body).fields).toEqual({ "server.port": 8320 });
  expect(retry).toHaveValue("5");
  expect(fields["routing.retry.request-retry"]).toBe(0);
  fireEvent.click(screen.getAllByRole("button", { name: "proxy.action.save_config" })[1]);
  await waitFor(() => expect(fields["routing.retry.request-retry"]).toBe(5));
});
it("failed saves retain the draft for retry", async () => {
  const { port } = await setup();
  fireEvent.change(port, { target: { value: "8320" } });
  failSave = true;
  fireEvent.click(screen.getAllByRole("button", { name: "proxy.action.save_config" })[0]);
  await screen.findByText("Save failed");
  expect(port).toHaveValue("8320");
  expect(fields["server.port"]).toBe(8318);
});
it("conflicts keep edits visible until the user reloads the latest revision", async () => {
  const { port } = await setup();
  fireEvent.change(port, { target: { value: "8320" } });
  failSave = "PROXY_CONFIG_CONFLICT";
  fields["server.port"] = 8400;
  revision = '"external"';
  fireEvent.click(screen.getAllByRole("button", { name: "proxy.action.save_config" })[0]);
  await screen.findByText("proxy.settings.conflict");
  expect(port).toHaveValue("8320");
  fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "proxy.settings.reload" }));
  await waitFor(() => expect(port).toHaveValue("8400"));
  failSave = false;
  fireEvent.change(port, { target: { value: "8401" } });
  fireEvent.click(screen.getAllByRole("button", { name: "proxy.action.save_config" })[0]);
  await waitFor(() => expect(fields["server.port"]).toBe(8401));
});
it("codex client section loads and saves both client.codex fields", async () => {
  fields["client.codex.optimize-multi-agent-v2"] = true;
  await setup();
  const optimize = screen.getByRole("switch", { name: "proxy.settings.codex.optimizeMultiAgent" });
  await waitFor(() => expect(optimize).toBeChecked());
  const applyPatch = screen.getByRole("switch", { name: "proxy.settings.codex.applyPatch" });
  expect(applyPatch).not.toBeChecked();
  fireEvent.click(applyPatch);
  // save buttons order: network, routing, diagnostics, codex, yaml
  fireEvent.click(screen.getAllByRole("button", { name: "proxy.action.save_config" })[3]);
  await screen.findByText("proxy.settings.sectionSaved");
  expect(fields["client.codex.enable-apply-patch"]).toBe(true);
  expect(fields["client.codex.optimize-multi-agent-v2"]).toBe(true);
});
it("blocks navigation until the user explicitly discards the draft", async () => {
  const { router, port } = await setup();
  fireEvent.change(port, { target: { value: "8320" } });
  await act(async () => { await router.navigate("/other"); });
  await screen.findByRole("dialog");
  fireEvent.click(screen.getByRole("button", { name: "shared.unsaved.keep_editing" }));
  expect(port).toHaveValue("8320");
  expect(router.state.location.pathname).toBe("/settings");
  await act(async () => { await router.navigate("/other"); });
  fireEvent.click(screen.getByRole("button", { name: "shared.unsaved.discard" }));
  await screen.findByText("Destination");
});

it("preserves and saves the session rebind policy without changing cooldown choices", async () => {
  fields["routing.session-affinity"] = true;
  fields["routing.session-affinity-rebind-on"] = "quota";
  fields["routing.cooldown.disable-cooling"] = false;
  await setup();
  const policy = screen.getByRole("combobox", { name: /^proxy.settings.routing.rebind/ });
  expect(policy).toHaveValue("quota");
  fireEvent.change(policy, { target: { value: "any" } });
  fireEvent.click(screen.getAllByRole("button", { name: "proxy.action.save_config" })[1]);
  await waitFor(() => expect(fields["routing.session-affinity-rebind-on"]).toBe("any"));
  expect(fields["routing.cooldown.disable-cooling"]).toBe(false);
});

it("advanced conflict reload rebases other sections without losing their drafts or overwriting fresh untouched fields", async () => {
  const { port } = await setup();
  fireEvent.click(screen.getByText("proxy.advanced.title"));
  const ttl = screen.getByRole("textbox", { name: "proxy.advanced.searchTtl" });
  fireEvent.change(ttl, { target: { value: "24h" } });
  fireEvent.change(port, { target: { value: "8320" } });
  fields = { ...fields, "server.host": "localhost", "server.port": 8400, "client.codex.web-search-result-cache.ttl": "8h", "client.codex.web-search-result-cache.limit": 200 };
  revision = '"external"'; failSave = "PROXY_CONFIG_CONFLICT";
  fireEvent.click(screen.getByRole("button", { name: "shared.action.save" }));
  await screen.findByText("proxy.settings.conflict");
  fireEvent.click(screen.getByRole("button", { name: "proxy.advanced.reload_keep" }));
  await screen.findByText("proxy.advanced.reloaded");
  expect(ttl).toHaveValue("24h"); expect(port).toHaveValue("8320");
  expect(screen.getByRole("textbox", { name: /^proxy.settings.network.host/ })).toHaveValue("localhost");
  expect(screen.getByRole("textbox", { name: "proxy.advanced.searchLimit" })).toHaveValue("200");
  failSave = false;
  fireEvent.click(screen.getByRole("button", { name: "shared.action.save" }));
  await screen.findByText("proxy.settings.sectionSaved");
  expect(fields["client.codex.web-search-result-cache.ttl"]).toBe("24h");
  expect(fields["client.codex.web-search-result-cache.limit"]).toBe(200);
  expect(port).toHaveValue("8320");
  fireEvent.click(screen.getAllByRole("button", { name: "proxy.action.save_config" })[0]);
  await waitFor(() => expect(fields["server.port"]).toBe(8320));
  expect(fields["server.host"]).toBe("localhost");
});
