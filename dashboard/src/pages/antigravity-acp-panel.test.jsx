import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AntigravityAcpPanel } from "./antigravity-acp-panel";
vi.mock("../lib/copy", () => ({ copy: (key, params) => key === "proxy.acp.logout_hint" ? `${key}: ${params.account}` : key === "proxy.acp.test_result" ? `${key}: ${params.model} ${params.time}` : key }));
vi.mock("../lib/local-api-auth", () => ({ getLocalApiAuthHeaders: async () => ({ "x-fixture-auth": "authorized" }) }));
vi.mock("../lib/proxy-privacy", () => ({ usePrivacyText: () => value => `masked:${value}` }));
const base = () => ({ ok: true, revision: "a".repeat(64), available: true, enabled: false, running: false, busy: false, phase: "off", executable: "/official/agy", active: "fixture", accounts: [{ id: "fixture", label: "Fixture account", authenticated: false, models: [] }], pendingCalls: 0 });
const response = (body, ok = true) => ({ ok, json: async () => body });
function open() { const details = screen.getByText("proxy.acp.title").closest("details"); details.open = true; fireEvent(details, new Event("toggle", { bubbles: true })); }
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
it("reads no status before disclosure and leaves unverified platform startup unavailable", async () => {
  const fetch = vi.fn(async () => response({ ...base(), available: false })); vi.stubGlobal("fetch", fetch); render(<AntigravityAcpPanel />);
  expect(fetch).not.toHaveBeenCalled(); open(); await screen.findByText("proxy.acp.error.platform");
  expect(screen.getByRole("button", { name: "proxy.acp.enable" })).toBeDisabled(); expect(screen.getByRole("button", { name: "proxy.acp.disable" })).not.toBeDisabled();
  expect(fetch.mock.calls[0][1].headers["x-fixture-auth"]).toBe("authorized"); expect(fetch.mock.calls[0][1].cache).toBe("no-store");
});
it("pins a CLI draft revision across polling and preserves it when outside state changes", async () => {
  vi.useFakeTimers(); let data = base(), saved;
  vi.stubGlobal("fetch", vi.fn(async (url, options) => { if (options.method === "GET") return response(data); saved = JSON.parse(options.body); return response({ ok: false, error: "ACP_STATE_CHANGED" }, false); }));
  render(<AntigravityAcpPanel />); await act(async () => { open(); await vi.advanceTimersByTimeAsync(0); });
  fireEvent.change(screen.getByLabelText("proxy.acp.cli"), { target: { value: "/draft/agy" } });
  data = { ...data, revision: "b".repeat(64), executable: "/outside/agy" };
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  fireEvent.click(screen.getByRole("button", { name: "shared.action.save" })); await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(saved).toEqual({ action: "configure", revision: "a".repeat(64), executable: "/draft/agy" });
  expect(screen.getByLabelText("proxy.acp.cli")).toHaveValue("/draft/agy"); expect(screen.getByRole("alert")).toHaveTextContent("proxy.acp.error.changed");
  expect(screen.getByRole("button", { name: "proxy.acp.reload_draft" })).not.toBeDisabled();
});
it("keeps disable available during a native login and prevents duplicate login mutations", async () => {
  let data = base(), finish; const pending = new Promise(resolve => { finish = resolve; });
  const fetch = vi.fn(async (url, options) => {
    if (options.method === "GET") return response(data);
    const body = JSON.parse(options.body);
    if (body.action === "login") { await pending; return response({ ok: false, error: "ACP_CANCELED" }, false); }
    expect(body.action).toBe("disable"); data = { ...data, enabled: false, running: false }; return response(data);
  }); vi.stubGlobal("fetch", fetch); render(<AntigravityAcpPanel />); open(); await screen.findByLabelText("proxy.acp.cli");
  const login = screen.getByRole("button", { name: "proxy.acp.login" }); act(() => { fireEvent.click(login); fireEvent.click(login); });
  await waitFor(() => expect(fetch.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1));
  const disable = screen.getByRole("button", { name: "proxy.acp.disable" }); expect(disable).not.toBeDisabled(); fireEvent.click(disable);
  await waitFor(() => expect(fetch.mock.calls.some(([, options]) => options.body && JSON.parse(options.body).action === "disable")).toBe(true));
  await act(async () => { finish(); await pending; }); expect(screen.getByRole("alert")).toHaveTextContent("proxy.acp.error.canceled");
});
it("shows the privacy-formatted account in a revision-pinned logout confirmation", async () => {
  const data = base(); data.accounts[0].authenticated = true; const fetch = vi.fn(async () => { return response(data); }); vi.stubGlobal("fetch", fetch); render(<AntigravityAcpPanel />); open(); await screen.findByLabelText("proxy.acp.cli");
  fireEvent.click(screen.getByRole("button", { name: "proxy.acp.logout" })); const dialog = await screen.findByRole("dialog"); expect(dialog).toHaveTextContent("masked:Fixture account");
  expect(within(dialog).getByRole("button", { name: "shared.cancel" })).not.toBeDisabled();
  fireEvent.click(within(dialog).getByRole("button", { name: "proxy.acp.logout" }));
  await waitFor(() => expect(fetch.mock.calls.some(([, options]) => options.body && JSON.parse(options.body).revision === "a".repeat(64))).toBe(true));
});
it("keeps a previous native failure out of a later login operation", async () => {
  const data = { ...base(), lastError: "ACP_CLI_UNAVAILABLE", busy: true, operation: { id: "login", kind: "login" } };
  vi.stubGlobal("fetch", vi.fn(async () => { return response(data); })); render(<AntigravityAcpPanel />); open();
  await screen.findByText("proxy.acp.operation.login"); expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
it("retains result provenance and keeps panel recovery context out of a fresh logout dialog", async () => {
  const data = base(); data.accounts[0].authenticated = true; data.lastError = "ACP_GROUP_CONFLICT"; data.lastInference = { failed: true }; data.lastTest = { model: "acp/native-b", text: "Previous check answer", at: "2026-11-18T10:00:00Z", usageKnown: true };
  vi.stubGlobal("fetch", vi.fn(async () => { return response(data); })); render(<AntigravityAcpPanel />); open();
  await screen.findByText("Previous check answer"); expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent("acp/native-b"); expect(screen.getByText("proxy.acp.test_usage_known")).toBeInTheDocument(); expect(screen.getByText("proxy.acp.last_failed")).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("proxy.acp.error.group"); fireEvent.click(screen.getByRole("button", { name: "proxy.acp.logout" })); const dialog = await screen.findByRole("dialog"); expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
});
