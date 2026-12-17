// Start page: what is really on the accounts (no plan), separate PayPal/credit cards, last bookings.
import { describe, expect, it } from "vitest";
import { liquidity } from "../src/liquidity";
import { parseProject } from "../src/sync";
import type { Account, Booking } from "../src/types";

const acc = (id: string, x: Partial<Account>): Partial<Account> => ({ id, name: "", bank: "", iban: "", balance: null, balanceDate: null, statements: {}, note: "", ...x });
const b = (id: string, account: string, date: string, amount: number, x: Partial<Booking> = {}): Booking => ({
  id,
  account,
  date,
  amount,
  payee: `Payee ${id}`,
  purpose: "",
  source: "bank",
  matched: null,
  note: "",
  ...x,
});
const project = (accounts: Partial<Account>[], bookings: Booking[]) =>
  parseProject({
    version: 1,
    year: 2026,
    referenceMonth: "2026-12",
    persons: [
      { id: "kev", name: "Kevin" },
      { id: "ali", name: "Alina" },
    ],
    incomes: [],
    debts: [],
    savings: [],
    transfers: [],
    budgets: [],
    expenses: [],
    matches: [],
    fuelCards: [],
    vehicles: [],
    fuelUps: [],
    rules: [],
    costs: [{ id: "miete", name: "Miete", amount: 1200, interval: "monthly", startDate: "2026-01-01", owner: "joint", category: "Wohnen" }],
    accounts,
    bookings,
  } as never);

const TODAY = "2026-12-15";

describe("liquidity", () => {
  const p = project(
    [
      acc("kev", { balance: 1000, balanceDate: "2026-12-10" }),
      acc("ali", { balance: 500, balanceDate: "2026-12-15" }),
      acc("joint", { balance: 2000, balanceDate: "2026-12-01" }),
      acc("pp", { kind: "paypal", owner: "kev", balance: 20, balanceDate: "2026-12-14" }),
      acc("cc", { kind: "credit", owner: "joint", name: "Visa", balance: -300, balanceDate: "2026-12-12", creditLimit: 2000 }),
      acc("save", { kind: "savings", owner: "kev", balance: 9000, balanceDate: "2026-12-01" }),
    ],
    [
      b("b1", "kev", "2026-12-09", -50), // before the known balance: already in it
      b("b2", "kev", "2026-12-12", -100),
      b("b3", "joint", "2026-12-03", -1200, { matched: "cost:miete:2026-12-03" }),
      b("b4", "cc", "2026-12-13", -45.5),
      b("b5", "save", "2026-12-14", 100),
      b("b6", "kev", "2026-12-20", -999), // in the future
      b("b7", "ali", "2026-12-14", 1500),
    ],
  );
  const l = liquidity(p, TODAY);

  it("adds real bookings after the known balance, nothing planned", () => {
    expect(l.giro.map((a) => [a.id, a.balance])).toEqual([
      ["kev", 900],
      ["ali", 500],
      ["joint", 800],
    ]);
    expect(l.available).toBe(2200);
    expect(l.complete).toBe(true);
  });

  it("keeps PayPal and credit cards separate, with the free credit", () => {
    expect(l.other.map((a) => [a.id, a.kind, a.balance, a.limit, a.free])).toEqual([
      ["pp", "paypal", 20, null, null],
      ["cc", "credit", -345.5, 2000, 1654.5],
    ]);
    expect(l.giro.concat(l.other).some((a) => a.id === "save")).toBe(false);
  });

  it("lists the last bookings up to today with the planned name", () => {
    expect(l.recent.map((r) => r.id)).toEqual(["b7", "b5", "b4", "b2", "b1"]);
    const all = liquidity(p, TODAY, 10).recent;
    expect(all.find((r) => r.id === "b3")).toMatchObject({ name: "Miete", detail: "Payee b3", accountName: "Gemeinschaftskonto" });
    expect(all.find((r) => r.id === "b6")).toBeUndefined();
  });

  it("adds the Dispo of Girokonten, also when an account is below zero", () => {
    const q = liquidity(
      project(
        [
          acc("kev", { balance: -150, balanceDate: "2026-12-14", creditLimit: 1000 }),
          acc("ali", { balance: 400, balanceDate: "2026-12-14" }),
          acc("joint", { balance: 100, balanceDate: "2026-12-14", creditLimit: 500 }),
        ],
        [],
      ),
      TODAY,
    );
    expect(q.giro.map((a) => [a.id, a.limit, a.free])).toEqual([
      ["kev", 1000, 850],
      ["ali", null, null],
      ["joint", 500, 600],
    ]);
    // Without Dispo: only the money on accounts above zero (kev's −150 doesn't count).
    expect(q.available).toBe(500);
    expect(q.withOverdraft).toBe(1850);
    expect(l.withOverdraft).toBeNull();
  });

  it("marks the sum incomplete when a Girokonto has no balance", () => {
    const q = liquidity(project([acc("kev", { balance: 10, balanceDate: "2026-12-01" })], []), TODAY);
    expect(q.complete).toBe(false);
    expect(q.available).toBe(10);
  });
});
