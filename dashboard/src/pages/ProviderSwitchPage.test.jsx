import React from "react";
import { MemoryRouter } from "react-router";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, it, vi } from "vitest";
import { ProviderSwitchPage } from "./ProviderSwitchPage";
import { providerSwitchApi } from "../lib/provider-switch-api";

vi.mock("../ui/components/UnsavedChangesGuard", () => ({ UnsavedChangesGuard: () => null }));
vi.mock("../lib/copy", () => ({ copy: (key) => key }));
const mocks = vi.hoisted(() => ({
  status: {
    apps: [{ app: "claude", current: null, providers: [] }],
    visibleApps: {},
    storagePath: "/tmp/x",
  },
}));
vi.mock("../lib/provider-switch-api", () => ({
  promptsApi: {
    list: vi.fn(async () => ({ ok: true, app: "claude", prompts: [], targetPath: "/x/CLAUDE.md" })),
    upsert: vi.fn(), enable: vi.fn(), remove: vi.fn(), import: vi.fn(),
  },
  providerSwitchApi: {
    getStatus: vi.fn(async () => mocks.status),
    getCodexClient: vi.fn(async () => ({ client: { daemon: false, others: false } })),
    restartCodexDaemon: vi.fn(),
    acknowledgeCodexClients: vi.fn(),
    listBackups: vi.fn(async () => ({ backups: [] })),
    getPresets: vi.fn(async () => ({ presets: [] })),
    getFailover: vi.fn(async () => ({ failover: { config: { enabled: false, autoSwitch: false, windowMinutes: 30, minRequests: 5, failureRatePct: 50, cooldownMinutes: 30 }, apps: {}, suggestions: [], cooldowns: [], actions: [] } })),
    updateFailover: vi.fn(),
    runFailoverEvaluation: vi.fn(),
    switchProvider: vi.fn(),
    deleteProvider: vi.fn(),
    exportEncryptedBackup: vi.fn(),
    importEncryptedBackup: vi.fn(),
    getPiPromptFile: vi.fn(),
    replacePiPromptFile: vi.fn(),
    deletePiPromptFile: vi.fn(),
  },
  piPromptFilesApi: { get: vi.fn(), replace: vi.fn(), remove: vi.fn() },
  universalProvidersApi: {
    list: vi.fn(async () => ({ ok: true, providers: [] })),
    upsert: vi.fn(), sync: vi.fn(), remove: vi.fn(),
  },
  profilesApi: {
    list: vi.fn(async () => ({ ok: true, profiles: [], currentIds: {} })),
    create: vi.fn(), update: vi.fn(), remove: vi.fn(), apply: vi.fn(),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  providerSwitchApi.getStatus.mockReset().mockResolvedValue(mocks.status);
  providerSwitchApi.getFailover.mockReset().mockResolvedValue({
    failover: { config: { enabled: false, autoSwitch: false }, apps: {}, suggestions: [], cooldowns: [], actions: [] },
  });
  providerSwitchApi.runFailoverEvaluation.mockReset().mockResolvedValue({ actions: [] });
});
afterEach(() => vi.unstubAllGlobals());

function clientOptionsFixture(save, { selectDirectory } = {}) {
  providerSwitchApi.getStatus.mockResolvedValue({
    apps: ["claude", "codex"].map(app => ({ app, current: null, providers: [] })), visibleApps: {}, storagePath: "/tmp/x",
  });
  let directory = "";
  const argsByDirectory = { "": {}, "/alternate": { claude: ["--debug"], codex: ["--search"] } };
  const selections = [];
  vi.stubGlobal("fetch", vi.fn(async (url, options = {}) => {
    let data;
    if (url === "/api/local-auth") data = { token: "fixture" };
    else if (url.endsWith("/environments")) {
      if (options.method === "PUT") {
        const body = JSON.parse(options.body);
        selections.push(body);
        const result = await selectDirectory?.(body);
        if (result?.ok === false) return { ok: false, status: 409, json: async () => result };
        directory = body.directory;
      }
      data = { ok: true, apps: ["claude", "codex"], roots: directory ? { claude: directory } : {}, revision: directory || "default" };
    }
    else if (url.endsWith("/client-options")) {
      if (options.method === "POST") {
        const body = JSON.parse(options.body);
        if (save) return { ok: true, json: async () => save(body) };
        argsByDirectory[directory] = { ...argsByDirectory[directory], [body.app]: body.args };
      }
      data = { ok: true, args: argsByDirectory[directory] || {}, revision: "args-revision" };
    } else if (url.endsWith("/claude/language")) data = { ok: true, language: directory ? "日本語" : "English", revision: "language-revision" };
    else if (url.endsWith("/claude/cache-ttl")) data = { ok: true, values: { promptCacheTtl: null, subagentPromptCacheTtl: null }, environment: {}, revision: "cache-revision" };
    else data = { ok: false, error: "Unused fixture endpoint" };
    return { ok: data.ok !== false, json: async () => data };
  }));
  return { selections, argsByDirectory };
}

it("blocks directory changes until client drafts are saved or reverted", async () => {
  const { selections } = clientOptionsFixture();
  render(<MemoryRouter><ProviderSwitchPage /></MemoryRouter>);
  const args = await screen.findByLabelText("pswitch.client_options.args");
  await waitFor(() => expect(args).toBeEnabled());
  fireEvent.click(screen.getByText("pswitch.client_options.title"));
  fireEvent.click(screen.getByText("config_directory.title"));
  const root = await screen.findByLabelText("config_directory.path");
  const select = within(root.closest("details")).getByRole("button", { name: "shared.action.save" });
  fireEvent.change(root, { target: { value: "/alternate" } });
  fireEvent.change(args, { target: { value: '["--verbose"]' } });
  expect(select).toBeDisabled();
  fireEvent.click(select);
  expect(selections).toHaveLength(0);
  expect(args).toHaveValue('["--verbose"]');
  fireEvent.click(within(args.closest("details")).getAllByRole("button", { name: "proxy.action.revert" }).find(button => !button.disabled));
  await waitFor(() => expect(select).toBeEnabled());
  const language = screen.getByLabelText("pswitch.client_options.language_value");
  fireEvent.change(language, { target: { value: "French" } });
  expect(select).toBeDisabled();
});

it("reloads client configuration on directory selection and retains the active app", async () => {
  const { argsByDirectory } = clientOptionsFixture();
  render(<MemoryRouter><ProviderSwitchPage /></MemoryRouter>);
  const oldArgs = await screen.findByLabelText("pswitch.client_options.args");
  await waitFor(() => expect(oldArgs).toBeEnabled());
  fireEvent.click(screen.getByRole("tab", { name: "pswitch.tab.codex" }));
  fireEvent.click(screen.getByText("config_directory.title"));
  const root = await screen.findByLabelText("config_directory.path");
  fireEvent.change(root, { target: { value: "/alternate" } });
  fireEvent.click(within(root.closest("details")).getByRole("button", { name: "shared.action.save" }));
  await waitFor(() => expect(screen.getByLabelText("pswitch.client_options.args")).toHaveValue(JSON.stringify(["--search"], null, 2)));
  expect(screen.getByRole("tab", { name: "pswitch.tab.codex" })).toHaveAttribute("aria-selected", "true");
  fireEvent.click(screen.getByRole("tab", { name: "pswitch.tab.claude" }));
  fireEvent.click(screen.getByText("pswitch.client_options.title"));
  expect(await screen.findByLabelText("pswitch.client_options.language_value")).toHaveValue("日本語");
  const args = screen.getByLabelText("pswitch.client_options.args");
  await waitFor(() => expect(args).toHaveValue(JSON.stringify(["--debug"], null, 2)));
  fireEvent.change(args, { target: { value: '["--verbose"]' } });
  fireEvent.click(within(args.closest("details")).getByRole("button", { name: "shared.action.save" }));
  await waitFor(() => expect(argsByDirectory["/alternate"].claude).toEqual(["--verbose"]));
  expect(argsByDirectory[""]).toEqual({});
});

it("keeps the old editor after a failed directory selection and blocks interaction while selecting", async () => {
  let finish;
  clientOptionsFixture(undefined, { selectDirectory: () => new Promise(resolve => { finish = resolve; }) });
  render(<MemoryRouter><ProviderSwitchPage /></MemoryRouter>);
  const args = await screen.findByLabelText("pswitch.client_options.args");
  await waitFor(() => expect(args).toBeEnabled());
  fireEvent.click(screen.getByText("config_directory.title"));
  const root = await screen.findByLabelText("config_directory.path");
  fireEvent.change(root, { target: { value: "/alternate" } });
  fireEvent.click(within(root.closest("details")).getByRole("button", { name: "shared.action.save" }));
  await waitFor(() => expect(finish).toBeTypeOf("function"));
  expect(args.closest("[inert]")).not.toBeNull();
  await act(async () => finish({ ok: false, code: "NATIVE_CONFIG_CONFLICT" }));
  await screen.findByText("native_config.conflict");
  expect(screen.getByLabelText("pswitch.client_options.args")).toBe(args);
  expect(args.closest("[inert]")).toBeNull();
  expect(args).toHaveValue("[]");
  expect(root).toHaveValue("/alternate");
});

it("keeps client language and argv drafts until a tab change is explicitly discarded", async () => {
  clientOptionsFixture();
  render(<MemoryRouter><ProviderSwitchPage /></MemoryRouter>);
  const args = await screen.findByLabelText("pswitch.client_options.args");
  await waitFor(() => expect(args).toBeEnabled());
  fireEvent.click(screen.getByText("pswitch.client_options.title"));
  const language = await screen.findByLabelText("pswitch.client_options.language_value");
  fireEvent.change(args, { target: { value: '["--verbose"]' } });
  fireEvent.change(language, { target: { value: "日本語" } });
  fireEvent.click(screen.getByRole("tab", { name: "pswitch.tab.codex" }));
  const dialog = await screen.findByRole("dialog", { name: "shared.unsaved.title" });
  expect(screen.getByRole("tab", { name: "pswitch.tab.claude", hidden: true })).toHaveAttribute("aria-selected", "true");
  fireEvent.click(within(dialog).getByRole("button", { name: "shared.unsaved.keep_editing" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(args).toHaveValue('["--verbose"]');
  expect(language).toHaveValue("日本語");
  fireEvent.keyDown(screen.getByRole("tab", { name: "pswitch.tab.claude" }), { key: "ArrowRight" });
  const confirm = await screen.findByRole("dialog", { name: "shared.unsaved.title" });
  fireEvent.click(within(confirm).getByRole("button", { name: "shared.unsaved.discard" }));
  await waitFor(() => expect(screen.getByRole("tab", { name: "pswitch.tab.codex" })).toHaveAttribute("aria-selected", "true"));
  fireEvent.click(screen.getByRole("tab", { name: "pswitch.tab.claude" }));
  await waitFor(() => expect(screen.getByLabelText("pswitch.client_options.args")).toHaveValue("[]"));
  expect(await screen.findByLabelText("pswitch.client_options.language_value")).toHaveValue("English");
});

it.each(["success", "failure"])("keeps the client mounted during a pending save (%s)", async outcome => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  clientOptionsFixture(() => { return pending; });
  render(<MemoryRouter><ProviderSwitchPage /></MemoryRouter>);
  const args = await screen.findByLabelText("pswitch.client_options.args");
  await waitFor(() => expect(args).toBeEnabled());
  fireEvent.click(screen.getByText("pswitch.client_options.title"));
  fireEvent.change(args, { target: { value: '["--verbose"]' } });
  fireEvent.click(within(args.closest("details")).getByRole("button", { name: "shared.action.save" }));
  await waitFor(() => expect(args).toBeDisabled());
  const directoryInput = screen.getByLabelText("config_directory.path");
  expect(directoryInput).toBeDisabled();
  fireEvent.click(screen.getByRole("tab", { name: "pswitch.tab.codex" }));
  expect(screen.getByRole("tab", { name: "pswitch.tab.claude" })).toHaveAttribute("aria-selected", "true");
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => finish(outcome === "success" ? { ok: true, args: { claude: ["--verbose"] }, revision: "saved" } : { ok: false, error: "synthetic save failure" }));
  await waitFor(() => expect(args).toBeEnabled());
  fireEvent.click(screen.getByRole("tab", { name: "pswitch.tab.codex" }));
  if (outcome === "failure") {
    await screen.findByRole("dialog", { name: "shared.unsaved.title" });
    expect(args).toHaveValue('["--verbose"]');
  } else await waitFor(() => expect(screen.getByRole("tab", { name: "pswitch.tab.codex" })).toHaveAttribute("aria-selected", "true"));
});

it("renders the full provider switch page and opens the prompts tab", async () => {
  render(<MemoryRouter><ProviderSwitchPage /></MemoryRouter>);
  await waitFor(() => expect(screen.getByRole("tab", { name: "pswitch.prompts.tab" })).toBeTruthy());
  fireEvent.click(screen.getByRole("tab", { name: "pswitch.prompts.tab" }));
  await screen.findByText("pswitch.prompts.title");
  // the pi resources section only renders on the pi app chip
  fireEvent.click(screen.getByRole("button", { name: "pswitch.tab.pi" }));
  await screen.findByText("pswitch.pi_files.title");
});

it.each(["succeeds", "fails"])("auto failover can run again after an evaluation %s", async (outcome) => {
  providerSwitchApi.getFailover.mockResolvedValue({
    failover: {
      config: { enabled: true, autoSwitch: true },
      apps: {},
      suggestions: [{ app: "claude", id: "backup", name: "Backup" }],
      cooldowns: [],
      actions: [],
    },
  });
  let finish;
  const pending = new Promise((resolve, reject) => {
    finish = () => outcome === "succeeds" ? resolve({ actions: [] }) : reject(new Error("temporary failure"));
  });
  providerSwitchApi.runFailoverEvaluation.mockReturnValueOnce(pending);
  render(<MemoryRouter><ProviderSwitchPage /></MemoryRouter>);
  await waitFor(() => expect(providerSwitchApi.runFailoverEvaluation).toHaveBeenCalledTimes(1));

  // Focus uses the same visible-polling callback as the scheduled refresh.
  const reads = providerSwitchApi.getFailover.mock.calls.length;
  fireEvent.focus(window);
  await waitFor(() => expect(providerSwitchApi.getFailover.mock.calls.length).toBeGreaterThan(reads));
  expect(providerSwitchApi.runFailoverEvaluation).toHaveBeenCalledTimes(1);
  await act(async () => { finish(); });

  fireEvent.focus(window);
  await waitFor(() => expect(providerSwitchApi.runFailoverEvaluation).toHaveBeenCalledTimes(2));
});

it("the provider search resets when the app tab changes and matches website URLs", async () => {
  providerSwitchApi.getStatus.mockResolvedValue({
    apps: [
      { app: "claude", current: null, providers: [
        { id: "p1", name: "Alpha Relay", notes: "", websiteUrl: "https://relay.example.com", settingsConfig: { env: {} } },
      ] },
      { app: "codex", current: null, providers: [
        { id: "p2", name: "Beta Relay", notes: "", websiteUrl: "https://other.example.com", settingsConfig: {} },
      ] },
    ],
    visibleApps: {},
    storagePath: "/tmp/x",
  });
  render(<MemoryRouter><ProviderSwitchPage /></MemoryRouter>);
  await waitFor(() => expect(screen.getByText("pswitch.section.providers")).toBeTruthy());

  fireEvent.click(screen.getByRole("button", { name: "pswitch.search.toggle_aria" }));
  const input = screen.getByLabelText("pswitch.search.aria");
  fireEvent.change(input, { target: { value: "relay.example.com" } });
  expect(screen.getByText("Alpha Relay")).toBeTruthy();
  expect(screen.queryByText("Beta Relay")).toBeNull();

  // Switching the app tab closes the panel and clears the filter (cc-switch
  // behavior): the codex list renders unfiltered with the search UI gone.
  fireEvent.click(screen.getByRole("tab", { name: "pswitch.tab.codex" }));
  await waitFor(() => expect(screen.getByText("Beta Relay")).toBeTruthy());
  expect(screen.queryByLabelText("pswitch.search.aria")).toBeNull();
});

function providerStatus(current = "a") {
  return {
    apps: [{ app: "claude", current, providers: [
      { id: "a", name: "Primary", category: "custom", settingsConfig: {} },
      { id: "b", name: "Backup", category: "custom", settingsConfig: {} },
    ] }],
    visibleApps: { claude: true }, storagePath: "/tmp/providers",
  };
}

it("shows a failed switch inside its confirmation and lets the user retry", async () => {
  providerSwitchApi.getStatus.mockResolvedValue(providerStatus());
  providerSwitchApi.switchProvider.mockRejectedValueOnce(new Error("Write denied"))
    .mockResolvedValueOnce({ wrote: ["settings.json"] });
  render(<MemoryRouter><ProviderSwitchPage /></MemoryRouter>);
  await screen.findByText("Backup");
  fireEvent.click(screen.getAllByRole("button", { name: "pswitch.action.switch" }).find(button => !button.disabled));
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "pswitch.action.switch" }));
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("Write denied");
  fireEvent.click(within(dialog).getByRole("button", { name: "pswitch.action.switch" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(providerSwitchApi.switchProvider).toHaveBeenCalledTimes(2);
});

it("keeps a failed failover save and its error inside the editor", async () => {
  providerSwitchApi.getStatus.mockResolvedValue(providerStatus());
  providerSwitchApi.updateFailover.mockRejectedValue(new Error("Settings unavailable"));
  render(<MemoryRouter><ProviderSwitchPage /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: "pswitch.failover.settings" }));
  const dialog = screen.getByRole("dialog");
  const window = within(dialog).getByLabelText("pswitch.failover.window");
  fireEvent.change(window, { target: { value: "15" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "shared.action.save" }));
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("Settings unavailable");
  expect(window).toHaveValue("15");
});

it("closes a successfully imported backup and refreshes provider status", async () => {
  providerSwitchApi.getStatus.mockResolvedValue(providerStatus());
  providerSwitchApi.importEncryptedBackup.mockResolvedValue({ restored: ["providers.json"] });
  render(<MemoryRouter><ProviderSwitchPage /></MemoryRouter>);
  await screen.findByText("Backup");
  fireEvent.click(screen.getByRole("button", { name: "pswitch.encrypted.import" }));
  const dialog = screen.getByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("pswitch.encrypted.passphrase"), { target: { value: "password123" } });
  fireEvent.change(within(dialog).getByLabelText("pswitch.encrypted.file"), { target: { files: [{ text: async () => "{}" }] } });
  const submit = within(dialog).getByRole("button", { name: "pswitch.encrypted.import" });
  await waitFor(() => expect(submit).toBeEnabled());
  const reads = providerSwitchApi.getStatus.mock.calls.length;
  fireEvent.click(submit);
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(providerSwitchApi.getStatus.mock.calls.length).toBeGreaterThan(reads);
  expect(screen.queryByText(/showToast is not defined/)).not.toBeInTheDocument();
});

it("refreshes the current provider after an automatic failover", async () => {
  let switched = false;
  providerSwitchApi.getStatus.mockImplementation(async () => providerStatus(switched ? "b" : "a"));
  providerSwitchApi.getFailover.mockImplementation(async () => ({ failover: {
    config: { enabled: true, autoSwitch: true }, apps: {}, cooldowns: [],
    suggestions: switched ? [] : [{ app: "claude", id: "b", name: "Backup" }],
  } }));
  providerSwitchApi.runFailoverEvaluation.mockImplementation(async () => { switched = true; return { actions: [] }; });
  render(<MemoryRouter><ProviderSwitchPage /></MemoryRouter>);
  await waitFor(() => expect(screen.getByText("pswitch.current_badge").parentElement).toHaveTextContent("Backup"));
  expect(providerSwitchApi.runFailoverEvaluation).toHaveBeenCalledTimes(1);
});

it("shows the explicit Claude model restart instruction after the switch completes", async () => {
  providerSwitchApi.getStatus.mockResolvedValue(providerStatus());
  let finish;
  providerSwitchApi.switchProvider.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(<MemoryRouter><ProviderSwitchPage /></MemoryRouter>);
  await screen.findByText("Backup");
  fireEvent.click(screen.getAllByRole("button", { name: "pswitch.action.switch" }).find(button => !button.disabled));
  const dialog = screen.getByRole("dialog"); fireEvent.click(within(dialog).getByRole("button", { name: "pswitch.action.switch" }));
  expect(screen.queryByText(/pswitch.claude.model_restart/)).not.toBeInTheDocument();
  await act(async () => finish({ wrote: ["settings.json"], claudeEnv: { keys: [], restartKeys: ["ANTHROPIC_MODEL"] } }));
  expect(await screen.findByText(/pswitch.claude.model_restart/)).toBeInTheDocument();
});

it("explains an incomplete Claude configuration change beside the provider controls", async () => {
  const status = providerStatus(); status.apps[0].claudeEnv = { state: "needsReview" };
  providerSwitchApi.getStatus.mockResolvedValue(status);
  render(<MemoryRouter><ProviderSwitchPage /></MemoryRouter>);
  expect(await screen.findByText("pswitch.claude.cleanup_review")).toBeInTheDocument();
  expect(screen.getByText("pswitch.claude.cleanup_review")).toHaveAttribute("role", "status");
});
