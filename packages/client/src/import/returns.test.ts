import * as core from "@finanzbear/core";
import { describe, expect, it } from "vitest";
import * as native from "../native-returns";
import type { Booking, Project } from "../types";
import { assign } from "./assign";
import { emptyAccount } from "./bookings";
import { openBookings } from "./candidates";
import { autoAssignChain } from "./chain";
import { detectReturns, hasReturnWording, undoReturn } from "./returns";

const TODAY = "2026-11-20";
const IBAN = "DE89370400440532013000";
const KEY = "debt:auto:2026-11-01";

const booking = (id: string, extra: Partial<Booking> = {}): Booking => ({
  id,
  account: "joint",
  date: "2026-11-01",
  amount: -300,
  payee: "Autobank AG",
  purpose: "Rate 4 Autokredit MREF+AK-123 CRED+DE98ZZZ09999999999",
  source: "bank",
  matched: null,
  note: "",
  counterIban: IBAN,
  ...extra,
});

const paidDebit = () => booking("d1", { matched: KEY });
const ret = (extra: Partial<Booking> = {}) =>
  booking("r1", { date: "2026-11-05", amount: 300, purpose: "RUECKLASTSCHRIFT MD06 Rate 4 Autokredit MREF+AK-123", ...extra });

function project(bookings: Booking[], extra: Partial<Project> = {}): Project {
  const p = {
    version: 1,
    year: 2026,
    referenceMonth: "2026-11",
    persons: [],
    costs: [],
    incomes: [],
    debts: [
      {
        id: "auto",
        name: "Autokredit",
        owner: "joint",
        provider: "Autobank",
        kind: "installments",
        purchaseDate: null,
        amount: 3600,
        interestRate: 0,
        rate: 300,
        count: 12,
        interval: "monthly",
        firstDueDate: "2026-08-01",
        currentBalance: null,
        note: "",
        overrides: { "2026-11-01": { paid: true } },
      },
    ],
    savings: [],
    transfers: [],
    budgets: [],
    expenses: [],
    matches: bookings.some((b) => b.matched === KEY) ? [{ id: KEY, txDate: "2026-11-01", amount: -300, payee: "Autobank AG", purpose: "", auto: true }] : [],
    fuelCards: [],
    vehicles: [],
    fuelUps: [],
    accounts: [{ ...emptyAccount("joint"), balance: 1000, balanceDate: TODAY, statements: { "2026-10-01": TODAY } }],
    bookings,
    rules: [],
    ...extra,
  };
  return core.projectToJson(core.parseProject(p)) as unknown as Project;
}

const parse = (p: Project) => core.parseProject(p);
const byId = (p: Project, id: string) => p.bookings.find((b) => b.id === id)!;
const missing = (p: Project) => core.monthHealth(parse(p), 2026, 11, TODAY).missing.map((e) => core.matchId(e));
const ledger = (p: Project) => core.accountLedger(parse(p), "2026-11-01", "2026-11-30", TODAY);
const instalment = (p: Project) => core.buildPlan(parse(p).debts[0], TODAY).payments.find((x) => x.originalDate === "2026-11-01")!;

describe("detectReturns", () => {
  it("pairs a return booking with the matched debt instalment", () => {
    const next = detectReturns(project([paidDebit(), ret()]), TODAY)!;
    expect(next).not.toBeNull();
    expect(byId(next, "d1")).toMatchObject({ matched: "returned:r1", also: [KEY] });
    expect(byId(next, "r1").matched).toBe("return:d1");
    expect(next.matches).toEqual([]);
    expect(next.debts[0].overrides["2026-11-01"].paid).toBe(false);
  });

  it("opens the planned payment again, keeps balances and lets a new debit match", () => {
    const before = project([paidDebit(), ret()]);
    expect(missing(before)).toEqual([]);
    expect(instalment(before).paid).toBe(true);
    const next = detectReturns(before, TODAY)!;

    // Month health, Konten ledger, debt payment plan ("✓ Konto" reads the match records).
    expect(missing(next)).toEqual([KEY]);
    const row = ledger(next).rows.find((r) => r.id === KEY)!;
    expect(row.status).toBe("missing");
    expect(instalment(next).paid).toBe(false);
    expect(next.matches.some((m) => m.id.startsWith("debt:auto:"))).toBe(false);
    // Both bookings are handled: not open, nothing to assign.
    const health = core.monthHealth(parse(next), 2026, 11, TODAY);
    expect(health.open).toEqual([]);
    expect(health.assigned).toBe(2);
    expect(openBookings(next, "2026-11-01", "2026-11-30", null)).toEqual([]);
    // … but no spending and no payment.
    expect(core.bookedAmount(parse(next), core.expected(parse(next), "2026-11-01", "2026-11-01")[0])).toBeNull();
    expect(core.actuals(parse(next), 2026, 11, TODAY).rows.find((r) => r.category === "Kredite & Raten")?.actual ?? 0).toBe(0);
    // Balances unchanged.
    expect(ledger(next).accounts.map((a) => [a.balance, a.monthEnd])).toEqual(ledger(before).accounts.map((a) => [a.balance, a.monthEnd]));
    expect(ledger(next).rows.filter((r) => r.booking).map((r) => [r.id, r.status, r.kind])).toEqual([
      ["d1", "bank", "booking"],
      ["r1", "bank", "booking"],
    ]);

    // The creditor debits again: a rule assigns it to the open instalment.
    const retry = booking("d2", { date: "2026-11-12", purpose: "Rate 4 Autokredit Wiedervorlage MREF+AK-123" });
    const rules = [{ id: "r", target: "debt:auto", account: "", payee: "Autobank", iban: "", purpose: "", tolerance: 0.3, createdBy: "" }];
    const later = autoAssignChain({ ...next, bookings: [...next.bookings, retry], rules }, TODAY)!;
    expect(byId(later, "d2").matched).toBe(KEY);
    expect(missing(later)).toEqual([]);
    expect(instalment(later).paid).toBe(true);
    expect(byId(later, "d1").matched).toBe("returned:r1");
  });

  it("runs in the auto-assign chain: debit and return arriving together, the retry later", () => {
    const rules = [{ id: "r", target: "debt:auto", account: "", payee: "Autobank", iban: "", purpose: "", tolerance: 0.3, createdBy: "" }];
    const p = project([booking("d1"), ret()], { rules, debts: project([]).debts.map((d) => ({ ...d, overrides: {} })) });
    const next = autoAssignChain(p, TODAY)!;
    expect(byId(next, "d1").matched).toBe("returned:r1");
    expect(byId(next, "r1").matched).toBe("return:d1");
    expect(missing(next)).toEqual([KEY]);
    expect(autoAssignChain(next, TODAY)).toBeNull();
    const later = autoAssignChain({ ...next, bookings: [...next.bookings, booking("d2", { date: "2026-11-12" })] }, TODAY)!;
    expect(byId(later, "d2").matched).toBe(KEY);
    expect(missing(later)).toEqual([]);
  });

  it("pairs by mandate, creditor id or payee when the counter IBAN is missing", () => {
    const viaMandate = ret({ counterIban: undefined, payee: "", purpose: "Rückgabe Lastschrift AC04 MREF+AK-123" });
    expect(detectReturns(project([paidDebit(), viaMandate]), TODAY)).not.toBeNull();
    const viaPayee = ret({ counterIban: undefined, payee: "", purpose: "SEPA-Rücklastschrift Autobank AG Rate 4" });
    expect(detectReturns(project([paidDebit(), viaPayee]), TODAY)).not.toBeNull();
  });

  it("does not pair a different amount, another party or old bookings", () => {
    expect(detectReturns(project([paidDebit(), ret({ amount: 299 })]), TODAY)).toBeNull();
    const other = ret({ counterIban: "DE02120300000000202051", payee: "Stadtwerke", purpose: "RUECKLASTSCHRIFT MD06 MREF+SW-9" });
    expect(detectReturns(project([paidDebit(), other]), TODAY)).toBeNull();
    // Return older than 60 days.
    expect(detectReturns(project([paidDebit(), ret()]), "2027-01-10")).toBeNull();
    // Debit more than 60 days before the return.
    const late = ret({ date: "2027-01-05" });
    expect(detectReturns(project([paidDebit(), late]), "2027-01-06")).toBeNull();
    // No return wording, not incoming, already assigned, debit not assigned.
    expect(detectReturns(project([paidDebit(), ret({ purpose: "Gutschrift" })]), TODAY)).toBeNull();
    expect(detectReturns(project([paidDebit(), ret({ matched: "none" })]), TODAY)).toBeNull();
    expect(detectReturns(project([booking("d1"), ret()]), TODAY)).toBeNull();
    // Another account.
    expect(detectReturns(project([paidDebit(), ret({ account: "a" })]), TODAY)).toBeNull();
  });

  it("is idempotent", () => {
    const next = detectReturns(project([paidDebit(), ret()]), TODAY)!;
    expect(detectReturns(next, TODAY)).toBeNull();
    expect(autoAssignChain(next, TODAY)).toBeNull();
  });

  it("undoes a pairing from either booking", () => {
    const start = project([paidDebit(), ret()]);
    const paired = detectReturns(start, TODAY)!;
    for (const id of ["d1", "r1"]) {
      const back = undoReturn(paired, id);
      expect(byId(back, "d1")).toMatchObject({ matched: KEY, also: [] });
      expect(byId(back, "r1").matched).toBe("none");
      expect(back.matches.map((m) => m.id)).toEqual([KEY]);
      expect(back.debts[0].overrides["2026-11-01"].paid).toBe(true);
      expect(missing(back)).toEqual([]);
      // Not paired again.
      expect(detectReturns(back, TODAY)).toBeNull();
    }
    expect(undoReturn(start, "d1")).toBe(start);
  });

  it("undo keeps a payment another booking has paid meanwhile", () => {
    const paired = detectReturns(project([paidDebit(), ret()]), TODAY)!;
    const withRetry = assign({ ...paired, bookings: [...paired.bookings, booking("d2", { date: "2026-11-12" })] }, "d2", KEY);
    const back = undoReturn(withRetry, "r1");
    expect(byId(back, "d2").matched).toBe(KEY);
    expect(byId(back, "d1").matched).toBeNull();
    expect(back.matches.map((m) => m.id)).toEqual([KEY]);
  });

  it("assigning a paired booking by hand dissolves the pairing", () => {
    const paired = detectReturns(project([paidDebit(), ret()]), TODAY)!;
    const p = assign(paired, "r1", "none");
    expect(byId(p, "d1").matched).toBe(KEY);
    expect(byId(p, "r1").matched).toBe("none");
  });

  it("names the reverted payment in the bank alert", () => {
    const paired = detectReturns(project([paidDebit(), ret()]), TODAY)!;
    const alerts = core.bankAlerts(parse(paired), "2026-11-08");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ key: "alert:r1", title: "Achtung: Rücklastschrift", body: "Rücklastschrift: Autokredit 300,00 € zurückgebucht – Zahlung nachholen." });
    // Unpaired: the generic warning stays.
    expect(core.bankAlerts(parse(project([paidDebit(), ret()])), "2026-11-08")[0].body).toContain("bitte prüfen");
    // Paired by a reason code only: still an alert.
    const coded = detectReturns(project([paidDebit(), ret({ purpose: "Rueckgabe MD06 MREF+AK-123" })]), TODAY)!;
    expect(core.bankAlerts(parse(coded), "2026-11-08")[0].body).toBe("Rücklastschrift: Autokredit 300,00 € zurückgebucht – Zahlung nachholen.");
  });

  it("recognises return wording", () => {
    for (const purpose of ["RÜCKLASTSCHRIFT", "Lastschriftrückgabe", "Rückgabe SEPA-Lastschrift", "Rueckgabe", "SEPA Retoure AC04 Konto erloschen", "MS03 sonstige Gruende"])
      expect(hasReturnWording({ payee: "", purpose }), purpose).toBe(true);
    for (const purpose of ["Gutschrift", "Erstattung Stromabrechnung", "MS033"]) expect(hasReturnWording({ payee: "", purpose }), purpose).toBe(false);
  });
});

describe("native returns module", () => {
  it("detect, pair and undo", () => {
    const paired = native.detect(project([paidDebit(), ret()]), TODAY)!;
    expect(native.pair(paired, "d1")).toMatchObject({ role: "returned", partner: "r1", payments: [KEY], names: ["Autokredit"], amount: 300 });
    expect(native.pair(paired, "r1")).toMatchObject({ role: "return", partner: "d1", text: "Rücklastschrift: Autokredit wieder offen – Zahlung nachholen" });
    expect(native.pair(paired, "nope")).toBeNull();
    expect(byId(native.undo(paired, "r1"), "d1").matched).toBe(KEY);
  });
});
