// Payment plans of loans, instalment purchases and pay-later debts.
import { isIsoDate, month, year, type IsoDate } from "./date";
import { periodsPerYear } from "./model";
import { f2, round2 } from "./num";
import { occurrence } from "./schedule";
import type { Debt, DebtPlan, Payment } from "./types";
import { getLang } from "./i18n";
import { msg } from "./messages";

const MAX_PERIODS = 1200;

interface Raw {
  date: IsoDate;
  amount: number;
  interest: number;
  principal: number;
  balanceAfter: number;
  extra: boolean;
}

const fixed2 = (x: number) => f2(x);

function rawPayments(debt: Debt): [Raw[], string | null] {
  const single = (amount: number): Raw => ({ date: debt.firstDueDate, amount: round2(amount), interest: 0, principal: round2(amount), balanceAfter: 0, extra: false });
  switch (debt.kind) {
    case "once":
    case "later":
      return [[single(debt.amount)], null];
    case "installments": {
      const running = debt.currentBalance != null && debt.currentBalance > 0 ? debt.currentBalance : null;
      if (running !== null && debt.rate <= 0) return [[], msg(getLang(), "debt.rateMissingRunning")];
      const n = Math.max(debt.count, 1);
      let balance: number, rate: number;
      if (running !== null) [balance, rate] = [running, debt.rate];
      else if (debt.rate > 0) [balance, rate] = [debt.rate * n, debt.rate];
      else [balance, rate] = [debt.amount, round2(debt.amount / n)];
      const last = running === null && debt.rate <= 0 ? n : null;
      return [payDown(debt, round2(balance), rate, 0, last), null];
    }
    case "loan": {
      const balance = round2(debt.currentBalance ?? debt.amount);
      if (balance <= 0) return [[], null];
      if (debt.rate <= 0) return [[], msg(getLang(), "debt.rateMissing")];
      const r = debt.interestRate / 100 / periodsPerYear(debt.interval);
      const firstInterest = round2(balance * r);
      if (debt.rate <= firstInterest)
        return [[], msg(getLang(), "debt.rateBelowInterest", { rate: fixed2(debt.rate), interest: fixed2(firstInterest) })];
      const out = payDown(debt, balance, debt.rate, r, null);
      return [out, out.length >= MAX_PERIODS ? msg(getLang(), "debt.tooLong", { max: MAX_PERIODS }) : null];
    }
  }
}

function extras(debt: Debt): [IsoDate, number][] {
  return Object.entries(debt.extraPayments ?? {})
    .filter(([d, a]) => isIsoDate(d) && a > 0)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function payDown(debt: Debt, balance: number, rate: number, r: number, lastPayment: number | null): Raw[] {
  const out: Raw[] = [];
  const extra = extras(debt);
  let ei = 0;
  for (let k = 0; k < MAX_PERIODS; k++) {
    const date = occurrence(debt.firstDueDate, debt.interval, k);
    if (!date) break;
    while (ei < extra.length) {
      const [d, amount] = extra[ei];
      if (d > date) break;
      ei++;
      const paid = round2(Math.min(amount, balance));
      if (paid > 0) {
        balance = round2(balance - paid);
        out.push({ date: d, amount: paid, interest: 0, principal: paid, balanceAfter: balance, extra: true });
      }
    }
    if (balance <= 0) break;
    const interest = round2(balance * r);
    const principal = lastPayment === k + 1 ? balance : round2(Math.min(rate - interest, balance));
    balance = round2(balance - principal);
    out.push({ date, amount: round2(principal + interest), interest, principal, balanceAfter: balance, extra: false });
    if (balance <= 0) break;
  }
  return out;
}

/** Payment plan with manual shifts / paid flags; unflagged payments count as paid before `today`. */
export function buildPlan(debt: Debt, today: IsoDate): DebtPlan {
  const [raw, warning] = rawPayments(debt);
  const payments: Payment[] = raw.map((r, i) => {
    const ov = r.extra ? undefined : debt.overrides?.[r.date];
    const date = ov?.newDate ?? r.date;
    const manual = ov?.paid ?? null;
    return {
      index: i + 1,
      originalDate: r.date,
      date,
      amount: r.amount,
      interest: r.interest,
      principal: r.principal,
      balanceAfter: r.balanceAfter,
      paid: manual ?? date < today,
      paidManual: manual !== null,
      shifted: date !== r.date,
      note: ov?.note ?? "",
      extra: r.extra,
    };
  });
  const total = (f: (p: Payment) => number, open: boolean | null) =>
    round2(payments.filter((p) => open === null || p.paid !== open).reduce((a, p) => a + f(p), -0));
  const open = payments.filter((p) => !p.paid);
  const minDate = (ds: IsoDate[]) => (ds.length ? ds.reduce((a, b) => (b < a ? b : a)) : null);
  const maxDate = (ds: IsoDate[]) => (ds.length ? ds.reduce((a, b) => (b > a ? b : a)) : null);
  return {
    payments,
    totalPayable: total((p) => p.amount, null),
    totalInterest: total((p) => p.interest, null),
    paidAmount: total((p) => p.amount, false),
    remaining: total((p) => p.principal, true),
    remainingPayable: total((p) => p.amount, true),
    openCount: open.length,
    nextDue: minDate(open.map((p) => p.date)),
    endDate: maxDate(payments.map((p) => p.date)),
    warning,
  };
}

/** Extra repayments that pay a debt off within a rescheduling: "debtId|date" keys. */
export function refinancePayoffs(debts: Debt[]): Set<string> {
  const out = new Set<string>();
  for (const l of debts) if (l.purchaseDate) for (const id of l.refinances ?? []) out.add(`${id}|${l.purchaseDate}`);
  return out;
}

const inMonth = (d: IsoDate, y: number, m: number) => year(d) === y && month(d) === m;

/** Like dueInMonth, without rescheduling payoffs (what really leaves the account). */
export function cashDueInMonth(plan: DebtPlan, debtId: string, y: number, m: number, payoffs: Set<string>): number {
  return round2(plan.payments.filter((p) => inMonth(p.date, y, m) && !(p.extra && payoffs.has(`${debtId}|${p.date}`))).reduce((a, p) => a + p.amount, -0));
}

/** Payments due in the month (paid or not). */
export function dueInMonth(plan: DebtPlan, y: number, m: number): number {
  return round2(plan.payments.filter((p) => inMonth(p.date, y, m)).reduce((a, p) => a + p.amount, -0));
}

export function duePerMonth(plan: DebtPlan, y: number): number[] {
  const m = new Array<number>(12).fill(0);
  for (const p of plan.payments) if (year(p.date) === y) m[month(p.date) - 1] += p.amount;
  return m.map(round2);
}
