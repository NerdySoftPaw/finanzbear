// Monthly report ("Monatsbericht"): plan vs. actual, paid off, savings, plan health.
import { actuals } from "./actuals";
import { compute } from "./compute";
import { addDays, ymOf, type IsoDate } from "./date";
import { buildPlan } from "./debt";
import { monthHealth } from "./health";
import { round2, sum } from "./num";
import { balanceAt } from "./savings";
import { monthBounds } from "./schedule";
import type { MonthReport, Project } from "./types";

export function monthReport(p: Project, y: number, m: number, today: IsoDate): MonthReport {
  const [first, last] = monthBounds(y, m);
  const key = ymOf(y, m);
  const summary = compute({ ...p, referenceMonth: key }, today);
  const a = actuals(p, y, m, today);
  const actualSpent = round2(sum(a.rows.map((r) => r.actual)) + a.uncategorized);
  const plannedSpent = round2(summary.totalCosts + summary.totalDebt);
  let debtPaid = 0;
  let interestPaid = 0;
  let debtEnd = 0;
  const finished: string[] = [];
  for (const d of p.debts) {
    const plan = buildPlan(d, today);
    for (const x of plan.payments.filter((x) => x.date >= first && x.date <= last)) {
      debtPaid += x.principal;
      interestPaid += x.interest;
    }
    debtEnd += sum(plan.payments.filter((x) => x.date > last).map((x) => x.principal));
    if (plan.endDate && plan.endDate >= first && plan.endDate <= last) finished.push(d.name);
  }
  const savingsAt = (d: IsoDate) => sum(p.savings.map((s) => balanceAt(s, d)));
  const health = monthHealth(p, y, m, today);
  const deviations = a.rows
    .map((r) => ({ category: r.category, plan: round2(r.budget ?? r.plan), actual: round2(r.actual) }))
    .filter((d) => d.actual - d.plan > 10)
    .sort((x, z) => z.actual - z.plan - (x.actual - x.plan))
    .slice(0, 3);
  return {
    month: key,
    planRest: summary.balance,
    persons: summary.persons.map((x) => [x.name, x.rest] as [string, number]),
    actualSpent,
    plannedSpent,
    hasBankData: a.accountsWithData.length > 0,
    debtPaid: round2(debtPaid),
    debtEnd: round2(debtEnd),
    interestPaid: round2(interestPaid),
    finished,
    savingsStart: round2(savingsAt(addDays(first, -1))),
    savingsEnd: round2(savingsAt(last)),
    healthRatio: health.ratio,
    openItems: health.open.length + health.missing.length + health.deviations.length,
    deviations,
  };
}
