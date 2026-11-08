import React, { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { providerGroupsApi } from "../lib/easy-providers";
import { routingStats } from "../lib/routing-stats";
import { setProxyPrivacy } from "../lib/proxy-privacy";
import { rebaseRoutingDraft, RoutingLadder } from "./routing-ladder";

vi.mock("../lib/copy", () => ({ copy: key => key }));
vi.mock("../lib/easy-providers", () => ({ providerGroupsApi: { get: vi.fn(), put: vi.fn() }, stripResponseFields: row => row }));
vi.mock("../lib/routing-stats", () => ({ routingStats: vi.fn() }));
vi.mock("../hooks/use-visible-polling", () => ({ useVisiblePolling: () => {} }));

const original = () => [{ name: "Relay", "base-url": "https://fixture.invalid/v1", priority: 5, keys: [{ "api-key": "fixture-A", weight: 1 }, { "api-key": "fixture-B", priority: 9 }], models: [{ name: "old-model" }] }];
beforeEach(() => { vi.resetAllMocks(); setProxyPrivacy(false); routingStats.mockResolvedValue([]); });
afterEach(() => { cleanup(); setProxyPrivacy(false); });

it("reapplies only routing edits across reordered groups and keys while keeping concurrent configuration edits", () => {
  const before = original(), draft = structuredClone(before);
  draft[0].priority = 12; draft[0].keys[0].weight = 3;
  const latest = [{ name: "New group", keys: [] }, { ...before[0], priority: 8, models: [{ name: "new-model" }], "connection-pool": { enabled: false }, keys: [before[0].keys[1], { ...before[0].keys[0], "proxy-url": "http://127.0.0.1:9999" }, { "api-key": "fixture-C" }] }];
  const next = rebaseRoutingDraft(before, draft, latest);
  expect(next[1]).toMatchObject({ priority: 12, models: [{ name: "new-model" }], "connection-pool": { enabled: false } });
  expect(next[1].keys).toEqual([before[0].keys[1], { ...latest[1].keys[1], weight: 3 }, { "api-key": "fixture-C" }]);
  expect(latest[1].priority).toBe(8);
});

it.each(["deleted", "ambiguous"])("keeps the rejected draft when an edited credential is %s", kind => {
  const before = original(), draft = structuredClone(before); draft[0].keys[0].weight = 3;
  const latest = structuredClone(before); latest[0].keys = kind === "deleted" ? [latest[0].keys[1]] : [latest[0].keys[0], latest[0].keys[0]];
  expect(() => rebaseRoutingDraft(before, draft, latest)).toThrow("routing_ladder.reload_unmatched");
  expect(draft[0].keys[0].weight).toBe(3);
});

it("recovers an ETag conflict without losing the draft or overwriting concurrent model edits", async () => {
  const initial = original(), latest = [{ ...initial[0], priority: 8, models: [{ name: "new-model" }] }];
  providerGroupsApi.put.mockRejectedValueOnce(new Error("PROXY_CONFIG_CONFLICT")).mockResolvedValue({});
  providerGroupsApi.get.mockResolvedValue(latest);
  const saved = vi.fn();
  function Fixture() { const [groups, setGroups] = useState(initial); return <RoutingLadder section="codex-api-key" groups={groups} onReloaded={setGroups} onSaved={saved} />; }
  render(<Fixture />);
  const details = screen.getByText("routing_ladder.title").closest("details"); details.open = true; fireEvent(details, new Event("toggle"));
  const priority = await screen.findByRole("spinbutton", { name: "proxy.upstream.field.priority" });
  fireEvent.change(priority, { target: { value: "12" } }); fireEvent.blur(priority);
  fireEvent.click(screen.getByRole("button", { name: "shared.action.save" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "routing_ladder.reload_keep" }));
  await screen.findByText("routing_ladder.reloaded");
  expect(screen.getByRole("spinbutton", { name: "proxy.upstream.field.priority" })).toHaveValue(12);
  fireEvent.click(screen.getByRole("button", { name: "shared.action.save" }));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(providerGroupsApi.put.mock.calls[1][1][0]).toMatchObject({ priority: 12, models: [{ name: "new-model" }] });
  expect(providerGroupsApi.put.mock.calls[1][2]).toBe(latest);
});

it.each([false, true])("applies privacy mode (%s) to key remarks in controls and routing previews", async enabled => {
  const raw = "codex · alice@example.com · abc123", label = enabled ? "codex · al***@e***.com · abc123" : raw;
  routingStats.mockResolvedValue([{ groupIndex: 0, keyIndex: 0, priority: 5, label: raw, requests: 1, failed: 0 }]);
  setProxyPrivacy(enabled);
  const { container } = render(<RoutingLadder section="codex-api-key" groups={original()} onSaved={vi.fn()} />);
  const details = screen.getByText("routing_ladder.title").closest("details"); details.open = true; fireEvent(details, new Event("toggle"));
  const weight = await screen.findByRole("spinbutton", { name: `${label} · routing_ladder.weight` });
  fireEvent.change(weight, { target: { value: "3" } });
  await screen.findByText("routing_ladder.preview");
  expect(container.textContent.split(label)).toHaveLength(4);
  if (enabled) expect(container.textContent).not.toContain("alice@example.com");
  else expect(container.textContent).toContain("alice@example.com");
});
