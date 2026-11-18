import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ProviderKimiOptions } from "./provider-kimi-options";
import { providerSwitchApi } from "../lib/provider-switch-api";
vi.mock("../lib/provider-switch-api", () => ({ providerSwitchApi: { getKimiRuntimeOptions: vi.fn(), saveKimiRuntimeOptions: vi.fn() } }));
vi.mock("../lib/copy", () => ({ copy: (key, vars) => vars ? `${key} ${Object.values(vars).join(" ")}` : key }));
vi.mock("../ui/components", () => ({
  Button: ({ children, variant, ...props }) => <button {...props}>{children}</button>,
  Input: props => <input {...props} />,
  Select: ({ ariaLabel, value, options, onValueChange, disabled }) => <select aria-label={ariaLabel} value={value} disabled={disabled} onChange={event => onValueChange(event.target.value)}>{options.map(option => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}</select>,
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const fixture = () => ({ revision: "fixture-revision", defaultModel: "main", environmentControlled: false, config: { thinking: { enabled: true, effort: "high" }, secondary: { defaultModel: "worker", models: { main: "primary", worker: "review" }, defaultEffort: "high" } }, models: [{ alias: "main", thinking: true, efforts: ["medium", "high"], canDisableThinking: true }, { alias: "worker", thinking: true, efforts: ["high"], canDisableThinking: true }] });
async function open(props = {}) {
  providerSwitchApi.getKimiRuntimeOptions.mockResolvedValue(fixture());
  render(<ProviderKimiOptions {...props} />);
  await screen.findByLabelText("pswitch.kimi.options.thinking");
}
describe("Kimi runtime editor", () => {
  it("retains disabled thinking effort and saves the current complete pool and revision", async () => {
    await open();
    fireEvent.change(screen.getByLabelText("pswitch.kimi.options.thinking"), { target: { value: "off" } });
    expect(screen.getByLabelText("pswitch.kimi.options.main_effort").value).toBe("high");
    expect(screen.getByLabelText("pswitch.kimi.options.main_effort").disabled).toBe(true);
    providerSwitchApi.saveKimiRuntimeOptions.mockResolvedValue({ ...fixture(), revision: "next", config: { ...fixture().config, thinking: { enabled: false, effort: "high" } } });
    fireEvent.click(screen.getByText("pswitch.kimi.options.save"));
    await waitFor(() => expect(providerSwitchApi.saveKimiRuntimeOptions).toHaveBeenCalledTimes(1));
    expect(providerSwitchApi.saveKimiRuntimeOptions.mock.calls[0][0].thinking).toEqual({ enabled: false, effort: "high" });
    expect(providerSwitchApi.saveKimiRuntimeOptions.mock.calls[0][1]).toBe("fixture-revision");
    await screen.findByText("pswitch.kimi.options.saved");
  });
  it("preserves a rejected draft and blocks reload until cancel", async () => {
    const state = vi.fn(); await open({ onEditorStateChange: state });
    fireEvent.change(screen.getByLabelText("pswitch.kimi.options.description worker"), { target: { value: "new review purpose" } });
    providerSwitchApi.saveKimiRuntimeOptions.mockRejectedValue(new Error("KIMI_OPTIONS_CONFLICT"));
    fireEvent.click(screen.getByText("pswitch.kimi.options.save"));
    await screen.findByRole("alert");
    expect(screen.getByLabelText("pswitch.kimi.options.description worker").value).toBe("new review purpose");
    expect(screen.getByText("pswitch.action.reload").disabled).toBe(true);
    expect(state).toHaveBeenLastCalledWith({ dirty: true, busy: false });
    fireEvent.click(screen.getByText("shared.cancel"));
    expect(screen.getByLabelText("pswitch.kimi.options.description worker").value).toBe("review");
  });
  it("does not admit a default removed from its pool and resets only the pending runtime draft", async () => {
    await open();
    fireEvent.click(screen.getByLabelText("worker"));
    expect(screen.getByText("pswitch.kimi.options.save").disabled).toBe(true);
    fireEvent.click(screen.getByText("pswitch.kimi.options.reset"));
    expect(screen.getByLabelText("pswitch.kimi.options.default").value).toBe("inherit");
    expect(providerSwitchApi.saveKimiRuntimeOptions).not.toHaveBeenCalled();
  });
  it("announces a deferred subsequent GET as loading and visibly labels blank model purposes", async () => {
    await open();
    fireEvent.click(screen.getByLabelText("worker"));
    fireEvent.click(screen.getByLabelText("worker"));
    const purpose = screen.getByLabelText("pswitch.kimi.options.description worker");
    expect(purpose.value).toBe("");
    expect(purpose.parentElement.querySelector("label").textContent).toBe("pswitch.kimi.options.purpose");
    fireEvent.click(screen.getByText("shared.cancel"));
    let complete;
    providerSwitchApi.getKimiRuntimeOptions.mockReturnValue(new Promise(resolve => { complete = resolve; }));
    fireEvent.click(screen.getByText("pswitch.action.reload"));
    expect(screen.getByRole("status").textContent).toBe("shared.loading");
    expect(screen.queryByText("pswitch.action.saving")).toBeNull();
    complete(fixture());
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });
});
