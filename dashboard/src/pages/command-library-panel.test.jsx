import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CommandLibraryPanel } from "./command-library-panel";
import { commandApi } from "../lib/command-api";
import { copy } from "../lib/copy";
vi.mock("../lib/command-api", () => ({ commandApi: Object.fromEntries(["list", "get", "save", "remove", "discover", "nativePreview", "importNative", "preview", "apply", "history", "recoveryPreview", "recover"].map(name => [name, vi.fn()])) }));
vi.mock("../hooks/useLocale", () => ({ useLocale: () => ({ resolvedLocale: "en" }) }));
const row = { id: "one", name: "review", description: "Review", prompt: "Review $1", apps: [] };
const inventory = { revision: '"one"', scope: "scope", pending: null, adapters: [{ app: "claude", root: "/fixture/claude/commands", supported: true }, { app: "pi", root: "/fixture/pi/prompts", supported: true }, { app: "codex", supported: false, reason: "COMMAND_NATIVE_UNSUPPORTED" }], commands: [] };
const saved = { row, revision: '"two"', scope: "scope" };
const plan = () => ({ id: "preview", revision: "plan", expiresAt: Date.now() + 300000, errors: [], changes: [{ app: "claude", action: "create", path: "/fixture/claude/commands/review.md", next: "Native $ARGUMENTS[0]" }] });
beforeEach(() => { vi.clearAllMocks(); commandApi.list.mockResolvedValue(inventory); commandApi.get.mockResolvedValue(saved); commandApi.save.mockResolvedValue(saved); commandApi.preview.mockImplementation(async () => plan()); commandApi.history.mockResolvedValue({ recovery: [] }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
async function open() { await userEvent.click(screen.getByText(copy("pswitch.commands.title")).closest("summary")); await screen.findByText(copy("pswitch.commands.library", { count: inventory.commands.length })); }
async function newDraft() { await userEvent.click(screen.getByRole("button", { name: copy("pswitch.commands.create") })); fireEvent.change(screen.getByLabelText(copy("pswitch.commands.name")), { target: { value: row.name } }); fireEvent.change(screen.getByLabelText(copy("pswitch.commands.prompt")), { target: { value: row.prompt } }); }
async function selectExisting() { commandApi.list.mockResolvedValue({ ...inventory, commands: [{ ...row, size: 9, distributed: false }] }); render(<CommandLibraryPanel />); await userEvent.click(screen.getByText(copy("pswitch.commands.title")).closest("summary")); await userEvent.click(await screen.findByRole("button", { name: copy("pswitch.commands.edit") })); await screen.findByDisplayValue(row.prompt); }
it("loads only when expanded, saves locally and requires concrete file preview before native apply", async () => {
  render(<CommandLibraryPanel />); expect(commandApi.list).not.toHaveBeenCalled(); await open(); await newDraft();
  expect(screen.getByRole("button", { name: copy("pswitch.commands.prepare") })).toBeDisabled(); await userEvent.click(screen.getByRole("button", { name: copy("pswitch.commands.save") }));
  await screen.findByText(copy("pswitch.commands.saved")); expect(commandApi.save).toHaveBeenCalledWith(expect.objectContaining({ name: "review", prompt: row.prompt }), '"one"', "scope", expect.any(AbortSignal)); expect(commandApi.apply).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("checkbox", { name: "Claude Code" })); await userEvent.click(screen.getByRole("button", { name: copy("pswitch.commands.prepare") })); await screen.findByText("/fixture/claude/commands/review.md");
  expect(commandApi.preview).toHaveBeenCalledWith({ id: "one", apps: ["claude"], revision: '"two"', scope: "scope" }, expect.any(AbortSignal)); expect(screen.getByText("Native $ARGUMENTS[0]")).toBeInTheDocument(); expect(commandApi.apply).not.toHaveBeenCalled();
});
it("keeps CAS conflict drafts and requires explicit discard before selecting another command", async () => {
  await selectExisting(); fireEvent.change(screen.getByLabelText(copy("pswitch.commands.prompt")), { target: { value: "Keep my draft" } }); commandApi.save.mockRejectedValueOnce({ code: "COMMAND_STORE_CHANGED" });
  await userEvent.click(screen.getByRole("button", { name: copy("pswitch.commands.save") })); expect(await screen.findByRole("alert")).toHaveTextContent(copy("pswitch.commands.error.changed")); expect(screen.getByDisplayValue("Keep my draft")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: copy("pswitch.commands.reload_selected") })); const dialog = await screen.findByRole("dialog"); await userEvent.click(within(dialog).getByRole("button", { name: copy("shared.cancel") })); expect(screen.getByDisplayValue("Keep my draft")).toBeInTheDocument();
});
it("locks repeated mutations and consumes a native preview when its result becomes uncertain", async () => {
  await selectExisting(); await userEvent.click(screen.getByRole("checkbox", { name: "Claude Code" })); await userEvent.click(screen.getByRole("button", { name: copy("pswitch.commands.prepare") })); const button = await screen.findByRole("button", { name: copy("pswitch.commands.apply") });
  let reject; commandApi.apply.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; })); fireEvent.click(button); fireEvent.click(button); expect(commandApi.apply).toHaveBeenCalledTimes(1);
  await act(async () => reject(new TypeError("Failed to fetch"))); expect(await screen.findByRole("alert")).toHaveTextContent(copy("pswitch.commands.error.uncertain")); expect(screen.queryByRole("button", { name: copy("pswitch.commands.apply") })).not.toBeInTheDocument(); expect(screen.getByDisplayValue(row.prompt)).toBeInTheDocument();
});
it("fully previews a native source, imports with no targets, and never applies its files automatically", async () => {
  const entry = { id: "native", app: "claude", nativeName: "native", suggestedName: "native", description: "Original", expiresAt: Date.now() + 300000 }, nativeRow = { ...row, name: "native", native: { app: "claude", raw: "---\nunknown: retained\n---\nBody $ARGUMENTS", semanticHash: "hash" } };
  commandApi.discover.mockResolvedValue({ scope: "scope", entries: [entry], errors: [] }); commandApi.nativePreview.mockResolvedValue({ row: nativeRow, source: { app: "claude", hash: "hash" }, expiresAt: entry.expiresAt }); commandApi.importNative.mockResolvedValue({ ...saved, row: { ...nativeRow, apps: [] } });
  render(<CommandLibraryPanel />); await open(); await userEvent.click(screen.getByText(copy("pswitch.commands.discover_title"))); await userEvent.click(screen.getByRole("button", { name: copy("pswitch.commands.discover") })); await userEvent.click(await screen.findByRole("button", { name: copy("pswitch.commands.inspect") }));
  expect(await screen.findByText((_text, element) => element.tagName === "PRE" && element.textContent === nativeRow.native.raw)).toBeInTheDocument(); await userEvent.click(screen.getByRole("button", { name: copy("pswitch.commands.import") })); await screen.findByText(copy("pswitch.commands.imported")); expect(commandApi.importNative).toHaveBeenCalledWith("native", "native", '"one"', "scope", expect.any(AbortSignal)); expect(commandApi.apply).not.toHaveBeenCalled(); expect(screen.getByRole("checkbox", { name: "Claude Code" })).not.toBeChecked();
});
it("blocks expired/error previews, exposes recovery conflicts and suppresses a late response after unmount", async () => {
  await selectExisting(); commandApi.preview.mockResolvedValueOnce({ ...plan(), expiresAt: Date.now() - 1, errors: [{ app: "claude", error: "COMMAND_TARGET_CHANGED" }] }); await userEvent.click(screen.getByRole("button", { name: copy("pswitch.commands.prepare") }));
  expect(await screen.findByRole("button", { name: copy("pswitch.commands.apply") })).toBeDisabled(); expect(screen.getByRole("checkbox", { name: "Codex" })).toBeDisabled();
  await userEvent.click(screen.getByText(copy("pswitch.commands.recovery_title"))); commandApi.history.mockResolvedValue({ recovery: [{ id: "receipt", status: "recovery-required", createdAt: new Date().toISOString() }] }); await userEvent.click(screen.getByRole("button", { name: copy("pswitch.commands.load_recovery") })); commandApi.recoveryPreview.mockResolvedValue({ id: "receipt", revision: "revision", errors: [{ error: "COMMAND_TARGET_CHANGED" }], files: [] }); await userEvent.click(await screen.findByRole("button", { name: copy("pswitch.commands.inspect_recovery") })); expect(await screen.findByRole("button", { name: copy("pswitch.commands.recover") })).toBeDisabled();
  cleanup(); let resolve; commandApi.list.mockImplementationOnce(() => new Promise(done => { resolve = done; })); const view = render(<CommandLibraryPanel />); await userEvent.click(screen.getByText(copy("pswitch.commands.title")).closest("summary")); await waitFor(() => expect(resolve).toBeTypeOf("function")); const signal = commandApi.list.mock.calls.at(-1)[0]; view.unmount(); expect(signal.aborted).toBe(true); await act(async () => resolve(inventory)); expect(screen.queryByText(copy("pswitch.commands.library", { count: 0 }))).not.toBeInTheDocument();
});
