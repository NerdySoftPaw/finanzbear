import { describe, expect, it } from "vitest";
import type { Project } from "../types";
import { accountByIban, bookingIds, storeStatement } from "./bookings";

const project = (): Project => ({
  version: 1, year: 2026, referenceMonth: "2026-10", persons: [], costs: [], incomes: [], debts: [], savings: [], transfers: [],
  budgets: [], expenses: [], matches: [], fuelCards: [], vehicles: [], fuelUps: [], accounts: [], bookings: [], rules: [],
});
const tx = (date: string, amount: number, payee: string) => ({ date, amount, payee, purpose: "" });

describe("statement bookings", () => {
  it("ids are stable and tell identical bookings apart", () => {
    const txs = [tx("2026-10-01", -5, "Bäcker"), tx("2026-10-01", -5, "Bäcker"), tx("2026-10-02", -1250, "Miete")];
    const a = bookingIds("joint", txs);
    expect(new Set(a).size).toBe(3);
    expect(bookingIds("joint", txs)).toEqual(a);
    expect(bookingIds("anna", txs)[0]).not.toBe(a[0]);
  });

  it("re-import replaces instead of duplicating and keeps the period", () => {
    const txs = [tx("2026-10-01", -5, "Bäcker"), tx("2026-10-20", -1250, "Miete")];
    let p = storeStatement(project(), "joint", txs, new Map([[txs[1], "cost:m:2026-10-20"]]));
    p = storeStatement(p, "joint", [txs[0], txs[1]], new Map());
    expect(p.bookings).toHaveLength(2);
    expect(p.bookings.find((b) => b.payee === "Miete")?.matched).toBe("cost:m:2026-10-20");
    expect(p.accounts[0].statements).toEqual({ "2026-10-01": "2026-10-20" });
  });

  it("finds the account by IBAN in the file", () => {
    const p = { ...project(), accounts: [{ id: "joint", name: "", bank: "", iban: "DE89 3704 0044 0532 0130 00", balance: null, balanceDate: null, statements: {}, note: "" }] };
    expect(accountByIban(p, '"Auftragskonto";"DE89370400440532013000"')).toBe("joint");
    expect(accountByIban(p, "nichts")).toBeNull();
  });
});
