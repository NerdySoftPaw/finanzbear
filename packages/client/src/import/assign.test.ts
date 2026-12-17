import { describe, expect, it } from "vitest";
import type { Booking, Debt, Project } from "../types";
import { assignSplit } from "./assign";

const booking = (id: string, extra: Partial<Booking> = {}): Booking => ({
  id, account: "joint", date: "2026-10-28", amount: -69.03, payee: "PayPal *Ratenzahlung", purpose: "", source: "bank", matched: null, note: "", ...extra,
});
const debt = (id: string): Debt => ({
  id, name: id, owner: "joint", provider: "PayPal", kind: "installments", purchaseDate: null, amount: 100, interestRate: 0, rate: 10, count: 10,
  interval: "monthly", firstDueDate: "2026-09-21", currentBalance: null, note: "", overrides: {},
});
const project = (bookings: Booking[]): Project => ({
  version: 1, year: 2026, referenceMonth: "2026-10", persons: [], costs: [], incomes: [], debts: [debt("watch"), debt("scooter")], savings: [], transfers: [],
  budgets: [], expenses: [], matches: [], fuelCards: [], vehicles: [], fuelUps: [], accounts: [], bookings, rules: [],
});

describe("assignSplit", () => {
  it("covers several payments with one booking and marks instalments paid", () => {
    const other = booking("old", { matched: "debt:scooter:2026-10-26", amount: -27.45 });
    const p = assignSplit(project([booking("pp"), other]), "pp", ["debt:watch:2026-10-21", "debt:scooter:2026-10-26"]);
    const pp = p.bookings.find((b) => b.id === "pp")!;
    expect([pp.matched, pp.also]).toEqual(["debt:watch:2026-10-21", ["debt:scooter:2026-10-26"]]);
    expect(p.bookings.find((b) => b.id === "old")!.matched).toBeNull();
    expect(p.matches.map((m) => m.id).sort()).toEqual(["debt:scooter:2026-10-26", "debt:watch:2026-10-21"]);
    expect(p.debts.map((d) => d.overrides)).toEqual([{ "2026-10-21": { paid: true } }, { "2026-10-26": { paid: true } }]);
  });

  it("frees payments that are no longer covered", () => {
    const start = assignSplit(project([booking("pp")]), "pp", ["debt:watch:2026-10-21", "debt:scooter:2026-10-26"]);
    const p = assignSplit(start, "pp", ["debt:watch:2026-10-21"]);
    expect(p.bookings[0].also).toEqual([]);
    expect(p.matches.map((m) => m.id)).toEqual(["debt:watch:2026-10-21"]);
  });
});
