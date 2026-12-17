import { describe, expect, it } from "vitest";
import type { Booking, Project } from "../types";
import { detectTransfers } from "./transfers";

const b = (id: string, date: string, amount: number, payee: string, counterIban = "", account = "joint"): Booking => ({
  id, account, date, amount, payee, purpose: "", source: "bank", matched: null, note: "", counterIban,
});
const project = (bookings: Booking[]): Project => ({
  version: 1, year: 2026, referenceMonth: "2026-10",
  persons: [{ id: "k", name: "Alex" }, { id: "s", name: "Sam" }],
  costs: [], incomes: [], debts: [], savings: [], budgets: [], expenses: [], matches: [], fuelCards: [], vehicles: [], fuelUps: [],
  transfers: [],
  accounts: [{ id: "s", name: "", bank: "DKB", iban: "DE12 1203 0000 0000 0000 01", balance: null, balanceDate: null, statements: {}, note: "" }],
  bookings,
  rules: [],
});

describe("transfers to the joint account", () => {
  it("sums a person's incoming bookings per month, by IBAN or name", () => {
    const p = project([
      b("1", "2026-10-03", 200, "S. Muster", "DE12120300000000000001"),
      b("2", "2026-10-18", 150, "Sam Muster"),
      b("3", "2026-10-05", 400, "ALEX MUSTERMANN"),
      b("4", "2026-09-30", 300, "Sam Muster"),
      b("5", "2026-10-07", 50, "Oma"),
      b("6", "2026-10-07", -20, "Sam Muster"),
    ]);
    const next = detectTransfers(p, "2026-10-22")!;
    const t = (id: string) => next.transfers.find((x) => x.id === id);
    expect(t("2026-10:s")).toMatchObject({ amount: 350, date: "2026-10-18", auto: true });
    expect(t("2026-09:s")?.amount).toBe(300);
    expect(t("2026-10:k")?.amount).toBe(400);
    expect(next.bookings.find((x) => x.id === "1")?.matched).toBe("transfer:s:2026-10");
    expect(next.bookings.find((x) => x.id === "5")?.matched).toBeNull();
    // Idempotent.
    expect(detectTransfers(next, "2026-10-22")).toBeNull();
  });

  it("leaves older months alone and drops their automatic records", () => {
    const old = { id: "2026-07:s", month: "2026-07", person: "s", amount: 3000, date: "2026-07-30", note: "automatisch", auto: true };
    const manual = { id: "2026-06:s", month: "2026-06", person: "s", amount: 500, date: "2026-06-01", note: "" };
    const p = { ...project([b("1", "2026-08-03", 900, "Sam"), b("2", "2026-09-10", 100, "Sam")]), transfers: [old, manual] };
    const next = detectTransfers(p, "2026-10-22")!;
    expect(next.transfers.map((t) => t.id).sort()).toEqual(["2026-06:s", "2026-09:s"]);
    expect(next.bookings.find((x) => x.id === "1")?.matched).toBe("transfer:s:2026-08");
  });

  it("bookings rejected as transfer are not counted again", () => {
    const p = project([{ ...b("1", "2026-10-03", 200, "Sam"), matched: "none" }]);
    expect(detectTransfers(p, "2026-10-22")).toBeNull();
  });

  it("assigned by hand: keeps person and month, learned sender is recognised", () => {
    const p = project([{ ...b("1", "2026-10-03", 120, "Bärchen"), matched: "transfer:k:2026-10" }, b("2", "2026-10-19", 60, "BÄRCHEN")]);
    p.accounts.push({ id: "k", name: "", bank: "", iban: "", balance: null, balanceDate: null, statements: {}, note: "", aliases: ["bärchen"] });
    const next = detectTransfers(p, "2026-10-22")!;
    expect(next.transfers.find((t) => t.id === "2026-10:k")?.amount).toBe(180);
  });

  it("from the cut-off day on a transfer counts for the next month", () => {
    const p = project([b("1", "2026-10-28", 300, "Sam Muster"), b("2", "2026-10-02", 50, "Sam Muster")]);
    p.accounts[0].nextMonthFrom = 25;
    const next = detectTransfers(p, "2026-10-22")!;
    expect(next.transfers.find((t) => t.id === "2026-11:s")?.amount).toBe(300);
    expect(next.transfers.find((t) => t.id === "2026-10:s")?.amount).toBe(50);
  });

  it("keeps a transfer entered by hand", () => {
    const p = { ...project([b("1", "2026-10-03", 200, "Sam")]), transfers: [{ id: "2026-10:s", month: "2026-10", person: "s", amount: 520, date: "2026-10-01", note: "" }] };
    const next = detectTransfers(p, "2026-10-22")!;
    expect(next.transfers[0].amount).toBe(520);
    expect(next.bookings[0].matched).toBe("transfer:s:2026-10");
  });
});
