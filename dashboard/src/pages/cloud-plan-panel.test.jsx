import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CloudPlanPanel, CloudQuotaFacts } from "./cloud-plan-panel";
import { cloudPlanApi } from "../lib/cloud-plan-api";
import { copy } from "../lib/copy";
vi.mock("../lib/cloud-plan-api", () => ({ cloudPlanApi: { list: vi.fn(), connect: vi.fn(), query: vi.fn(), remove: vi.fn(), loginStart: vi.fn(), loginStatus: vi.fn(), loginCancel: vi.fn() } }));
const routeFixture = "Other route fixture";
const empty = { revision: "initial", scope: "scope", accounts: [] };
const account = { id: "account", kind: "ollama", label: "Cloud fixture", revision: "credential-one", configured: true };
const saved = { ...empty, revision: "saved", accounts: [account] };
const quota = { status: "active", tiers: [{ id: "included", usedPercent: 100, remaining: 0, total: 100, unit: "USD", resetsAt: null }], purchased: { remaining: 25, unit: "USD" } };
beforeEach(() => { vi.clearAllMocks(); cloudPlanApi.list.mockResolvedValue(empty); cloudPlanApi.connect.mockResolvedValue(saved); cloudPlanApi.query.mockResolvedValue({ result: { ok: true, quota, queriedAt: 1795057200000 } }); cloudPlanApi.remove.mockResolvedValue(empty); });
afterEach(() => cleanup());
function mount() { const router = createMemoryRouter([{ path: "/", element: <CloudPlanPanel /> }, { path: "/other", element: <p>{routeFixture}</p> }]); render(<RouterProvider router={router} />); return router; }
async function open() { await userEvent.click(screen.getByText(copy("cloud_plans.title")).closest("summary")); await screen.findByRole("button", { name: copy("cloud_plans.add") }); await waitFor(() => expect(screen.getByRole("button", { name: copy("cloud_plans.add") })).toBeEnabled()); }
async function draft() { await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.add") })); fireEvent.change(screen.getByLabelText(copy("cloud_plans.label")), { target: { value: account.label } }); fireEvent.change(screen.getByLabelText(copy("cloud_plans.key")), { target: { value: "fixture-secret" } }); }
it("reads only after expansion, cancel never submits, and validation/save does not start another quota query", async () => {
  mount(); expect(cloudPlanApi.list).not.toHaveBeenCalled(); await open(); await draft();
  await userEvent.click(screen.getByRole("button", { name: copy("shared.cancel") }));
  const dialog = await screen.findByRole("dialog"); expect(cloudPlanApi.connect).not.toHaveBeenCalled(); await userEvent.click(within(dialog).getByRole("button", { name: copy("shared.cancel") }));
  await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.connect") })); await screen.findByText(copy("cloud_plans.saved"));
  expect(cloudPlanApi.connect).toHaveBeenCalledWith({ id: undefined, kind: "ollama", label: account.label, credential: "fixture-secret" }, empty, expect.any(AbortSignal)); expect(cloudPlanApi.query).not.toHaveBeenCalled(); expect(screen.queryByDisplayValue("fixture-secret")).not.toBeInTheDocument();
});
it("preserves zero allowance and separate purchased credits, and discloses stale quota after credential rejection", async () => {
  cloudPlanApi.list.mockResolvedValue(saved); mount(); await open(); await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.query") }));
  await screen.findByText(copy("cloud_plans.remaining_amount", { remaining: "0", total: "100", unit: "USD" })); expect(screen.getByText(copy("cloud_plans.purchased", { value: "25", unit: "USD" }))).toBeInTheDocument();
  cloudPlanApi.query.mockResolvedValueOnce({ result: { ok: false, error: "AUTH_EXPIRED", lastGood: quota, stale: true, queriedAt: 1795057200000 } });
  await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.query") })); expect(await screen.findByRole("alert")).toHaveTextContent(copy("cloud_plans.error.expired")); expect(screen.getByText(/2026/)).toBeInTheDocument();
});
it("refresh after credential rotation clears old facts while preserving the original draft save revision", async () => {
  cloudPlanApi.list.mockResolvedValue(saved); mount(); await open(); await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.query") })); await screen.findByText(copy("cloud_plans.purchased", { value: "25", unit: "USD" }));
  await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.edit") })); fireEvent.change(screen.getByLabelText(copy("cloud_plans.key")), { target: { value: "retained-secret" } }); cloudPlanApi.list.mockResolvedValue({ ...saved, revision: "outside", accounts: [{ ...account, revision: "credential-two" }] });
  await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.refresh") })); await waitFor(() => expect(screen.queryByText(copy("cloud_plans.purchased", { value: "25", unit: "USD" }))).not.toBeInTheDocument());
  cloudPlanApi.connect.mockRejectedValueOnce({ code: "CLOUD_PLAN_STORE_CHANGED" }); await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.connect") })); expect(await screen.findByRole("alert")).toHaveTextContent(copy("cloud_plans.error.changed")); expect(screen.getByDisplayValue("retained-secret")).toBeInTheDocument(); expect(cloudPlanApi.connect.mock.calls[0][1]).toBe(saved);
});
it("blocks route changes while a credential draft is dirty and leaves only after explicit discard", async () => {
  const router = mount(); await open(); await draft(); await act(async () => router.navigate("/other"));
  const dialog = await screen.findByRole("dialog"); expect(screen.queryByText(routeFixture)).not.toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole("button", { name: copy("shared.unsaved.discard") })); expect(await screen.findByText(routeFixture)).toBeInTheDocument(); expect(cloudPlanApi.connect).not.toHaveBeenCalled();
});
it("locks duplicate saves and treats missing mutation responses as uncertain while retaining the credential draft", async () => {
  let reject; cloudPlanApi.connect.mockImplementationOnce(() => new Promise((resolve, fail) => { reject = fail; })); mount(); await open(); await draft();
  const button = screen.getByRole("button", { name: copy("cloud_plans.connect") }); fireEvent.click(button); fireEvent.click(button); expect(cloudPlanApi.connect).toHaveBeenCalledTimes(1);
  await act(async () => reject(new TypeError("fixture network disconnect"))); expect(await screen.findByRole("alert")).toHaveTextContent(copy("cloud_plans.error.uncertain")); expect(screen.getByDisplayValue("fixture-secret")).toBeInTheDocument();
});
it("pay-as-you-go accounts do not acquire a fabricated plan window", () => {
  render(<CloudQuotaFacts quota={{ status: "pay_as_you_go", tiers: [], purchased: { remaining: 0, unit: "USD" } }} />);
  expect(screen.getByText(copy("cloud_plans.no_plan"))).toBeInTheDocument(); expect(screen.getByText(copy("cloud_plans.purchased", { value: "0", unit: "USD" }))).toBeInTheDocument(); expect(screen.queryByText(copy("cloud_plans.window.included"))).not.toBeInTheDocument();
});
it("reopening cached failed accounts shows stale facts until a fresh successful query clears the error", async () => {
  cloudPlanApi.list.mockResolvedValue({ ...saved, accounts: [{ ...account, lastResult: quota, queriedAt: 1795057200000, lastError: "AUTH_EXPIRED", stale: true }] });
  mount(); await open(); expect(await screen.findByRole("alert")).toHaveTextContent(copy("cloud_plans.error.expired")); expect(cloudPlanApi.query).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.query") })); await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
});
it("keeps editing available when navigation is blocked by a pending Qwen approval", async () => {
  cloudPlanApi.list.mockResolvedValue({ ...saved, accounts: [{ ...account, kind: "qianwen" }] });
  const flow = { id: "fixture-login", status: "pending", url: "https://account.qianwenai.com/fixture", expiresAt: Date.now() + 300000 };
  cloudPlanApi.loginStart.mockResolvedValue({ flow }); cloudPlanApi.loginCancel.mockResolvedValue({ flow: { ...flow, status: "canceled" } });
  const router = mount(); await open(); await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.edit") }));
  await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.login_start") })); await screen.findByRole("link", { name: copy("cloud_plans.login_open") });
  await act(async () => router.navigate("/other")); const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByRole("button", { name: copy("shared.unsaved.discard") })).toBeDisabled();
  await userEvent.click(within(dialog).getByRole("button", { name: copy("shared.unsaved.keep_editing") }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.login_cancel") })); await screen.findByText(copy("cloud_plans.login_canceled"));
  expect(screen.getByRole("button", { name: copy("cloud_plans.connect") })).toBeEnabled();
});
it("uses the new inventory revision after a Qianfan Cookie query renews private credentials", async () => {
  const qianfan = { ...account, kind: "qianfan" }, current = { ...saved, accounts: [qianfan] }, renewed = { ...current, revision: "renewed", accounts: [{ ...qianfan, revision: "renewed-cookie" }] };
  cloudPlanApi.list.mockResolvedValue(current); cloudPlanApi.query.mockResolvedValue({ result: { ok: true, quota: { status: "no_plan", resources: [], packs: [], tiers: [] }, inventory: renewed } });
  mount(); await open(); await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.query") })); await screen.findByText(copy("cloud_plans.qianfan_no_plan"));
  await userEvent.click(screen.getByRole("button", { name: copy("cloud_plans.remove") })); const dialog = await screen.findByRole("dialog"); await userEvent.click(within(dialog).getByRole("button", { name: copy("cloud_plans.remove") }));
  await screen.findByText(copy("cloud_plans.removed")); expect(cloudPlanApi.remove).toHaveBeenCalledWith(account.id, renewed, expect.any(AbortSignal));
});
