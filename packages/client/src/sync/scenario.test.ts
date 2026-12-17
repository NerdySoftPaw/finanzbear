import { describe, expect, it } from "vitest";
import { applyOp, diff, viewOf } from "./logic";
import {
  applyScenario,
  applySelected,
  listChanges,
  newScenarioFields,
  parseScenario,
  routeEdit,
  scenarioChangesFor,
  scenarioOp,
  scenariosOf,
} from "./scenario";
import type { Entity, EntityKind } from "./types";

const entity = (kind: EntityKind, id: string, data: Record<string, unknown>, seq = 1): Entity => ({
  kind,
  id,
  data,
  createdSeq: seq,
  deleted: false,
  seq,
});
const mapOf = (...es: Entity[]) => new Map(es.map((e) => [`${e.kind}:${e.id}`, e]));
const plain = (m: Map<string, Entity>) =>
  [...m.values()].filter((e) => !e.deleted && e.kind !== "scenario").map((e) => ({ kind: e.kind, id: e.id, data: e.data }));

const real = () =>
  mapOf(
    entity("cost", "miete", { name: "Miete", amount: 1000 }),
    entity("cost", "strom", { name: "Strom", amount: 50, note: "Abschlag" }),
    entity("debt", "kredit", { name: "Auto", rate: 250, "extra.2026-12-01": 500 }),
  );

/** Applies scenario field changes to a scenario entity, like the store would. */
function withChanges(sc: Entity, set: Record<string, unknown>): Entity {
  const m = mapOf(sc);
  applyOp(m, scenarioOp(sc.id, set));
  return m.get(`scenario:${sc.id}`)!;
}

const emptyScenario = () => entity("scenario", "s1", newScenarioFields("Raten früher weg", "u1"), 10);

describe("scenarioChangesFor / applyScenario", () => {
  it("stores only deviations and reproduces the edited project", () => {
    const r = real();
    let sc = emptyScenario();
    const next = plain(r)
      .filter((e) => e.id !== "strom") // deleted in the scenario
      .map((e) => (e.id === "kredit" ? { ...e, data: { ...e.data, rate: 400, "extra.2026-12-01": null } } : e));
    next.push({ kind: "cost", id: "urlaub", data: { name: "Urlaub", amount: 2000, endDate: null } });

    const set = scenarioChangesFor(r, parseScenario(sc), next);
    expect(set).toEqual({
      "e|debt|kredit": { set: { rate: 400, "extra.2026-12-01": null } },
      "e|cost|strom": { del: true },
      "e|cost|urlaub": { new: true, set: { name: "Urlaub", amount: 2000 } },
    });
    sc = withChanges(sc, set);

    const view = applyScenario(r, parseScenario(sc));
    expect(view.get("cost:strom")?.deleted).toBe(true);
    expect(view.get("debt:kredit")?.data).toEqual({ name: "Auto", rate: 400 });
    expect(view.get("cost:urlaub")?.data).toEqual({ name: "Urlaub", amount: 2000 });
    expect(view.get("cost:miete")).toBe(r.get("cost:miete"));
    // The real entities are untouched.
    expect(r.get("debt:kredit")?.data.rate).toBe(250);
    expect(r.get("cost:strom")?.deleted).toBe(false);
  });

  it("drops a deviation once the value equals the real one again", () => {
    const r = real();
    let sc = withChanges(emptyScenario(), { "e|cost|miete": { set: { amount: 1200 } } });
    const set = scenarioChangesFor(r, parseScenario(sc), plain(r));
    expect(set).toEqual({ "e|cost|miete": null });
    sc = withChanges(sc, set);
    expect(parseScenario(sc).entries.size).toBe(0);
  });

  it("follows real changes of fields the scenario does not touch", () => {
    const r = real();
    const sc = parseScenario(withChanges(emptyScenario(), { "e|cost|miete": { set: { amount: 1200 } } }));
    applyOp(r, { opId: "x", kind: "cost", id: "miete", ts: "1", set: { note: "neu", amount: 1100 } });
    const view = applyScenario(r, sc);
    expect(view.get("cost:miete")?.data).toEqual({ name: "Miete", amount: 1200, note: "neu" });
  });

  it("ignores stale deviations of entities that are gone in reality", () => {
    const r = real();
    const sc = parseScenario(withChanges(emptyScenario(), { "e|cost|strom": { set: { amount: 70 } } }));
    applyOp(r, { opId: "x", kind: "cost", id: "strom", ts: "1", delete: true });
    expect(applyScenario(r, sc).get("cost:strom")?.deleted).toBe(true);
    expect(listChanges(r, sc).map((c) => c.type)).toEqual(["stale"]);
  });
});

describe("real edits never touch scenarios", () => {
  it("diff on the real project does not delete scenario entities", () => {
    const r = real();
    r.set("scenario:s1", emptyScenario());
    const ops = diff(r, plain(r).map((e) => (e.id === "miete" ? { ...e, data: { ...e.data, amount: 1100 } } : e)));
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ kind: "cost", id: "miete", set: { amount: 1100 } });
    expect(viewOf(r, ops).get("scenario:s1")?.deleted).toBe(false);
  });
});

describe("applySelected", () => {
  it("writes only the chosen deviations to the real data and removes them from the scenario", () => {
    const r = real();
    const sc = parseScenario(
      withChanges(emptyScenario(), {
        "e|cost|miete": { set: { amount: 1200 } },
        "e|cost|strom": { del: true },
        "e|cost|urlaub": { new: true, set: { name: "Urlaub", amount: 2000 } },
      }),
    );
    const { next, scenarioFields } = applySelected(r, sc, new Set(["cost:miete", "cost:urlaub"]));
    const ops = diff(r, next);
    const byId = Object.fromEntries(ops.map((o) => [o.id, o]));
    expect(byId.miete.set).toEqual({ amount: 1200 });
    expect(byId.urlaub.set).toEqual({ name: "Urlaub", amount: 2000 });
    expect(byId.strom).toBeUndefined();
    expect(scenarioFields).toEqual({ "e|cost|miete": null, "e|cost|urlaub": null });

    // Afterwards the scenario still deletes Strom and nothing else deviates.
    const after = viewOf(r, ops);
    const left = parseScenario(withChanges(entity("scenario", "s1", { name: "x", "e|cost|strom": { del: true } }), {}));
    expect(scenarioChangesFor(after, left, plain(applyScenario(after, left)))).toEqual({});
  });
});

describe("scenariosOf / listChanges", () => {
  it("lists live scenarios in creation order with readable changes", () => {
    const r = real();
    const a = withChanges(entity("scenario", "b", { name: "Zwei" }, 5), { "e|cost|miete": { set: { amount: 1200 } } });
    const b = entity("scenario", "a", { name: "Eins" }, 3);
    const gone = { ...entity("scenario", "c", { name: "Weg" }, 1), deleted: true };
    const list = scenariosOf([a, b, gone, ...r.values()]);
    expect(list.map((s) => s.name)).toEqual(["Eins", "Zwei"]);
    expect(listChanges(r, list[1])).toEqual([
      { key: "cost:miete", kind: "cost", id: "miete", type: "changed", label: "Miete", fields: [{ field: "amount", before: 1000, after: 1200 }] },
    ]);
  });
});

describe("scenario from a computed project (rescheduling, payoff strategy)", () => {
  it("holds a new debt and added extra repayments as deviations", () => {
    const r = real();
    const empty = parseScenario(entity("scenario", "s2", { name: "Umschuldung" }, 11));
    const next = plain(r).map((e) => (e.id === "kredit" ? { ...e, data: { ...e.data, "extra.2027-01-01": 4200 } } : e));
    next.push({ kind: "debt", id: "neu", data: { name: "Umschuldung", amount: 4200, rate: 120 } });
    expect(scenarioChangesFor(r, empty, next)).toEqual({
      "e|debt|kredit": { set: { "extra.2027-01-01": 4200 } },
      "e|debt|neu": { new: true, set: { name: "Umschuldung", amount: 4200, rate: 120 } },
    });
  });
});

describe("routeEdit (planning mode)", () => {
  it("writes facts to the real data and plans to the scenario", () => {
    const r = real();
    r.set("booking:b1", entity("booking", "b1", { account: "joint", date: "2026-11-02", amount: -1300, payee: "Manka" }));
    const sc = parseScenario(emptyScenario());
    const next = plain(r).map((e) => {
      if (e.id === "b1") return { ...e, data: { ...e.data, matched: "cost:miete:2026-11-01" } }; // assignment: fact
      if (e.id === "kredit") return { ...e, data: { ...e.data, rate: 400, "overrides.2026-11-15": { paid: true } } }; // rate: plan, paid: fact
      return e;
    });
    next.push({ kind: "match", id: "cost:miete:2026-11-01", data: { txDate: "2026-11-02", amount: -1300 } });
    const { realOps, scenarioFields } = routeEdit(r, sc, next);
    const byKey = Object.fromEntries(realOps.map((o) => [`${o.kind}:${o.id}`, o.set]));
    expect(byKey["booking:b1"]).toEqual({ matched: "cost:miete:2026-11-01" });
    expect(byKey["match:cost:miete:2026-11-01"]).toEqual({ txDate: "2026-11-02", amount: -1300 });
    expect(byKey["debt:kredit"]).toEqual({ "overrides.2026-11-15": { paid: true } });
    expect(scenarioFields).toEqual({ "e|debt|kredit": { set: { rate: 400 } } });
  });

  it("keeps facts of entities that exist only in the scenario in the scenario", () => {
    const r = real();
    const sc = parseScenario(withChanges(emptyScenario(), { "e|debt|neu": { new: true, set: { name: "Neu", rate: 100 } } }));
    const next = [...plain(applyScenario(r, sc))].map((e) => (e.id === "neu" ? { ...e, data: { ...e.data, "overrides.2027-01-01": { paid: true } } } : e));
    const { realOps, scenarioFields } = routeEdit(r, sc, next);
    expect(realOps).toEqual([]);
    expect(scenarioFields["e|debt|neu"]).toEqual({ new: true, set: { name: "Neu", rate: 100, "overrides.2027-01-01": { paid: true } } });
  });
});

