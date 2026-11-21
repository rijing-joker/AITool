import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { QianfanPlanFacts } from "./qianfan-plan-facts";
import { copy } from "../lib/copy";
afterEach(cleanup);
const pool = { status: "active", unit: "credits", remaining: 0, total: 100, expiresAt: null, usable: false, autoRenew: false };
it("keeps depleted month, gifts and purchased packs separate with unknown native amounts and expiry", () => {
  render(<QianfanPlanFacts quota={{ status: "active", resources: [{ ...pool, id: "month", plan: "Pro fixture" }], packs: [{ ...pool, id: "gift", kind: "gift", name: "Gift fixture", remaining: 25 }, { ...pool, id: "paid", kind: "purchased", name: "Purchased fixture", remaining: null, total: null }] }} />);
  const month = screen.getByRole("region", { name: copy("cloud_plans.qianfan_month") }), gift = screen.getByRole("region", { name: copy("cloud_plans.pack_kind.gift") }), paid = screen.getByRole("region", { name: copy("cloud_plans.pack_kind.purchased") });
  expect(within(month).getByText(copy("cloud_plans.remaining_amount", { remaining: "0", total: "100", unit: copy("cloud_plans.unit.credits") }))).toBeInTheDocument();
  expect(within(gift).getByText(copy("cloud_plans.remaining_amount", { remaining: "25", total: "100", unit: copy("cloud_plans.unit.credits") }))).toBeInTheDocument();
  expect(within(paid).getByText(copy("cloud_plans.remaining_amount", { remaining: copy("cloud_plans.unknown"), total: copy("cloud_plans.unknown"), unit: copy("cloud_plans.unit.credits") }))).toBeInTheDocument();
  expect(screen.getAllByText(copy("cloud_plans.pool_expiry", { date: copy("cloud_plans.unknown") }))).toHaveLength(3);
});
it("empty plans acquire no monthly allowance, and tiny positive amounts stay nonzero", () => {
  const view = render(<QianfanPlanFacts quota={{ status: "no_plan", resources: [], packs: [] }} />); expect(screen.getByText(copy("cloud_plans.qianfan_no_plan"))).toBeInTheDocument(); expect(screen.getByText(copy("cloud_plans.qianfan_no_packs"))).toBeInTheDocument();
  const next = { status: "active", resources: [], packs: [{ ...pool, id: "tiny", kind: "gift", remaining: 1e-8 }] };
  view.rerender(<QianfanPlanFacts quota={next} />);
  expect(screen.getByText(/1E-8/)).toBeInTheDocument(); expect(screen.queryByText(copy("cloud_plans.remaining_amount", { remaining: "0", total: "100", unit: copy("cloud_plans.unit.credits") }))).not.toBeInTheDocument();
});
