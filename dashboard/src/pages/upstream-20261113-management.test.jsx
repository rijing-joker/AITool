import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { copy, getCopyLocale, setCopyLocale } from "../lib/copy";
import { providerSwitchApi } from "../lib/provider-switch-api";
import { ProxyQuotaOverview } from "./proxy-quota-overview";
import { ProviderCopilotDialog } from "./provider-copilot-dialog";
import { SkillCreateLocal } from "./skill-create-local";
import { ManagedCatalogRefresh } from "./managed-catalog-refresh";
import { groupSessions } from "./cli-sessions-model";
vi.mock("../lib/local-api-auth", () => ({ getLocalApiAuthHeaders: async () => ({}) }));
vi.mock("../lib/provider-switch-api", () => ({ providerSwitchApi: { createProvider: vi.fn(), updateProvider: vi.fn() } }));
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal("fetch", vi.fn()); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const account = index => ({ id: `a${index}`, name: `a${index}.json`, provider: "codex", email: `account${String(index).padStart(2, "0")}@fixture.test`, auth_index: String(index), tagIdentity: String(index).padStart(64, "0") });
it("quota values and pagination numbers use interpolated product copy", () => {
  expect(copy("quota.kimi.booster", { value: 25, unit: "CNY" })).toContain("25 CNY");
  expect(copy("proxy.quota.page", { page: 2, pages: 4 })).toContain("2");
  expect(copy("proxy.quota.page", { page: 2, pages: 4 })).not.toMatch(/[{}]/);
  const locale = getCopyLocale();
  try {
    for (const language of ["en", "zh", "zh-TW", "de", "ja", "ko"]) {
      setCopyLocale(language);
      expect(copy("pswitch.kimi.account.used", { value: 99 })).toContain("99%");
      expect(copy("pswitch.kimi.account.used", { value: 99 })).not.toMatch(/[{}]/);
    }
  } finally { setCopyLocale(locale); }
});
it("quota pagination and search do not initiate account requests; unknown usage stays unknown", async () => {
  fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, quota: { rows: [{ label: "5h", remainingPercent: null }], subscriptionActiveUntil: "2030-01-01" } }) });
  render(<ProxyQuotaOverview files={Array.from({ length: 21 }, (_, index) => account(index))} />);
  fireEvent.click(screen.getByText(copy("proxy.quota.overview")));
  expect(screen.getAllByRole("button", { name: copy("proxy.creds.quota.query") })).toHaveLength(20);
  fireEvent.click(screen.getByRole("button", { name: copy("proxy.quota.next") })); expect(screen.getAllByRole("button", { name: copy("proxy.creds.quota.query") })).toHaveLength(1); expect(fetch).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "account00" } }); expect(screen.getAllByRole("button", { name: copy("proxy.creds.quota.query") })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: copy("proxy.creds.quota.query") }));
  await screen.findByText(`5h · ${copy("shared.placeholder.short")}`);
  expect(screen.queryByText(/0%/)).toBeNull(); expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ authIndex: "0", identity: account(0).tagIdentity });
});
it("Copilot saves the visible JSON and blocks invalid drafts", async () => {
  providerSwitchApi.createProvider.mockResolvedValue({ provider: { name: "Fixture" } });
  render(<ProviderCopilotDialog open editing={null} onClose={vi.fn()} onSaved={vi.fn()} />);
  fireEvent.change(screen.getByLabelText(copy("pswitch.provider.name")), { target: { value: "Fixture" } });
  const config = { slotKey: "fixture", provider: { baseUrl: "https://fixture.test", apiKey: "fixture" }, models: [{ id: "model", maxPromptTokens: 42 }] };
  fireEvent.change(screen.getByLabelText(copy("pswitch.provider.config")), { target: { value: "{" } });
  fireEvent.click(screen.getByRole("button", { name: copy("pswitch.action.save") })); await screen.findByRole("alert"); expect(providerSwitchApi.createProvider).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(copy("pswitch.provider.config")), { target: { value: JSON.stringify(config) } });
  fireEvent.click(screen.getByRole("button", { name: copy("pswitch.action.save") }));
  await waitFor(() => expect(providerSwitchApi.createProvider).toHaveBeenCalledWith("copilot", { name: "Fixture", category: "custom", settingsConfig: config }));
});
it("local Skill creation starts without target projections and retains a failed draft", async () => {
  fetch.mockResolvedValueOnce({ ok: false, json: async () => ({ ok: false }) }).mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) });
  render(<SkillCreateLocal busy={false} run={async (_, task) => { try { await task(); } catch {} }} />);
  fireEvent.click(screen.getByRole("button", { name: copy("skills.local.create") }));
  fireEvent.change(screen.getByLabelText(copy("skills.local.create_name")), { target: { value: "fixture-skill" } });
  fireEvent.change(screen.getByLabelText(copy("skills.local.create_content")), { target: { value: "Local instructions" } });
  fireEvent.click(screen.getByRole("button", { name: copy("shared.action.save") })); await screen.findByRole("alert");
  expect(screen.getByLabelText(copy("skills.local.create_content"))).toHaveValue("Local instructions");
  fireEvent.click(screen.getByRole("button", { name: copy("shared.action.save") }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ action: "create_local", directory: "fixture-skill", content: "Local instructions", targets: [] });
});
it("manual catalog refresh reports partial sources without an automatic refresh", async () => {
  fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, synced: true, added: 2, results: [{ ok: true }, { ok: false }] }) });
  render(<ManagedCatalogRefresh />); expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: copy("pswitch.catalog.refresh") }));
  await screen.findByRole("status"); expect(screen.getByRole("status")).toHaveTextContent(copy("pswitch.catalog.refresh_partial"));
});
it("Codex Desktop chat grouping keeps actual cwd and nested projects", () => {
  const sessions = [{ appId: "codex", projectDir: "C:\\Users\\me\\Documents\\Codex\\2026-11-13\\a" }, { appId: "codex", projectDir: "c:/users/me/documents/Codex/2026-11-12/b" }, { appId: "claude", projectDir: "C:\\Users\\me\\Documents\\Codex\\2026-11-13\\a" }, { appId: "codex", projectDir: "/home/me/Documents/Codex/2026-11-13/a/project" }];
  const groups = groupSessions(sessions, "project"); expect(groups.map(group => group.sessions.length)).toEqual([2, 1, 1]); expect(groups[0].codexChats).toBe(true); expect(sessions[0].projectDir).toContain("2026-11-13"); expect(groups[2].codexChats).toBe(false);
});
