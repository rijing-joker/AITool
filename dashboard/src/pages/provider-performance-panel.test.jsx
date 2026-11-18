import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProviderPerformancePanel } from "./provider-performance-panel";
import { providerPerformanceApi } from "../lib/proxy-api";
import { copy } from "../lib/copy";
import { setProxyPrivacy } from "../lib/proxy-privacy";
vi.mock("../lib/proxy-api", () => ({ providerPerformanceApi: { get: vi.fn() } }));
vi.mock("../hooks/useLocale", () => ({ useLocale: () => ({ resolvedLocale: "en" }) }));
const range = () => ({ since: "2026-11-18T00:00:00Z" });
const group = { id: "a".repeat(64), source_id: "b".repeat(64), source_label: "reviewed@example.com", provider: "fixture-provider", attribution: "source-hash", model: "reported-model", attempts: 3, successes: 1, failures: 1, canceled: 1, response_model_differences: 1, ttft_samples: 1, speed_samples: 1, median_ttft_ms: 100, median_decode_tps: 100, rank: 1 };
const response = { ok: true, groups: [group], total_groups: 1, attempts: 3, page: 0, page_size: 20, scope: { retained_only: true, limited: false, reasons: [], scanned_files: 1, scanned_rows: 3, covered_since: "2026-11-18T00:00:00Z", observed_from: "2026-11-18T10:00:00Z", observed_until: "2026-11-18T10:01:00Z" } };
const props = { filters: { result: "all" }, rangeKey: "24h", getRangeParams: range };
beforeEach(() => { vi.clearAllMocks(); setProxyPrivacy(false); providerPerformanceApi.get.mockResolvedValue(response); });
afterEach(() => { cleanup(); setProxyPrivacy(false); vi.restoreAllMocks(); });
async function open() { await userEvent.click(screen.getByText(copy("proxy.performance.title")).closest("summary")); }
it("keeps hash-only legacy metrics visible with no supplier rank", async () => {
  providerPerformanceApi.get.mockResolvedValue({ ...response, groups: [{ ...group, attribution: "hash-only", source_label: "Legacy credential", rank: null, median_decode_tps: 5000 }] });
  render(<ProviderPerformancePanel {...props} />); await open();
  expect(await screen.findByText("Legacy credential")).toBeInTheDocument(); expect(screen.getByText(copy("proxy.performance.unverified_source"))).toBeInTheDocument();
  expect(screen.queryByText(copy("proxy.performance.rank", { rank: 1 }))).not.toBeInTheDocument();
});
it("reads only when expanded and shows median values, source notes and disjoint counts", async () => {
  render(<ProviderPerformancePanel {...props} />); expect(providerPerformanceApi.get).not.toHaveBeenCalled();
  await open(); expect(await screen.findByText("reported-model")).toBeInTheDocument();
  expect(screen.getByText("reviewed@example.com")).toBeInTheDocument(); expect(screen.getByText(copy("proxy.performance.wait_value", { value: "100" }))).toBeInTheDocument();
  expect(screen.getByText(copy("proxy.performance.speed_value", { value: "100" }))).toBeInTheDocument();
  expect(providerPerformanceApi.get).toHaveBeenCalledWith(expect.objectContaining({ result: "all", since: "2026-11-18T00:00:00Z", page_size: "20" }), expect.any(AbortSignal));
});
it("requests selected samples with the list snapshot and displays failed/canceled facts without response bodies", async () => {
  const samples = [
    { id: "failed-sample", request_id: "failed-request", execution_id: "exec-a", timestamp: "2026-11-18T10:00:00Z", requested_model: "requested-alias", response_model: "reported-model", output_tokens: 0, ttft_ms: null, latency_ms: 2000, decode_tps: null, result: "failed", failure_status: 500, response_body: "PRIVATE_BODY" },
    { id: "canceled-sample", request_id: "canceled-request", execution_id: "exec-b", timestamp: "2026-11-18T10:01:00Z", requested_model: "requested-alias", response_model: "reported-model", output_tokens: 10, ttft_ms: null, latency_ms: 1000, decode_tps: null, result: "canceled", failure_status: 499 },
  ];
  providerPerformanceApi.get.mockImplementation(async params => params.selected_group ? { ...response, detail: { group, total: 3, offset: 0, samples } } : response);
  render(<ProviderPerformancePanel {...props} />); await open(); await screen.findByText("reported-model"); await userEvent.click(screen.getByRole("button", { name: copy("proxy.performance.view_samples") }));
  const detail = await screen.findByRole("region", { name: copy("proxy.performance.detail") });
  expect(await within(detail).findByText("failed-request")).toBeInTheDocument(); expect(within(detail).getByText("canceled-request")).toBeInTheDocument();
  expect(within(detail).getByText(copy("proxy.performance.detail_count", { from: 1, until: 2, total: 3, failed: 1 }))).toBeInTheDocument(); expect(screen.queryByText("PRIVATE_BODY")).not.toBeInTheDocument();
  expect(providerPerformanceApi.get.mock.calls.at(-1)[0].selected_group).toBe(group.id);
});
it("discards old scope results and ignores an aborted older response", async () => {
  let complete;
  providerPerformanceApi.get.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  const view = render(<ProviderPerformancePanel {...props} />); await open(); await waitFor(() => { expect(providerPerformanceApi.get).toHaveBeenCalledTimes(1); });
  const oldSignal = providerPerformanceApi.get.mock.calls[0][1];
  view.rerender(<ProviderPerformancePanel {...props} filters={{ result: "all", model: "new-scope" }} />);
  expect(await screen.findByText("reported-model")).toBeInTheDocument(); expect(oldSignal.aborted).toBe(true);
  await act(async () => complete({ ...response, groups: [{ ...group, model: "old-scope-model" }] })); expect(screen.queryByText("old-scope-model")).not.toBeInTheDocument();
});
it("retains only the same scope after read failures and retries without replacing the source facts", async () => {
  render(<ProviderPerformancePanel {...props} />); await open(); await screen.findByText("reported-model");
  providerPerformanceApi.get.mockRejectedValueOnce(new Error("fixture read failed")); await userEvent.click(screen.getByRole("button", { name: copy("proxy.performance.refresh") }));
  expect(await screen.findByRole("alert")).toHaveTextContent(copy("proxy.performance.stale")); expect(screen.getByText("reported-model")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: copy("shared.action.retry") })); await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
});
it("keeps unknown and short-output samples unranked, discloses partial reads and respects privacy", async () => {
  providerPerformanceApi.get.mockResolvedValue({ ...response, groups: [{ ...group, attribution: "unknown", rank: null, speed_samples: 0, median_decode_tps: null }], scope: { ...response.scope, limited: true } });
  setProxyPrivacy(true); render(<ProviderPerformancePanel {...props} />); await open(); await screen.findByText("reported-model");
  expect(screen.queryByText("reviewed@example.com")).not.toBeInTheDocument(); expect(screen.getByText(copy("proxy.performance.limited"))).toBeInTheDocument();
  expect(screen.getByText(copy("proxy.performance.unverified_source"))).toBeInTheDocument(); expect(screen.getByText(copy("proxy.performance.no_speed"))).toBeInTheDocument();
});
