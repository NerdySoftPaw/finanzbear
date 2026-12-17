import { describe, expect, it } from "vitest";
import { applyOp, diff, enqueue, lostFields, mergeServer, PENDING_SEQ, sameValue, viewOf } from "./logic";
import type { Entity, Op } from "./types";

const entity = (id: string, data: Record<string, unknown>, seq = 1): Entity => ({
  kind: "cost",
  id,
  data,
  createdSeq: seq,
  deleted: false,
  seq,
});
const mapOf = (...es: Entity[]) => new Map(es.map((e) => [`${e.kind}:${e.id}`, e]));

describe("sameValue", () => {
  it("treats null and missing as equal and ignores key order", () => {
    expect(sameValue(undefined, null)).toBe(true);
    expect(sameValue({ a: 1, b: { c: 2, d: null } }, { b: { c: 2 }, a: 1 })).toBe(true);
    expect(sameValue({ a: 1 }, { a: 2 })).toBe(false);
  });
});

describe("diff", () => {
  it("creates, changes, clears and deletes on field level", () => {
    const view = mapOf(entity("a", { name: "Miete", amount: 1000, note: "x" }), entity("b", { name: "Strom", amount: 50 }));
    const ops = diff(view, [
      { kind: "cost", id: "a", data: { name: "Miete", amount: 1200, endDate: null } }, // amount changed, note removed
      { kind: "cost", id: "c", data: { name: "Neu", amount: 5, endDate: null } }, // new
    ]);
    const byId = Object.fromEntries(ops.map((o) => [o.id, o]));
    expect(byId.a.set).toEqual({ amount: 1200, note: null });
    expect(byId.c.set).toEqual({ name: "Neu", amount: 5 });
    expect(byId.b.delete).toBe(true);
    expect(ops).toHaveLength(3);
  });

  it("produces nothing for an unchanged project (null vs. missing, key order)", () => {
    const view = mapOf(entity("d", { name: "Sofa", "overrides.2026-02-10": { paid: true, note: "" } }));
    const ops = diff(view, [{ kind: "cost", id: "d", data: { name: "Sofa", endDate: null, "overrides.2026-02-10": { note: "", paid: true } } }]);
    expect(ops).toEqual([]);
  });

  it("orders timestamps", () => {
    const ops = diff(new Map(), [
      { kind: "cost", id: "x", data: { a: 1 } },
      { kind: "cost", id: "y", data: { a: 1 } },
    ]);
    expect(ops[0].ts < ops[1].ts).toBe(true);
  });
});

describe("applyOp / viewOf", () => {
  it("applies pending ops on top of the server state", () => {
    const server = mapOf(entity("a", { name: "Miete", amount: 1000 }));
    const view = viewOf(server, [
      { opId: "1", kind: "cost", id: "a", ts: "1", set: { amount: 1100, name: null } },
      { opId: "2", kind: "cost", id: "n", ts: "2", set: { name: "Neu" } },
    ]);
    expect(view.get("cost:a")!.data).toEqual({ amount: 1100 });
    expect(view.get("cost:n")!.createdSeq).toBe(PENDING_SEQ);
    expect(server.get("cost:a")!.data.amount).toBe(1000); // server state untouched
  });

  it("a new version of a deleted entity starts fresh", () => {
    const m = mapOf({ ...entity("a", { name: "x", note: "alt" }), deleted: true });
    applyOp(m, { opId: "1", kind: "cost", id: "a", ts: "1", set: { name: "y" } });
    expect(m.get("cost:a")!.deleted).toBe(false);
    expect(m.get("cost:a")!.data).toEqual({ name: "y" });
  });
});

describe("enqueue", () => {
  const op = (opId: string, id: string, set: Record<string, unknown>): Op => ({ opId, kind: "cost", id, ts: opId, set });

  it("merges consecutive edits of the same entity (typing)", () => {
    const out = enqueue([op("1", "a", { name: "M" })], [op("2", "a", { name: "Mi" }), op("3", "a", { name: "Mie", amount: 5 })], new Set());
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ opId: "1", ts: "3", set: { name: "Mie", amount: 5 } });
  });

  it("never merges into an op that is already being sent", () => {
    const out = enqueue([op("1", "a", { name: "M" })], [op("2", "a", { name: "Mi" })], new Set(["1"]));
    expect(out.map((o) => o.opId)).toEqual(["1", "2"]);
  });

  it("does not merge different entities or deletes", () => {
    const del: Op = { opId: "3", kind: "cost", id: "a", ts: "3", delete: true };
    const out = enqueue([op("1", "a", { x: 1 })], [op("2", "b", { x: 1 }), del], new Set());
    expect(out).toHaveLength(3);
  });
});

describe("mergeServer / lostFields", () => {
  it("ignores stale versions", () => {
    const m = mapOf(entity("a", { amount: 2 }, 5));
    expect(mergeServer(m, [entity("a", { amount: 1 }, 4)])).toBe(false);
    expect(m.get("cost:a")!.data.amount).toBe(2);
    expect(mergeServer(m, [entity("a", { amount: 3 }, 6)])).toBe(true);
  });

  it("reports fields overwritten by a newer change, unless still pending locally", () => {
    const server = mapOf(entity("a", { amount: 1200, note: "B" }));
    const mine: Op = { opId: "1", kind: "cost", id: "a", ts: "1", set: { amount: 900, note: "B" } };
    expect(lostFields(mine, server, [])).toEqual(["amount"]);
    const pending: Op = { opId: "2", kind: "cost", id: "a", ts: "2", set: { amount: 950 } };
    expect(lostFields(mine, server, [pending])).toEqual([]);
  });
});
