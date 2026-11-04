import React from "react";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountViewProvider, useAccountView } from "./AccountViewContext.jsx";

const authState = vi.hoisted(() => ({ enabled: true, signedIn: true, loading: false, user: { id: "account-A" } }));
vi.mock("./InsforgeAuthContext.jsx", () => ({ useInsforgeAuth: () => authState }));

const prefState = vi.hoisted(() => ({ ready: false, localHost: true }));

vi.mock("../lib/cloud-sync-prefs", () => ({
  CLOUD_USAGE_SYNCED_EVENT: "tt.cloudUsageSynced",
  getCloudSyncEnabled: () => true,
  getCloudUsageReady: () => prefState.ready,
  isLocalDashboardHost: () => prefState.localHost,
  syncCloudSyncPrefToLocalServer: vi.fn(),
}));

describe("AccountViewProvider", () => {
  beforeEach(() => {
    prefState.ready = false;
    prefState.localHost = true;
    authState.user = { id: "account-A" };
    localStorage.removeItem("aitool.read-scope");
  });

  it("keeps the local view until the first cloud upload completes", () => {
    const wrapper = ({ children }) => <AccountViewProvider>{children}</AccountViewProvider>;
    const { result } = renderHook(() => useAccountView(), { wrapper });

    expect(result.current).toMatchObject({ accountView: false, revision: 0 });
    act(() => window.dispatchEvent(new Event("tt.cloudUsageSynced")));
    expect(result.current.accountView).toBe(true);
  });

  it("uses cloud immediately when a previous upload is ready", () => {
    prefState.ready = true;
    const wrapper = ({ children }) => <AccountViewProvider>{children}</AccountViewProvider>;
    const { result } = renderHook(() => useAccountView(), { wrapper });

    expect(result.current.accountView).toBe(true);
  });

  it("keeps public-host account reads on cloud", () => {
    prefState.localHost = false;
    const wrapper = ({ children }) => <AccountViewProvider>{children}</AccountViewProvider>;
    const { result } = renderHook(() => useAccountView(), { wrapper });

    expect(result.current.accountView).toBe(true);
  });

  it("invalidates account data when the signed-in identity changes within account scope", () => {
    prefState.ready = true;
    const wrapper = ({ children }) => <AccountViewProvider>{children}</AccountViewProvider>;
    const { result, rerender } = renderHook(() => useAccountView(), { wrapper });
    authState.user = { id: "account-B" }; rerender();
    expect(result.current).toMatchObject({ accountView: true, revision: 1 });
  });

  it("changes reading scope independently of the upload preference and follows other tabs", () => {
    const wrapper = ({ children }) => <AccountViewProvider>{children}</AccountViewProvider>;
    const { result } = renderHook(() => useAccountView(), { wrapper });
    act(() => result.current.setReadScope("account"));
    expect(result.current.accountView).toBe(true);
    act(() => { localStorage.setItem("aitool.read-scope", "local"); window.dispatchEvent(new Event("storage")); });
    expect(result.current.accountView).toBe(false);
  });
});
