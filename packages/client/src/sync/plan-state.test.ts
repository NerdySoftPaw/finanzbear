// Local mode: without a server the outbox is committed into the state by the app itself.
import { describe, expect, it } from "vitest";
import { PlanState } from "./plan-state";

const cost = { id: "miete", name: "Miete", amount: 1200, interval: "monthly", startDate: "2026-01-01", endDate: null, owner: "joint", category: "Wohnen", note: "" };

describe("PlanState.commitLocal", () => {
  it("turns pending ops into state, survives persisting, keeps later edits working", () => {
    const s = new PlanState(2026, "2026-12");
    const p = s.realProject();
    s.update({ ...p, persons: [{ id: "a", name: "Anna" } as never], costs: [cost as never] });
    expect(s.outbox.length).toBeGreaterThan(0);

    const n = s.commitLocal();
    expect(n).toBeGreaterThan(0);
    expect(s.outbox).toEqual([]);
    expect(s.commitLocal()).toBe(0);
    expect(s.realProject().costs.map((c) => [c.name, c.amount])).toEqual([["Miete", 1200]]);

    // Saved and loaded again (app restart): same plan, no pending ops.
    const again = new PlanState(2026, "2026-12");
    again.load(JSON.parse(JSON.stringify(s.persisted())));
    expect(again.realProject().costs.map((c) => c.amount)).toEqual([1200]);
    expect(again.outbox).toEqual([]);

    // A later edit and a deletion are committed the same way.
    const q = again.realProject();
    again.update({ ...q, costs: q.costs.map((c) => ({ ...c, amount: 1250 })) });
    again.commitLocal();
    expect(again.realProject().costs.map((c) => c.amount)).toEqual([1250]);
    again.update({ ...again.realProject(), costs: [] });
    again.commitLocal();
    expect(again.realProject().costs).toEqual([]);
    expect(again.realProject().persons.map((x) => x.name)).toEqual(["Anna"]);
  });
});
