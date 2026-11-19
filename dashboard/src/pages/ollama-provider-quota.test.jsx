import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { OllamaProviderQuota } from "./ollama-provider-quota";
import { cloudPlanApi } from "../lib/cloud-plan-api";
import { copy } from "../lib/copy";
vi.mock("../lib/cloud-plan-api", () => ({ cloudPlanApi: { provider: vi.fn() } }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const row = { id: "fixture", quotaRevision: "original-revision" };
it("provider quotas are opt-in, lock repeated queries and discard results after key or scope revision changes", async () => {
  let resolve; cloudPlanApi.provider.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const { rerender } = render(<OllamaProviderQuota app="claude" provider={row} />); expect(cloudPlanApi.provider).not.toHaveBeenCalled();
  const button = screen.getByRole("button", { name: copy("cloud_plans.query") }); fireEvent.click(button); fireEvent.click(button); expect(cloudPlanApi.provider).toHaveBeenCalledTimes(1);
  const signal = cloudPlanApi.provider.mock.calls[0][3]; rerender(<OllamaProviderQuota app="claude" provider={{ ...row, quotaRevision: "new-credential-revision" }} />); expect(signal.aborted).toBe(true);
  await act(async () => resolve({ quota: { ok: true, status: "pay_as_you_go", tiers: [], purchased: { remaining: 999, unit: "USD" } } }));
  expect(screen.queryByText(copy("cloud_plans.purchased", { value: "999", unit: "USD" }))).not.toBeInTheDocument();
});
it("failed requery retains previous facts with an explicit stale disclosure", async () => {
  cloudPlanApi.provider.mockResolvedValueOnce({ quota: { ok: true, status: "pay_as_you_go", tiers: [], purchased: { remaining: 0, unit: "USD" } } }).mockResolvedValueOnce({ quota: { ok: false, errorCode: "AUTH_SUSPENDED" } });
  render(<OllamaProviderQuota app="claude" provider={row} />); fireEvent.click(screen.getByRole("button", { name: copy("cloud_plans.query") })); await screen.findByText(copy("cloud_plans.purchased", { value: "0", unit: "USD" }));
  fireEvent.click(screen.getByRole("button", { name: copy("cloud_plans.query") })); expect(await screen.findByRole("alert")).toHaveTextContent(copy("cloud_plans.error.suspended")); expect(screen.getByText(copy("cloud_plans.provider_stale"))).toBeInTheDocument();
});
