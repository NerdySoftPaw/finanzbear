import { describe, expect, it } from "vitest";
import { emptyAccount } from "./import/bookings";
import { isInternal } from "./import/internal";
import type { Booking, Project } from "./types";
import { accountName, accountOf, accountOptions, accountOwner } from "./util";

const project = (): Project => ({
  version: 1, year: 2026, referenceMonth: "2026-11", persons: [{ id: "k", name: "Anna" }, { id: "a", name: "Ben" }],
  costs: [], incomes: [], debts: [], savings: [], transfers: [], budgets: [], expenses: [], matches: [], fuelCards: [], vehicles: [], fuelUps: [], bookings: [], rules: [],
  accounts: [
    { ...emptyAccount("pp"), owner: "k", kind: "paypal", internalPatterns: ["PayPal Europe"] },
    { ...emptyAccount("old"), owner: "a", kind: "giro", name: "Altes Konto", archived: true },
    { ...emptyAccount("k"), iban: "DE02120300000000202051" },
  ],
});
const b = (account: string, payee: string, extra: Partial<Booking> = {}): Booking => ({
  id: payee, account, date: "2026-11-02", amount: -10, payee, purpose: "", source: "bank", matched: null, note: "", ...extra,
});

describe("accounts", () => {
  it("resolves owner, entry account and names", () => {
    const p = project();
    expect(accountOwner(p, "pp")).toBe("k");
    expect(accountOwner(p, "joint")).toBe("joint");
    expect(accountOf(p, "k", "pp")).toBe("pp");
    expect(accountOf(p, "k", null)).toBe("k");
    expect(accountOf(p, "a", "old")).toBe("a"); // archived → main account
    expect(accountName(p, "pp")).toBe("PayPal Anna");
    expect(accountName(p, "joint")).toBe("Gemeinschaftskonto");
    expect(accountOptions(p).map((o) => o.value)).toEqual(["k", "a", "joint", "pp"]);
  });

  it("recognises transfers to own accounts", () => {
    const p = project();
    expect(isInternal(p, b("a", "PayPal Europe S.a.r.l."))).toBe(true);
    expect(isInternal(p, b("pp", "PayPal Europe"))).toBe(false); // own pattern on the account itself
    expect(isInternal(p, b("joint", "Anna", { counterIban: "DE02 1203 0000 0000 2020 51" }))).toBe(true);
    expect(isInternal(p, b("a", "REWE"))).toBe(false);
  });
});
