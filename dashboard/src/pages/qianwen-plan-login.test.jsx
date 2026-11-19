import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QianwenPlanLogin } from "./qianwen-plan-login";
import { cloudPlanApi } from "../lib/cloud-plan-api";
import { copy } from "../lib/copy";
vi.mock("../lib/cloud-plan-api", () => ({ cloudPlanApi: { loginStart: vi.fn(), loginStatus: vi.fn(), loginCancel: vi.fn() } }));
const inventory = { revision: "fixture-revision", scope: "fixture-scope", accounts: [] };
const account = { label: "Qwen fixture", inventory };
const flow = { id: "fixture-flow", status: "pending", url: "https://account.qianwenai.com/sso/OIDCAuth?auth_token=fixture", expiresAt: Date.now() + 300000 };
beforeEach(() => { vi.clearAllMocks(); cloudPlanApi.loginStart.mockResolvedValue({ flow }); cloudPlanApi.loginStatus.mockResolvedValue({ flow }); cloudPlanApi.loginCancel.mockResolvedValue({ flow: { ...flow, status: "canceled" } }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
it("starts login only on explicit action and exposes the official approval with a usable cancel", async () => {
  const saved = vi.fn(); render(<QianwenPlanLogin account={account} onSaved={saved} onBusy={vi.fn()} />);
  expect(cloudPlanApi.loginStart).not.toHaveBeenCalled(); await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.login_start") }));
  expect(await screen.findByRole("link", { name: copy("cloud_plans.login_open") })).toHaveAttribute("href", flow.url);
  expect(cloudPlanApi.loginStart).toHaveBeenCalledWith({ id: undefined, label: account.label }, inventory, expect.any(AbortSignal));
  await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.login_cancel") }));
  await screen.findByText(copy("cloud_plans.login_canceled")); expect(saved).not.toHaveBeenCalled();
});
it("checks only local status and publishes the granted inventory once without starting a quota read", async () => {
  vi.useFakeTimers(); const saved = vi.fn(); cloudPlanApi.loginStatus.mockResolvedValue({ flow: { ...flow, status: "complete", inventory: { ...inventory, accounts: [{ id: "fixture-account", kind: "qianwen" }] } } });
  render(<QianwenPlanLogin account={account} onSaved={saved} onBusy={vi.fn()} />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: copy("cloud_plans.login_start") })));
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(cloudPlanApi.loginStatus).toHaveBeenCalledWith(flow.id, inventory.scope, expect.any(AbortSignal)); expect(saved).toHaveBeenCalledTimes(1);
  await act(async () => vi.advanceTimersByTimeAsync(5000)); expect(saved).toHaveBeenCalledTimes(1);
});
it("preserves unknown outcomes for local status retry and aborts an unfinished login on unmount", async () => {
  vi.useFakeTimers(); cloudPlanApi.loginStatus.mockRejectedValueOnce(new TypeError("fixture disconnect")); const busy = vi.fn();
  const view = render(<QianwenPlanLogin account={account} onSaved={vi.fn()} onBusy={busy} />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: copy("cloud_plans.login_start") })));
  await act(async () => vi.advanceTimersByTimeAsync(1000)); expect(screen.getByRole("alert")).toHaveTextContent(copy("cloud_plans.login_unknown")); expect(busy).toHaveBeenLastCalledWith(false);
  expect(screen.getByRole("button", { name: copy("cloud_plans.login_check") })).toBeEnabled(); view.unmount(); expect(cloudPlanApi.loginCancel).toHaveBeenCalledWith(flow.id, inventory.scope, expect.any(AbortSignal));
});
it("duplicate starts share one mutation and expired approval keeps the account draft available", async () => {
  let resolve; cloudPlanApi.loginStart.mockImplementation(() => new Promise(done => { resolve = done; })); render(<QianwenPlanLogin account={account} onSaved={vi.fn()} onBusy={vi.fn()} />);
  const button = screen.getByRole("button", { name: copy("cloud_plans.login_start") }); fireEvent.click(button); fireEvent.click(button); expect(cloudPlanApi.loginStart).toHaveBeenCalledTimes(1);
  await act(async () => resolve({ flow: { ...flow, status: "failed", error: "CLOUD_PLAN_LOGIN_EXPIRED" } }));
  expect(await screen.findByRole("alert")).toHaveTextContent(copy("cloud_plans.login_expired")); expect(screen.getByRole("button", { name: copy("cloud_plans.login_start") })).toBeEnabled();
});
