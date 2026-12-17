// Debt payoff: effect of a single extra repayment and payoff strategies across debts.
import { buildPlan } from "./debt";
import { addDays, addMonths, firstOfMonth, maxDate, month as monthOf, withDay, year as yearOf, type IsoDate } from "./date";
import { monthlyFactor } from "./model";
import { cmpStr, round2 } from "./num";
import type { Debt, DebtPlan, ExtraEffect, PayoffResult, PayoffStrategy, Project, ScheduledExtra } from "./types";

/** What an extra repayment of `amount` on `date` would change. */
export function simulateExtra(debt: Debt, date: IsoDate, amount: number, today: IsoDate): ExtraEffect {
  const before = buildPlan(debt, today);
  const extras = { ...(debt.extraPayments ?? {}) };
  extras[date] = (extras[date] ?? 0) + amount;
  const after = buildPlan({ ...debt, extraPayments: extras }, today);
  const regular = (p: DebtPlan) => p.payments.filter((x) => !x.extra).length;
  return {
    interestBefore: before.totalInterest,
    interestAfter: after.totalInterest,
    interestSaved: round2(before.totalInterest - after.totalInterest),
    endBefore: before.endDate,
    endAfter: after.endDate,
    paymentsSaved: regular(before) - regular(after),
  };
}

interface Open {
  debt: Debt;
  balance: number;
  monthly: number;
  r: number;
  done: string | null;
}

const MAX_MONTHS = 600;

/** Month-by-month simulation of all running loans and instalments. */
export const payoff = (p: Project, extra: number, strategy: PayoffStrategy, today: IsoDate): PayoffResult => simulate(p, extra, strategy, today)[0];

/** The extra repayments a strategy makes (one day after the regular rate, never before tomorrow). */
export function payoffSchedule(p: Project, extra: number, strategy: PayoffStrategy, today: IsoDate): ScheduledExtra[] {
  const [, allocations] = simulate(p, extra, strategy, today);
  const merged = new Map<string, [string, IsoDate, number]>();
  const tomorrow = addDays(today, 1);
  for (const [debt, month, amount] of allocations) {
    const d = p.debts.find((x) => x.id === debt);
    if (!d) continue;
    const plan = buildPlan(d, today);
    const regular = plan.payments.find((x) => !x.extra && yearOf(x.date) === yearOf(month) && monthOf(x.date) === monthOf(month));
    const date = maxDate(regular ? addDays(regular.date, 1) : (withDay(month, 28) ?? month), tomorrow);
    const key = `${debt}\u0000${date}`;
    const cur = merged.get(key);
    if (cur) cur[2] += amount;
    else merged.set(key, [debt, date, 0 + amount]);
  }
  return [...merged.values()]
    .sort((a, b) => cmpStr(a[0], b[0]) || cmpStr(a[1], b[1]))
    .filter(([, , a]) => a >= 0.01)
    .map(([debt, date, amount]) => ({ debt, date, amount: round2(amount) }));
}

function simulate(p: Project, extra: number, strategy: PayoffStrategy, today: IsoDate): [PayoffResult, [string, IsoDate, number][]] {
  const allocations: [string, IsoDate, number][] = [];
  const open: Open[] = [];
  for (const d of p.debts.filter((x) => x.kind === "loan" || x.kind === "installments")) {
    const plan = buildPlan(d, today);
    const next = plan.payments.find((x) => !x.paid && !x.extra);
    if (!next) continue;
    const o = { debt: d, balance: plan.remaining, monthly: next.amount * monthlyFactor(d.interval), r: d.kind === "loan" ? d.interestRate / 100 / 12 : 0, done: null };
    if (o.balance > 0) open.push(o);
  }
  let month = firstOfMonth(today);
  let interest = 0;
  let freed = 0;
  for (let n = 0; n < MAX_MONTHS; n++) {
    if (open.every((o) => o.done != null)) break;
    const key = month.slice(0, 7);
    for (const o of open.filter((o) => o.done == null)) {
      const i = o.balance * o.r;
      interest += i;
      o.balance = Math.max(o.balance + i - o.monthly, 0);
    }
    if (strategy !== "plan") {
      let pot = extra + freed;
      const targets = open.map((_, i) => i).filter((i) => open[i].done == null && open[i].balance > 0);
      if (strategy === "avalanche") targets.sort((a, b) => open[b].r - open[a].r || open[a].balance - open[b].balance);
      else targets.sort((a, b) => open[a].balance - open[b].balance);
      for (const i of targets) {
        if (pot <= 0) break;
        const pay = Math.min(pot, open[i].balance);
        open[i].balance -= pay;
        pot -= pay;
        if (pay > 0) allocations.push([open[i].debt.id, month, pay]);
      }
    }
    for (const o of open.filter((o) => o.done == null && o.balance <= 0.005)) {
      o.done = key;
      freed += o.monthly;
    }
    month = addMonths(month, 1);
  }
  const order = open.filter((o) => o.done != null).map((o) => ({ id: o.debt.id, name: o.debt.name, month: o.done! }));
  order.sort((a, b) => cmpStr(a.month, b.month));
  const debtFree = open.every((o) => o.done != null) ? (order.at(-1)?.month ?? null) : null;
  return [{ strategy, debtFree, totalInterest: round2(interest), order }, allocations];
}
