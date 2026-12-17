import { describe, expect, it } from "vitest";
import type { Booking, Entry, Expected, Project } from "../types";
import { expenseCandidates, priceChanges, toExpense } from "./hints";

const entry = (id: string, amount: number, owner = "joint", category = ""): Entry => ({ id, name: id, amount, interval: "monthly", startDate: "2026-01-01", endDate: null, owner, category, note: "" });
const b = (id: string, account: string, date: string, amount: number, extra: Partial<Booking> = {}): Booking => ({
  id, account, date, amount, payee: id, purpose: "", source: "bank", matched: null, note: "", ...extra,
});
const project = (p: Partial<Project>): Project => ({
  version: 1, year: 2026, referenceMonth: "2026-10", persons: [{ id: "a", name: "A" }, { id: "k", name: "K" }],
  costs: [], incomes: [], debts: [], savings: [], transfers: [], budgets: [], expenses: [], matches: [], fuelCards: [], vehicles: [], fuelUps: [], accounts: [], bookings: [], rules: [], ...p,
});

describe("hints", () => {
  it("price change after two bookings with the same new amount", () => {
    const p = project({
      costs: [entry("strom", 95)],
      bookings: [
        b("1", "joint", "2026-08-15", -95, { matched: "cost:strom:2026-08-15" }),
        b("2", "joint", "2026-09-15", -102, { matched: "cost:strom:2026-09-15" }),
        b("3", "joint", "2026-10-15", -102, { matched: "cost:strom:2026-10-15" }),
      ],
    });
    expect(priceChanges(p).map((c) => [c.entry.id, c.amount])).toEqual([["strom", 102]]);
    // Dismissed → gone; a single different booking is not enough.
    const dismissed = { ...p, accounts: [{ id: "joint", name: "", bank: "", iban: "", balance: null, balanceDate: null, statements: {}, note: "", ignoredRecurring: ["price:strom:102"] }] };
    expect(priceChanges(dismissed)).toEqual([]);
    expect(priceChanges({ ...p, bookings: p.bookings.slice(0, 2) })).toEqual([]);
  });

  it("household purchases from a personal account become Auslagen", () => {
    const p = project({
      costs: [entry("einkauf", 400, "joint", "Lebensmittel")],
      bookings: [
        b("rewe", "k", "2026-10-09", -63.2, { category: "Lebensmittel" }),
        b("kino", "k", "2026-10-10", -20, { category: "Freizeit" }),
        b("lidl-joint", "joint", "2026-10-11", -30, { category: "Lebensmittel" }),
        b("old", "k", "2026-08-01", -10, { category: "Lebensmittel" }),
      ],
    });
    const found = expenseCandidates(p, "2026-10-22");
    expect(found.map((x) => x.id)).toEqual(["rewe"]);
    const next = toExpense(p, found[0]);
    expect(next.expenses[0]).toMatchObject({ amount: 63.2, paidBy: "k", description: "rewe", split: "income" });
    expect(next.bookings[0].matched).toMatch(/^expense:/);
    expect(expenseCandidates(next, "2026-10-22")).toEqual([]);
  });
});

describe("more hints", () => {
  it("subscription not debited for two periods", async () => {
    const { endedEntries } = await import("./hints");
    const p = project({
      costs: [entry("netflix", 13.99)],
      bookings: [
        b("1", "joint", "2026-06-12", -13.99, { matched: "cost:netflix:2026-06-12" }),
        b("2", "joint", "2026-07-12", -13.99, { matched: "cost:netflix:2026-07-12" }),
        b("x", "joint", "2026-10-20", -5),
      ],
    });
    expect(endedEntries(p, "2026-10-22").map((e) => [e.entry.id, e.lastDate])).toEqual([["netflix", "2026-07-12"]]);
    expect(endedEntries(p, "2026-08-20")).toEqual([]);
  });

  it("salary on the account differs from the plan", async () => {
    const { salaryHints } = await import("./hints");
    const p = project({ incomes: [{ ...entry("gehalt", 123.35, "a"), interval: "monthly" }] });
    const hints = salaryHints(p, (id) => (id === "a" ? { amount: 2400, payee: "Arbeitgeber GmbH" } : null));
    expect(hints).toHaveLength(1);
    expect(hints[0]).toMatchObject({ person: "a", planned: 123.35, amount: 2400 });
    expect(salaryHints(p, (id) => (id === "a" ? { amount: 130, payee: "x" } : null))).toEqual([]);
  });

  it("fuel card debit differs from the recorded fill-ups", async () => {
    const { fuelMismatches } = await import("./hints");
    const exp = [{ kind: "cost", entity: "fuel:card:2026-09", name: "Hoyer September", owner: "joint", due: "2026-10-10", date: "2026-10-10", amount: 180, recurring: false, names: ["Hoyer"], mandateRef: "", creditorId: "", iban: "" }] as Expected[];
    const p = project({ bookings: [b("h", "joint", "2026-10-11", -210, { payee: "HOYER Energie" })] });
    expect(fuelMismatches(p, exp)).toEqual([{ key: "fuel:fuel:card:2026-09", name: "Hoyer September", recorded: 180, debited: 210, date: "2026-10-11", account: "joint" }]);
  });

  it("refund from a recent payee", async () => {
    const { refunds } = await import("./hints");
    const p = project({ bookings: [b("buy", "joint", "2026-10-02", -59.98, { payee: "Amazon EU" }), b("back", "joint", "2026-10-15", 29.99, { payee: "Amazon EU" })] });
    const r = refunds(p, "2026-10-22", () => "Haushalt");
    expect(r.map((x) => [x.booking.id, x.original.id, x.category])).toEqual([["back", "buy", "Haushalt"]]);
  });
});

describe("paid from another account", () => {
  it("is shown with the latest account and can be moved", async () => {
    const { ownerMismatches, moveOwner } = await import("./hints");
    const p = project({
      costs: [entry("spotify", 10.99, "joint")],
      bookings: [
        b("1", "k", "2026-09-14", -10.99, { matched: "cost:spotify:2026-09-14" }),
        b("2", "k", "2026-10-14", -10.99, { matched: "cost:spotify:2026-10-14" }),
        b("3", "joint", "2026-08-14", -10.99, { matched: "cost:spotify:2026-08-14" }),
      ],
    });
    const m = ownerMismatches(p);
    expect(m.map((x) => [x.id, x.planned, x.account, x.count])).toEqual([["spotify", "joint", "k", 2]]);
    const moved = moveOwner(p, "cost", "spotify", "k");
    // The account changes, who pays (owner) stays.
    expect([moved.costs[0].owner, moved.costs[0].account]).toEqual(["joint", "k"]);
    expect(ownerMismatches(moved)).toEqual([]);
    // Back to the owner's main account = no account.
    expect(moveOwner(moved, "cost", "spotify", "joint").costs[0].account).toBeNull();
  });
});
