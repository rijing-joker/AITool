import React from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RepoManager, RepositoryFailures } from "./skill-repo-manager";
vi.mock("../lib/copy", () => ({ copy: (key, vars) => vars ? `${key} ${Object.values(vars).join(" ")}` : key }));
afterEach(cleanup);
describe("repository task form", () => {
  const draft = { url: "https://forge.test/o/r", forge: "gitea", ref: "release/x", directory: "skills" };
  it("retains drafts and recovery reasons and submits once through a form", () => {
    const onAdd = vi.fn(), onDraft = vi.fn();
    render(<RepoManager repos={[]} draft={draft} onDraft={onDraft} busyKey="" onAdd={onAdd} error="Source unavailable: retry" />);
    expect(screen.getByLabelText("skills.repo.ref").value).toBe("release/x");
    expect(screen.getByRole("alert").textContent).toContain("retry");
    fireEvent.submit(screen.getByRole("button", { name: "skills.repo.add" }).closest("form")); expect(onAdd).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText("skills.repo.directory"), { target: { value: "commands" } }); expect(onDraft).toHaveBeenCalledWith({ ...draft, directory: "commands" });
  });
  it("uses complete repository identities when removing and disables busy mutations", () => {
    const a = { forge: "github", host: "github.com", namespace: "o", repository: "r", ref: "main" };
    const b = { ...a, forge: "gitea", host: "forge.test:8443" };
    const onRemove = vi.fn();
    const { rerender } = render(<RepoManager repos={[a, b]} draft={draft} onDraft={vi.fn()} busyKey="" onAdd={vi.fn()} onRemove={onRemove} />);
    fireEvent.click(screen.getByRole("button", { name: "skills.repo.remove_named forge.test:8443/o/r" })); expect(onRemove).toHaveBeenCalledWith(b);
    rerender(<RepoManager repos={[a, b]} draft={draft} onDraft={vi.fn()} busyKey="repo:add" onAdd={vi.fn()} onRemove={onRemove} />);
    for (const button of screen.getAllByRole("button")) expect(button.disabled).toBe(true);
    expect(screen.getByLabelText("skills.repo.url").disabled).toBe(true);
  });
  it("exposes incomplete discovery and a retry without the repository manager", () => {
    const retry = vi.fn();
    render(<RepositoryFailures errors={[{ source: "https://forge.test/o/r", error: "Repository HTTP 503" }]} busy={false} onRetry={retry} />);
    expect(screen.getByRole("alert").textContent).toContain("skills.repo.discovery_unavailable");
    expect(screen.getByRole("alert").textContent).toContain("skills.repo.error.http 503");
    expect(screen.queryByText("Repository HTTP 503")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "skills.repo.retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
