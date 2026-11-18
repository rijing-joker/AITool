import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkProviderModelHealth, fetchModels, providerGroupsApi } from "../lib/easy-providers";
import { UpstreamsTab } from "./upstreams-tab";

// Smoke render for the upstreams tab: the batch-health runner references
// module-level memo state during render, so a plain mount is the regression
// guard for load-order crashes (TDZ) in this file — it has no other render
// coverage. Network-touching helpers are stubbed at the module boundary.

vi.mock("../lib/copy", () => ({ copy: (key) => key }));

const emptyRecords = { "codex-api-key": [], "openai-compatibility": [], deepseek: [], "claude-api-key": [], "gemini-api-key": [] };

const MODEL_CATALOG = [{ name: "gpt-4o" }, { name: "gpt-4o-mini", alias: "fast" }, { name: "o3-mini" }];

vi.mock("../lib/easy-providers", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    providerGroupsApi: { get: vi.fn(async () => []), put: vi.fn(async () => ({})) },
    resolveApiAccessRemarks: vi.fn(async () => []),
    managementApi: { request: vi.fn(async () => ({})), put: vi.fn(async () => ({})) },
    fetchModels: vi.fn(async () => MODEL_CATALOG),
    checkProviderModelHealth: vi.fn(async () => ({ success: true, firstTokenLatencyMs: 10 })),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

it("renders the empty upstreams list without crashing at mount", async () => {
  render(<UpstreamsTab />);
  await waitFor(() => expect(screen.getAllByText("proxy.upstream.empty.none").length).toBeGreaterThan(0));
});

const NAME_LABEL = "proxy.upstream.models.namePlaceholder";

const editDialogRecord = () => ({
  name: "OpenAI",
  "base-url": "https://api.openai.com",
  "api-key-entries": [{ "api-key": "sk-test" }],
  models: [{ name: "gpt-4o" }, { name: "gpt-4o-mini", alias: "fast" }, { name: "o3-mini" }],
});

const openEditDialog = async () => {
  const record = editDialogRecord();
  providerGroupsApi.get.mockImplementation(async (section) => {
    return section === "openai-compatibility" ? [record] : [];
  });
  render(<UpstreamsTab />);
  await waitFor(() => expect(screen.getByRole("button", { name: /proxy\.upstream\.provider\.openaiCompat/ })).toBeDefined());
  fireEvent.click(screen.getByRole("button", { name: /proxy\.upstream\.provider\.openaiCompat/ }));
  await waitFor(() => expect(screen.getByRole("button", { name: "proxy.upstream.common.edit" })).toBeDefined());
  fireEvent.click(screen.getByRole("button", { name: "proxy.upstream.common.edit" }));
  return screen.findAllByLabelText(NAME_LABEL);
};

const fetchCatalogInDialog = async (inputs) => {
  fireEvent.click(screen.getByRole("button", { name: "proxy.upstream.models.fetch" }));
  const apply = await screen.findByRole("button", { name: "proxy.upstream.modelDialog.apply" });
  await waitFor(() => expect(apply).not.toHaveAttribute("disabled"));
  fireEvent.click(apply);
  await waitFor(() => expect(screen.queryByRole("button", { name: "proxy.upstream.modelDialog.apply" })).toBeNull());
  return inputs;
};

const suggestionTexts = () =>
  within(screen.getByRole("listbox", { name: NAME_LABEL })).getAllByRole("option").map((option) => option.textContent);

it("suggests the fetched model catalog in the model-name field and filters while typing", async () => {
  const inputs = await fetchCatalogInDialog(await openEditDialog());
  fireEvent.focus(inputs[0]);
  // The field starts filled with the configured name, so the open list shows
  // the exact match plus catalog entries extending it.
  expect(suggestionTexts()).toEqual(["gpt-4o", "gpt-4o-minifast"]);
  fireEvent.change(inputs[0], { target: { value: "mini" } });
  expect(suggestionTexts()).toEqual(["gpt-4o-minifast", "o3-mini"]);
});

it("fills the model name from a picked suggestion and keeps free text without suggestions", async () => {
  const inputs = await fetchCatalogInDialog(await openEditDialog());
  fireEvent.focus(inputs[0]);
  fireEvent.change(inputs[0], { target: { value: "mini" } });
  fireEvent.mouseDown(within(screen.getByRole("listbox", { name: NAME_LABEL })).getAllByRole("option")[0]);
  await waitFor(() => expect(inputs[0]).toHaveValue("gpt-4o-mini"));
  expect(screen.queryByRole("listbox", { name: NAME_LABEL })).toBeNull();

  fireEvent.change(inputs[0], { target: { value: "my-custom-model" } });
  expect(inputs[0]).toHaveValue("my-custom-model");
  expect(screen.queryByRole("listbox", { name: NAME_LABEL })).toBeNull();
});

it("completes a partial name with the keyboard and closes on Escape", async () => {
  const inputs = await fetchCatalogInDialog(await openEditDialog());
  fireEvent.focus(inputs[0]);
  fireEvent.change(inputs[0], { target: { value: "4" } });
  fireEvent.keyDown(inputs[0], { key: "ArrowDown" });
  fireEvent.keyDown(inputs[0], { key: "Enter" });
  expect(inputs[0]).toHaveValue("gpt-4o-mini");
  expect(screen.queryByRole("listbox", { name: NAME_LABEL })).toBeNull();

  fireEvent.change(inputs[0], { target: { value: "o3-m" } });
  expect(screen.getByRole("listbox", { name: NAME_LABEL })).toBeDefined();
  fireEvent.keyDown(inputs[0], { key: "Escape" });
  expect(screen.queryByRole("listbox", { name: NAME_LABEL })).toBeNull();
  // The first Escape belongs to the suggestions; the form must survive it.
  expect(screen.getByRole("dialog")).toBeDefined();
  expect(inputs[0].isConnected).toBe(true);
});

it("lets Enter fall through when the typed name is the exact top match", async () => {
  const inputs = await fetchCatalogInDialog(await openEditDialog());
  fireEvent.focus(inputs[0]);
  fireEvent.change(inputs[0], { target: { value: "gpt-4o" } });
  fireEvent.keyDown(inputs[0], { key: "Enter" });
  expect(inputs[0]).toHaveValue("gpt-4o");
  expect(screen.getByRole("listbox", { name: NAME_LABEL })).toBeDefined();
});

it("keeps the model-name field a plain input before any catalog was fetched", async () => {
  const inputs = await openEditDialog();
  fireEvent.focus(inputs[0]);
  expect(screen.queryByRole("listbox", { name: NAME_LABEL })).toBeNull();
  fireEvent.change(inputs[0], { target: { value: "custom-name" } });
  expect(inputs[0]).toHaveValue("custom-name");
  expect(screen.queryByRole("listbox", { name: NAME_LABEL })).toBeNull();
});

async function openProviderEditDialog(section, label, record) {
  providerGroupsApi.get.mockImplementation(async (query) => {
    return query === section ? [record] : [];
  });
  render(<UpstreamsTab />);
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`proxy\\.upstream\\.provider\\.${label}`) }));
  fireEvent.click(await screen.findByRole("button", { name: "proxy.upstream.common.edit" }));
}

it.each(["interactions", "vertex", "xai", "meta"])("discovers models using the %s protocol", async (provider) => {
  await openProviderEditDialog(`${provider}-api-key`, provider, {
    name: "New provider", keys: [{ "api-key": "fixture-key" }], models: [{ name: "fixture-model" }],
  });
  fireEvent.click(await screen.findByRole("button", { name: "proxy.upstream.models.fetch" }));
  await waitFor(() => expect(fetchModels).toHaveBeenCalledWith(provider, "", "fixture-key", undefined, {}, undefined, ""));
});

it.each([
  ["http://key.test:8001", "http://key.test:8001"],
  [null, "http://group.test:8000"],
  ["", ""],
])("discovers models with the selected key's proxy override %s", async (override, expected) => {
  await openProviderEditDialog("openai-compatibility", "openaiCompat", {
    name: "Proxy group", "base-url": "https://example.test/v1", "proxy-url": "http://group.test:8000",
    keys: [{ "api-key": "first-key", "proxy-url": "http://first.test:8002" }, { "api-key": "selected-key", "proxy-url": override }],
    models: [{ name: "fixture-model" }],
  });
  const keySelect = await screen.findByLabelText("proxy.upstream.groups.discoveryKey");
  fireEvent.change(keySelect, { target: { value: keySelect.options[1].value } });
  fireEvent.click(screen.getByRole("button", { name: "proxy.upstream.models.fetch" }));
  await waitFor(() => expect(fetchModels).toHaveBeenCalledWith("openai", "https://example.test/v1", "selected-key", undefined, {}, undefined, expected));
});

it("uses the chosen credential's proxy, headers and models for batch health checks", async () => {
  const record = {
    name: "Proxy group", "base-url": "https://example.test/v1", "proxy-url": "http://group.test:8000",
    models: [{ name: "group-model" }], headers: { "x-group": "group" },
    keys: [{ "api-key": "selected-key", "proxy-url": "http://key.test:8001", "auth-index": "key-index",
      headers: { "x-key": "key" }, models: [{ name: "key-model" }] }],
  };
  providerGroupsApi.get.mockImplementation(async (section) => {
    return section === "codex-api-key" ? [record] : [];
  });
  render(<UpstreamsTab />);
  const check = await screen.findByRole("button", { name: "proxy.upstream.batch.action" });
  await waitFor(() => expect(check).not.toBeDisabled());
  fireEvent.click(check);
  await waitFor(() => expect(checkProviderModelHealth).toHaveBeenCalledWith(expect.objectContaining({
    provider: "codex", apiKeys: ["selected-key"], authIndex: "key-index", customHeaders: { "x-key": "key" },
    proxyUrl: "http://key.test:8001",
  }), "key-model"));
});

it("keeps an edited upstream until the user explicitly discards it", async () => {
  await openEditDialog();
  const endpoint = screen.getByLabelText("proxy.upstream.field.baseUrl");
  fireEvent.change(endpoint, { target: { value: "https://changed.example" } });
  fireEvent.click(screen.getByRole("button", { name: "proxy.upstream.common.close" }));
  await screen.findByText("shared.unsaved.title");
  fireEvent.click(screen.getByRole("button", { name: "shared.unsaved.keep_editing" }));
  expect(endpoint).toHaveValue("https://changed.example");
  fireEvent.click(screen.getByRole("button", { name: "proxy.upstream.common.close" }));
  fireEvent.click(screen.getByRole("button", { name: "shared.unsaved.discard" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(providerGroupsApi.put).not.toHaveBeenCalled();
});

it("saves a model exclusion only on the selected native key and retains the state on a conflict", async () => {
  fetchModels.mockResolvedValueOnce([{ name: "gpt-4o" }]);
  let record = { name: "Native Claude", keys: [{ "api-key": "first" }, { "api-key": "second" }], models: [{ name: "gpt-4o" }] };
  providerGroupsApi.get.mockImplementation(async section => { return section === "claude-api-key" ? [record] : []; });
  providerGroupsApi.put.mockImplementation(async (_section, groups) => { record = groups[0]; return {}; });
  render(<UpstreamsTab />);
  fireEvent.click(await screen.findByRole("button", { name: /proxy\.upstream\.provider\.claude/ }));
  fireEvent.click(await screen.findByRole("button", { name: "proxy.upstream.health.action" }));
  const enable = await screen.findByRole("checkbox", { name: "proxy.upstream.health.modelEnabled" });
  fireEvent.click(enable);
  await waitFor(() => expect(enable).not.toBeChecked());
  expect(record.keys[0]["excluded-models"]).toEqual(["gpt-4o"]);
  expect(record.keys[1]["excluded-models"]).toBeUndefined();
  providerGroupsApi.put.mockRejectedValueOnce(new Error("Revision conflict"));
  fireEvent.click(enable);
  await screen.findByText("Revision conflict");
  expect(enable).not.toBeChecked();
});

it("uses the model mapping editor for compatible groups without ineffective per-key switches", async () => {
  const record = editDialogRecord();
  providerGroupsApi.get.mockImplementation(async section => { return section === "openai-compatibility" ? [record] : []; });
  render(<UpstreamsTab />);
  fireEvent.click(await screen.findByRole("button", { name: /proxy\.upstream\.provider\.openaiCompat/ }));
  fireEvent.click(await screen.findByRole("button", { name: "proxy.upstream.health.action" }));
  await screen.findByText("proxy.upstream.health.compatibleScope");
  expect(within(screen.getByRole("dialog")).queryByRole("checkbox", { name: "proxy.upstream.health.modelEnabled" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "proxy.upstream.health.editMappings" }));
  expect((await screen.findAllByLabelText(NAME_LABEL)).length).toBeGreaterThan(0);
});

it("keeps budget-exhausted results distinct and aborts direct health calls on close", async () => {
  fetchModels.mockResolvedValueOnce([{ name: "gpt-4o" }]);
  const record = { name: "Native Claude", keys: [{ "api-key": "fixture" }], models: [{ name: "gpt-4o" }] };
  providerGroupsApi.get.mockImplementation(async section => section === "claude-api-key" ? [record] : []);
  checkProviderModelHealth.mockResolvedValueOnce({ model: "gpt-4o", status: "budget-exhausted", success: false, budgetExhausted: true, responseLatencyMs: 10 });
  render(<UpstreamsTab />);
  fireEvent.click(await screen.findByRole("button", { name: /proxy\.upstream\.provider\.claude/ }));
  fireEvent.click(await screen.findByRole("button", { name: "proxy.upstream.health.action" }));
  const check = await screen.findByRole("button", { name: "proxy.upstream.health.checkOne" });
  await waitFor(() => expect(check).not.toBeDisabled());
  fireEvent.click(check);
  await screen.findByText("proxy.upstream.health.budgetDetail");
  expect(screen.getByText(/proxy.upstream.health.budgetExhausted/)).toHaveClass("text-amber-800");
  expect(screen.queryByText("proxy.upstream.health.healthy")).toBeNull();
  expect(screen.queryByText(/proxy.upstream.health.firstTokenInline/)).toBeNull();
  const signal = checkProviderModelHealth.mock.calls.at(-1)[0].signal;
  expect(signal.aborted).toBe(false);
  fireEvent.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: "proxy.upstream.common.close" }).at(-1));
  expect(signal.aborted).toBe(true);
});

it("batch health never marks budget exhaustion as green or checks its balance", async () => {
  providerGroupsApi.get.mockImplementation(async section => section === "openai-compatibility" ? [editDialogRecord()] : []);
  checkProviderModelHealth.mockResolvedValueOnce({ model: "gpt-4o", status: "budget-exhausted", success: false, budgetExhausted: true, responseLatencyMs: 10 });
  render(<UpstreamsTab />);
  fireEvent.click(await screen.findByRole("button", { name: /proxy\.upstream\.provider\.openaiCompat/ }));
  const check = await screen.findByRole("button", { name: "proxy.upstream.batch.action" });
  await waitFor(() => expect(check).not.toBeDisabled());
  fireEvent.click(check);
  expect(await screen.findByText("proxy.upstream.health.budgetExhausted")).toHaveClass("text-amber-800");
  expect(screen.queryByText("proxy.upstream.batch.healthy_short")).toBeNull();
});
