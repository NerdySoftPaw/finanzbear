import { describe, expect, it } from "vitest";
import { payoff, payoffSchedule, simulateExtra } from "../src/payoff";
import { refinance } from "../src/refinance";
import { serializeStruct } from "../src/schema";
import { suggestSplit } from "../src/split";
import { expected } from "../src/reconcile";
import { parseProject } from "../src/sync";
import type { Booking, PayoffStrategy, RefinanceInput } from "../src/types";
import { diff, fixtures, json, oracle } from "./harness";

const o = oracle!;
const DAYS = ["2026-10-05", "2026-11-22", "2027-01-31"];
const STRATS: PayoffStrategy[] = ["plan", "avalanche", "snowball"];

describe.skipIf(!oracle)("payoff/refinance/split = Rust", () => {
  for (const { name, project } of fixtures()) {
    const p = () => parseProject(json(project));
    const pj = JSON.stringify(project);
    for (const today of DAYS) {
      it(`payoff ${name} @ ${today}`, () => {
        for (const s of STRATS)
          for (const extra of [0, 50, 333.33]) {
            expect(diff(json(payoff(p(), extra, s, today)), JSON.parse(o.payoff(pj, extra, s, today) as string))).toBeNull();
            expect(diff(json(payoffSchedule(p(), extra, s, today)), JSON.parse(o.payoffSchedule(pj, extra, s, today) as string))).toBeNull();
          }
      });
      it(`simulateExtra ${name} @ ${today}`, () => {
        for (const d of p().debts)
          for (const [on, amount] of [["2026-12-15", 500], [today, 1234.56], ["2027-06-01", 0.01]] as const) {
            const rust = JSON.parse(o.simulateExtra(JSON.stringify(serializeStruct("Debt", d as never)), on, amount, today) as string);
            expect(diff(json(simulateExtra(d, on, amount, today)), rust)).toBeNull();
          }
      });
      it(`refinance ${name} @ ${today}`, () => {
        const q = p();
        const loans = q.debts.filter((d) => d.kind === "loan" || d.kind === "installments").map((d) => d.id);
        const inputs: RefinanceInput[] = [];
        for (const debts of [loans, ...loans.map((l) => [l]), []])
          for (const payoutDate of ["2026-12-01", "2027-02-15"]) {
            inputs.push({ debts, payoutDate, interestRate: 4.9, fee: 0, feeFinanced: false, penalties: {} });
            inputs.push({ debts, payoutDate, interestRate: 0, months: 48, fee: 250, feeFinanced: true, penalties: Object.fromEntries(debts.map((d) => [d, 99.5])) });
            inputs.push({ debts, payoutDate, interestRate: 7.25, rate: 300, fee: 120, feeFinanced: false, penalties: {}, firstDueDate: "2027-03-30", name: "Neu", owner: "x" });
          }
        for (const input of inputs) {
          const rust = JSON.parse(o.refinance(pj, JSON.stringify(input), today) as string);
          const ts = refinance(q, input, today);
          expect(diff(json({ ...ts, newDebt: serializeStruct("Debt", ts.newDebt as never) }), rust)).toBeNull();
        }
      });
    }
    it(`suggestSplit synthetic ${name}`, () => {
      const q = p();
      const exp = expected(q, "2026-09-01", "2027-02-28").filter((e) => e.amount > 0);
      let hits = 0;
      for (let i = 0; i + 2 < exp.length && i < 120; i += 3) {
        const a = exp[i], b = exp[i + 2];
        const sign = a.kind === "income" ? 1 : -1;
        const bk = { id: `s${i}`, account: a.account, date: a.date > b.date ? a.date : b.date, amount: sign * (a.amount + b.amount), payee: "PayPal", purpose: "", source: "bank" } as unknown as Booking;
        const rust = JSON.parse(o.suggestSplit(pj, JSON.stringify(bk)) as string);
        hits += rust.length ? 1 : 0;
        expect(diff(json(suggestSplit(q, bk)), rust)).toBeNull();
      }
      expect(exp.length < 3 || hits > 0).toBe(true);
    });
  }
});
