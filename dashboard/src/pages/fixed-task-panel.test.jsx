import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FixedTaskPanel } from "./fixed-task-panel";
import { fixedTaskApi } from "../lib/fixed-task-api";
import { copy } from "../lib/copy";
import { setProxyPrivacy } from "../lib/proxy-privacy";
vi.mock("../lib/fixed-task-api", () => ({ fixedTaskApi: { targets: vi.fn(), prepare: vi.fn(), start: vi.fn(), list: vi.fn(), cancel: vi.fn() } }));
vi.mock("../hooks/useLocale", () => ({ useLocale: () => ({ resolvedLocale: "en" }) }));
const inventory = { revision: '"one"', groups: [{ section: "openai-compatibility", groupIndex: 0, name: "supplier@example.com", disabled: false, keys: [{ keyIndex: 1, reference: "native-ref", enabled: true }], models: [{ name: "native-model", alias: "public-model" }, { name: "other-model", alias: "other-public" }] }] };
const target = { section: "openai-compatibility", groupIndex: 0, keyIndex: 1, model: "public-model" };
const source = { label: "supplier@example.com", reference: "native-ref", hash: "digest" };
const preview = () => ({ id: "preview-one", expiresAt: Date.now() + 300000, coreVersion: "8.0.76", target, source, version: 1, tasks: ["squares-64", "arithmetic", "tool-sum", "tool-label"].map((id,index) => ({ id, max_calls: index < 2 ? 1 : 2 })) });
const job = { id: "saved-job", phase: "completed", source, target, maxCalls: 6, completedCalls: 1, calls: [], results: [] };
beforeEach(() => { vi.clearAllMocks(); setProxyPrivacy(false); fixedTaskApi.targets.mockResolvedValue(inventory); fixedTaskApi.prepare.mockImplementation(async () => ({ preview: preview() })); fixedTaskApi.list.mockResolvedValue({ jobs: [] }); fixedTaskApi.start.mockResolvedValue({ job }); });
afterEach(() => { cleanup(); setProxyPrivacy(false); vi.restoreAllMocks(); });
async function open() { await userEvent.click(screen.getByText(copy("proxy.fixed.title")).closest("summary")); await screen.findByRole("combobox", { name: copy("proxy.fixed.group") }); }
async function choose(label, text) { await userEvent.click(screen.getByRole("combobox", { name: label })); await userEvent.click(await screen.findByRole("option", { name: text })); }
async function selectTarget() {
  await choose(copy("proxy.fixed.group"), "supplier@example.com");
  await choose(copy("proxy.fixed.key"), copy("proxy.fixed.key_reference", { index: 2, reference: "native-ref" }));
  await choose(copy("proxy.fixed.model"), "public-model");
}
it("does no reads while collapsed and requires exact native selection plus preview before any model run", async () => {
  render(<FixedTaskPanel />); expect(fixedTaskApi.targets).not.toHaveBeenCalled(); expect(fixedTaskApi.list).not.toHaveBeenCalled();
  await open(); await selectTarget(); expect(screen.getByRole("button", { name: copy("proxy.fixed.run") })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: copy("proxy.fixed.prepare") }));
  await waitFor(() => expect(screen.getByRole("button", { name: copy("proxy.fixed.run") })).toBeEnabled());
  const prepared = (await fixedTaskApi.prepare.mock.results[0].value).preview;
  expect(screen.getByText(copy("proxy.fixed.preview_expiry", { time: new Date(prepared.expiresAt).toLocaleString("en") }))).toBeInTheDocument();
  const taskPreview = screen.getByRole("region", { name: copy("proxy.fixed.preview_details") });
  expect(within(taskPreview).getAllByRole("listitem")).toHaveLength(4);
  expect(within(taskPreview).getByText(copy("proxy.fixed.check.tool-sum"))).toBeInTheDocument();
  expect(fixedTaskApi.prepare).toHaveBeenCalledWith({ ...target, revision: '"one"' }, expect.any(AbortSignal)); expect(fixedTaskApi.start).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: copy("proxy.fixed.run") }));
  await waitFor(() => expect(fixedTaskApi.start).toHaveBeenCalledWith("preview-one", 1, 15000));
});
it("locks double mutations and consumes previews on unknown start outcomes while recovering saved jobs", async () => {
  let finish; fixedTaskApi.start.mockImplementation(() => new Promise((_resolve, reject) => { finish = reject; }));
  render(<FixedTaskPanel />); await open(); await selectTarget(); await userEvent.click(screen.getByRole("button", { name: copy("proxy.fixed.prepare") }));
  const run = await screen.findByRole("button", { name: copy("proxy.fixed.run") }); await waitFor(() => expect(run).toBeEnabled());
  fireEvent.click(run); fireEvent.click(run); expect(fixedTaskApi.start).toHaveBeenCalledTimes(1);
  fixedTaskApi.list.mockResolvedValue({ jobs: [job] }); await act(async () => finish(new TypeError("Failed to fetch")));
  expect(await screen.findByRole("alert")).toHaveTextContent(copy("proxy.fixed.start_unknown")); expect(screen.getByRole("button", { name: copy("proxy.fixed.run") })).toBeDisabled();
  await userEvent.click(await screen.findByRole("button", { name: copy("proxy.fixed.inspect_job", { source: source.label, model: target.model }) }));
  expect(await screen.findByRole("region", { name: copy("proxy.fixed.detail") })).toBeInTheDocument();
});
it("aborts an old scoped preview and ignores its late response", async () => {
  let finish; fixedTaskApi.prepare.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<FixedTaskPanel />); await open(); await selectTarget(); await userEvent.click(screen.getByRole("button", { name: copy("proxy.fixed.prepare") }));
  const signal = fixedTaskApi.prepare.mock.calls[0][1]; await choose(copy("proxy.fixed.model"), "other-public"); expect(signal.aborted).toBe(true);
  await act(async () => finish({ preview: preview() })); expect(screen.getByRole("button", { name: copy("proxy.fixed.run") })).toBeDisabled();
  expect(screen.queryByText(copy("proxy.fixed.preview_core", { version: "8.0.76" }))).not.toBeInTheDocument();
});
it("does not attach an old start response to a new scope, and retains the server job in history", async () => {
  let finish; fixedTaskApi.start.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<FixedTaskPanel />); await open(); await selectTarget(); await userEvent.click(screen.getByRole("button", { name: copy("proxy.fixed.prepare") }));
  await waitFor(() => expect(screen.getByRole("button", { name: copy("proxy.fixed.run") })).toBeEnabled()); await userEvent.click(screen.getByRole("button", { name: copy("proxy.fixed.run") }));
  await choose(copy("proxy.fixed.model"), "other-public"); fixedTaskApi.list.mockResolvedValue({ jobs: [job] }); await act(async () => finish({ job }));
  expect(screen.queryByRole("region", { name: copy("proxy.fixed.detail") })).not.toBeInTheDocument();
  expect(await screen.findByRole("button", { name: copy("proxy.fixed.inspect_job", { source: source.label, model: target.model }) })).toBeInTheDocument();
});
it("disables an expired preview and rejects changed native revisions while retaining actionable errors", async () => {
  fixedTaskApi.prepare.mockResolvedValueOnce({ preview: { ...preview(), expiresAt: Date.now() - 1000 } });
  render(<FixedTaskPanel />); await open(); await selectTarget(); await userEvent.click(screen.getByRole("button", { name: copy("proxy.fixed.prepare") }));
  expect(await screen.findByText(copy("proxy.fixed.preview_expired"))).toBeInTheDocument(); expect(screen.getByRole("button", { name: copy("proxy.fixed.run") })).toBeDisabled();
  fixedTaskApi.prepare.mockRejectedValueOnce(new Error("FIXED_TASK_TARGET_CHANGED")); await userEvent.click(screen.getByRole("button", { name: copy("proxy.fixed.prepare") }));
  expect(await screen.findByRole("alert")).toHaveTextContent(copy("proxy.fixed.error_changed")); expect(fixedTaskApi.start).not.toHaveBeenCalled();
  fixedTaskApi.targets.mockResolvedValueOnce({ ...inventory, revision: '"two"' }); await userEvent.click(screen.getByRole("button", { name: copy("proxy.fixed.refresh_targets") }));
  await waitFor(() => expect(screen.getByRole("button", { name: copy("proxy.fixed.prepare") })).toBeDisabled());
});
it("names a Command Code session refusal on the failed call", async () => {
  const refused = { ...job, phase: "failed", calls: [{ callId: "call", task: "arithmetic", repeat: 1, turn: 1, requestedModel: "public-model", responseModel: null, nativeExecutions: [], attribution: "unknown", usageKnown: false, outputTokens: null, ttftMs: null, latencyMs: null, decodeTps: null, timingSource: "unknown", costUsd: null, error: "FIXED_TASK_SESSION_ID_REQUIRED", httpStatus: 400 }] };
  fixedTaskApi.list.mockResolvedValue({ jobs: [refused] });
  render(<FixedTaskPanel />); await open();
  await userEvent.click(await screen.findByRole("button", { name: copy("proxy.fixed.inspect_job", { source: source.label, model: target.model }) }));
  const detail = screen.getByRole("region", { name: copy("proxy.fixed.detail") });
  expect(within(detail).getByText(text => text.includes(copy("proxy.fixed.call_session_required")))).toBeInTheDocument();
  expect(within(detail).getByText(text => text.includes(copy("proxy.performance.http_status", { status: 400 })))).toBeInTheDocument();
});
it("shows native model/source facts, unknown usage, client timing and cancellation without exposing bodies", async () => {
  const active = { ...job, phase: "running", calls: [{ callId: "call", task: "arithmetic", repeat: 1, turn: 1, requestedModel: "public-model", responseModel: "reported-model", nativeExecutions: [{ executionId: "native-exec", provider: "fixture" }], attribution: "verified", usageKnown: false, outputTokens: null, ttftMs: 100, latencyMs: 250, decodeTps: null, timingSource: "client", costUsd: null, error: "timeout", request_body: "PRIVATE_BODY" }] };
  fixedTaskApi.list.mockResolvedValue({ jobs: [active] }); fixedTaskApi.cancel.mockResolvedValue({ job: { ...active, phase: "canceled" } });
  render(<FixedTaskPanel />); await open(); await userEvent.click(await screen.findByRole("button", { name: copy("proxy.fixed.inspect_job", { source: source.label, model: target.model }) }));
  const detail = screen.getByRole("region", { name: copy("proxy.fixed.detail") });
  expect(within(detail).getByText("reported-model")).toBeInTheDocument(); expect(within(detail).getByText(copy("proxy.fixed.usage_unknown"))).toBeInTheDocument();
  expect(within(detail).getByText(copy("proxy.fixed.source_verified", { reference: "native-ref" }))).toBeInTheDocument(); expect(within(detail).getByText(/native-exec/)).toBeInTheDocument(); expect(screen.queryByText("PRIVATE_BODY")).not.toBeInTheDocument();
  fixedTaskApi.list.mockResolvedValue({ jobs: [{ ...active, phase: "canceled" }] }); await userEvent.click(within(detail).getByRole("button", { name: copy("proxy.fixed.cancel") })); await waitFor(() => expect(fixedTaskApi.cancel).toHaveBeenCalledWith("saved-job"));
  setProxyPrivacy(true); await waitFor(() => expect(screen.queryByText(source.label)).not.toBeInTheDocument());
});

it("keeps Run disabled when the server cannot preview the known versioned check set", async () => {
  fixedTaskApi.prepare.mockResolvedValueOnce({ preview: { ...preview(), version: 2, tasks: [] } });
  render(<FixedTaskPanel />); await open(); await selectTarget(); await userEvent.click(screen.getByRole("button", { name: copy("proxy.fixed.prepare") }));
  expect(await screen.findByRole("alert")).toHaveTextContent(copy("proxy.fixed.error")); expect(screen.getByRole("button", { name: copy("proxy.fixed.run") })).toBeDisabled(); expect(fixedTaskApi.start).not.toHaveBeenCalled();
});
