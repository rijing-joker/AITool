import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ProviderDshAccount } from "./provider-dsh-account";

const polling = vi.hoisted(() => ({ callback: null }));
vi.mock("../hooks/use-visible-polling", () => ({ useVisiblePolling: callback => { polling.callback = callback; } }));
vi.mock("../lib/copy", () => ({ copy: key => key }));
vi.mock("../lib/local-api-auth", () => ({ getLocalApiAuthHeaders: async () => ({}) }));
vi.mock("../lib/proxy-privacy", () => ({ usePrivacyText: () => value => value }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each(["Authorization expired", null])("keeps a terminal login failure actionable after successful account refresh (%s)", async reason => {
  let starts = 0, statuses = 0;
  vi.stubGlobal("fetch", vi.fn(async (url, options) => ({ json: async () => {
    if (options.method === "POST") { starts++; return { ok: true, flowId: "fixture-flow", authUrl: "https://platform.deepseek.com/dsh/authorize" }; }
    if (url.includes("/login?")) return { ok: true, state: "failed", error: reason };
    statuses++; return { ok: true, signedIn: false, supported: true };
  } })));
  render(<ProviderDshAccount />);
  const signIn = screen.getByRole("button", { name: "pswitch.dsh.account.login" });
  await waitFor(() => expect(signIn).toBeEnabled());
  fireEvent.click(signIn);
  await screen.findByText("pswitch.dsh.account.wait");
  await act(async () => { await polling.callback(); });
  expect(statuses).toBe(2);
  expect(screen.getByRole("alert")).toHaveTextContent("pswitch.dsh.account.login_failed");
  if (reason) expect(screen.getByRole("alert")).toHaveTextContent(reason);
  expect(screen.queryByText("pswitch.dsh.account.wait")).not.toBeInTheDocument();
  const retrySignIn = screen.getByRole("button", { name: "pswitch.dsh.account.login" });
  await waitFor(() => expect(retrySignIn).toBeEnabled());
  fireEvent.click(retrySignIn);
  await screen.findByText("pswitch.dsh.account.wait");
  expect(starts).toBe(2);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
