import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { RoleImportPanel } from "./role-import-panel";
import { distributionApi } from "../lib/provider-switch-api";
vi.mock("../lib/copy", () => ({ copy: key => key }));
vi.mock("../lib/provider-switch-api", () => ({ distributionApi: { discoverRoles: vi.fn(), importRoles: vi.fn() } }));
const preview = { token: "preview", revision: "fixture", candidates: [{ name: "review-code", path: "agents/review.md", description: "Review code", prompt: "Full reviewed prompt", state: "new" }, { name: "edited-role", path: "agents/edited.md", description: "Edited", prompt: "Remote text", state: "edited" }], left: [] };
beforeEach(() => { vi.clearAllMocks(); distributionApi.discoverRoles.mockResolvedValue(preview); distributionApi.importRoles.mockResolvedValue({ added: ["review-code"], updated: [], kept: [] }); });
async function discover() {
  fireEvent.click(screen.getByText("pswitch.roles.import_title"));
  fireEvent.change(screen.getByLabelText("pswitch.roles.source"), { target: { value: "fixture/roles" } });
  fireEvent.click(screen.getByRole("button", { name: "pswitch.roles.discover" }));
  await screen.findByText("review-code");
}
it("reviews full prompts, excludes edited roles and imports only selected candidates", async () => {
  const onImported = vi.fn(); render(<RoleImportPanel onImported={onImported} />); await discover();
  expect(screen.getAllByRole("checkbox")[1]).toBeDisabled();
  fireEvent.click(screen.getAllByText("pswitch.roles.read_prompt")[0]); expect(screen.getByText("Full reviewed prompt")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "pswitch.roles.import_selected" }));
  await waitFor(() => expect(distributionApi.importRoles).toHaveBeenCalledWith("preview", ["agents/review.md"]));
  await waitFor(() => expect(onImported).toHaveBeenCalledOnce()); expect(screen.getByRole("status")).toBeInTheDocument();
});
it("keeps the reviewed selection on failure and clears it when the source changes", async () => {
  distributionApi.importRoles.mockRejectedValue(new Error("Role library changed; discover again"));
  render(<RoleImportPanel />); await discover();
  fireEvent.click(screen.getByRole("button", { name: "pswitch.roles.import_selected" }));
  await screen.findByRole("alert"); expect(screen.getAllByRole("checkbox")[0]).toBeChecked();
  fireEvent.change(screen.getByLabelText("pswitch.roles.source"), { target: { value: "/another/source" } });
  expect(screen.queryByRole("button", { name: "pswitch.roles.import_selected" })).not.toBeInTheDocument();
});
