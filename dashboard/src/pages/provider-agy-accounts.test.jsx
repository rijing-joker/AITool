import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProviderAgyAccounts } from "./provider-agy-accounts";
vi.mock("../lib/copy", () => ({ copy: (key, params) => key === "pswitch.agy.account.removeHint" ? `${key}: ${params.account}` : key }));
vi.mock("../lib/local-api-auth", () => ({ getLocalApiAuthHeaders: async () => ({ "x-fixture-auth": "authorized" }) }));
vi.mock("../lib/proxy-privacy", () => ({ usePrivacyText: () => value => value }));
const root = "/api/provider-switch/agy/accounts";
const base = () => ({ ok: true, supported: true, reason: null, platform: "win32", currentAccountId: "a", nativeRevision: "c".repeat(64), revision: "a".repeat(64), scope: "b".repeat(64), accounts: [{ id: "a", email: "a@example.test" }, { id: "b", email: "b@example.test" }] });
const response = (body, ok = true) => ({ ok, json: async () => body });
function fixture(handler, initial = base()) {
  let data = initial;
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url === root && (!options.method || options.method === "GET")) return response(data);
    if (String(url).startsWith(root + "/login?")) return response({ ok: true, status: "pending" });
    return handler(url, options, value => { data = value; }, data);
  });
  vi.stubGlobal("fetch", fetchMock); render(<ProviderAgyAccounts />);
  return fetchMock;
}
const account = email => screen.getByText(email).closest(".space-y-2");
beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("explains unverified Windows support while keeping saved quota and removal available", async () => {
  fixture(async () => response({ ok: true }), { ...base(), supported: false, currentAccountId: null, nativeRevision: null, reason: "AGY_WINDOWS_UNVERIFIED" });
  await screen.findByText("pswitch.agy.account.windows_pending");
  expect(screen.getByRole("button", { name: "pswitch.agy.account.capture" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "pswitch.agy.account.add" })).toBeDisabled();
  expect(within(account("b@example.test")).getByRole("button", { name: "pswitch.agy.account.switch" })).toBeDisabled();
  expect(within(account("b@example.test")).getByRole("button", { name: "pswitch.agy.account.quota" })).not.toBeDisabled();
  expect(within(account("b@example.test")).getByRole("button", { name: "pswitch.agy.account.remove" })).not.toBeDisabled();
});
it("uses the refreshed local inventory revision for saved removal without switching native login", async () => {
  const fetchMock = fixture(async (url, options, update, data) => {
    if (String(url).includes("/quota?")) {
      const params = new URL(url, "http://localhost").searchParams;
      expect(params.get("scope")).toBe(data.scope); expect(params.get("revision")).toBe("a".repeat(64));
      const next = { ...data, revision: "d".repeat(64) }; update(next);
      return response({ ok: true, quota: { groups: [] }, inventory: { accounts: next.accounts, revision: next.revision, scope: next.scope } });
    }
    expect(url).toBe(root); expect(options.method).toBe("DELETE");
    expect(JSON.parse(options.body)).toEqual({ id: "b", revision: "d".repeat(64), scope: data.scope, nativeRevision: data.nativeRevision });
    const next = { ...data, accounts: [data.accounts[0]], revision: "e".repeat(64) }; update(next);
    return response({ ok: true, inventory: { accounts: next.accounts, revision: next.revision, scope: next.scope } });
  });
  await screen.findByText("b@example.test");
  fireEvent.click(within(account("b@example.test")).getByRole("button", { name: "pswitch.agy.account.quota" }));
  await waitFor(() => expect(within(account("b@example.test")).getByRole("button", { name: "pswitch.agy.account.remove" })).not.toBeDisabled());
  fireEvent.click(within(account("b@example.test")).getByRole("button", { name: "pswitch.agy.account.remove" }));
  const dialog = await screen.findByRole("dialog"); expect(dialog).toHaveTextContent("b@example.test"); fireEvent.click(within(dialog).getByRole("button", { name: "pswitch.agy.account.remove" }));
  await waitFor(() => expect(screen.queryByText("b@example.test")).not.toBeInTheDocument());
  expect(fetchMock.mock.calls.some(([url]) => url.endsWith("/switch"))).toBe(false);
});
it("locks a native switch synchronously and preserves rows when its native revision is rejected", async () => {
  let release; const gate = new Promise(resolve => { release = resolve; });
  const fetchMock = fixture(async (url, options) => {
    expect(url).toBe(root + "/switch"); expect(JSON.parse(options.body).nativeRevision).toBe("c".repeat(64));
    await gate; return response({ ok: false, code: "AGY_ACCOUNT_NATIVE_CHANGED" }, false);
  });
  await screen.findByText("b@example.test"); const button = within(account("b@example.test")).getByRole("button", { name: "pswitch.agy.account.switch" });
  act(() => { fireEvent.click(button); fireEvent.click(button); });
  await screen.findByRole("status"); expect(button).toBeDisabled();
  await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/switch"))).toHaveLength(1));
  await act(async () => { release(); await gate; });
  expect(await screen.findByRole("alert")).toHaveTextContent("pswitch.agy.account.error.changed");
  expect(screen.getByText("b@example.test")).toBeInTheDocument();
});
it("shows pending recovery with independent saved actions and pins keep-current confirmation", async () => {
  const data = { ...base(), recovery: { accountId: "b", scope: "b".repeat(64), revision: "e".repeat(64) } };
  const fetchMock = fixture(async (url, options) => {
    expect(url).toBe(root + "/recover");
    expect(JSON.parse(options.body)).toEqual({ recoveryRevision: data.recovery.revision, scope: data.scope, nativeRevision: "c".repeat(64), keepCurrent: true });
    return response({ ok: false, code: "AGY_ACCOUNT_NATIVE_CHANGED" }, false);
  }, data);
  await screen.findByText("pswitch.agy.account.recovery_hint");
  expect(within(account("b@example.test")).getByRole("button", { name: "pswitch.agy.account.switch" })).toBeDisabled();
  expect(within(account("b@example.test")).getByRole("button", { name: "pswitch.agy.account.quota" })).not.toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "pswitch.agy.account.keep_current" }));
  const dialog = await screen.findByRole("dialog"); fireEvent.click(within(dialog).getByRole("button", { name: "pswitch.agy.account.keep_current" }));
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("pswitch.agy.account.error.changed");
  expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/recover"))).toHaveLength(1);
});
it("disables recovery for a receipt belonging to another environment", async () => {
  fixture(async () => response({ ok: true }), { ...base(), recovery: { accountId: "b", scope: "f".repeat(64), revision: "e".repeat(64) } });
  await screen.findByText("pswitch.agy.account.recovery_other_scope");
  expect(screen.getByRole("button", { name: "pswitch.agy.account.recover" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "pswitch.agy.account.keep_current" })).toBeDisabled();
});
it("cancels the exact browser flow when the scoped panel unmounts", async () => {
  const fetchMock = fixture(async (url, options) => {
    if (options.method === "POST") return response({ ok: true, flowId: "fixture-flow", authUrl: "https://accounts.google.com/fixture" });
    expect(url).toBe(root + "/login"); expect(JSON.parse(options.body)).toEqual({ flowId: "fixture-flow" }); return response({ ok: true });
  });
  await screen.findByText("a@example.test"); fireEvent.click(screen.getByRole("button", { name: "pswitch.agy.account.add" }));
  await screen.findByText("pswitch.agy.account.waiting"); cleanup();
  await waitFor(() => expect(fetchMock.mock.calls.filter(([, options]) => options.method === "DELETE")).toHaveLength(1));
});
it("polls an unchanged pending flow only on the scheduled interval", async () => {
  vi.useFakeTimers(); let polls = 0;
  vi.stubGlobal("fetch", vi.fn(async (url, options) => {
    if (url === root) return response(base());
    if (options.method === "POST") return response({ ok: true, flowId: "fixture-scheduled-flow", authUrl: "https://accounts.google.com/fixture" });
    if (String(url).startsWith(root + "/login?")) { if (++polls > 3) throw new Error("unexpected immediate poll loop"); return response({ ok: true, status: "pending" }); }
    return response({ ok: true });
  }));
  render(<ProviderAgyAccounts />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  fireEvent.click(screen.getByRole("button", { name: "pswitch.agy.account.add" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
  expect(polls).toBe(2); expect(screen.getByText("pswitch.agy.account.waiting")).toBeInTheDocument();
});
