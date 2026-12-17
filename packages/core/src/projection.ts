// Month-by-month forecast for the planning mode ("Vorhersage").
import { forecast } from "./accounts";
import { diffDays, month as monthOf, year as yearOf, ymOf, type IsoDate } from "./date";
import { buildPlan, cashDueInMonth, refinancePayoffs } from "./debt";
import { withDebits } from "./fuel";
import { accountKind, isLiquid, JOINT, ownerKey } from "./model";
import { addTo, round2, sumSorted } from "./num";
import { balanceAt, monthlySaving } from "./savings";
import { monthBounds, monthlyAmount } from "./schedule";
import type { Forecast, Project, Projection } from "./types";

export const MAX_MONTHS = 120;
const nextMonth = (y: number, m: number): [number, number] => (m === 12 ? [y + 1, 1] : [y, m + 1]);

export function projection(project: Project, today: IsoDate, monthsIn: number): Projection {
  const months = Math.min(Math.max(monthsIn, 1), MAX_MONTHS);
  const p = withDebits(project);
  const plans = p.debts.map((d) => [d, buildPlan(d, today)] as const);
  const payoffs = refinancePayoffs(p.debts);

  let [ly, lm] = [yearOf(today), monthOf(today)];
  for (let i = 1; i < months; i++) [ly, lm] = nextMonth(ly, lm);
  const [, horizonEnd] = monthBounds(ly, lm);
  const forecasts = forecast(project, today, Math.max(diffDays(horizonEnd, today), 1));

  const get = (m: Map<string, number>, k: string) => m.get(k) ?? 0;
  let [y, m] = [yearOf(today), monthOf(today)];
  const out: Projection["months"] = [];
  for (let i = 0; i < months; i++) {
    const [, end] = monthBounds(y, m);
    const income = new Map<string, number>();
    const costs = new Map<string, number>();
    const debt = new Map<string, number>();
    const saving = new Map<string, number>();
    for (const e of p.incomes) addTo(income, ownerKey(p, e.owner), monthlyAmount(e, y, m));
    for (const e of p.costs) addTo(costs, ownerKey(p, e.owner), monthlyAmount(e, y, m));
    for (const [d, plan] of plans) addTo(debt, ownerKey(p, d.owner), cashDueInMonth(plan, d.id, y, m, payoffs));
    for (const s of p.savings) addTo(saving, ownerKey(p, s.owner), monthlySaving(s, y, m));

    const jointNet = get(costs, JOINT) + get(debt, JOINT) + get(saving, JOINT) - get(income, JOINT);
    const personIncome = p.persons.reduce((a, x) => a + get(income, x.id), -0);
    const n = Math.max(p.persons.length, 1);
    const persons = p.persons.map((x) => {
      const inc = get(income, x.id);
      const share = personIncome > 0 ? inc / personIncome : 1 / n;
      const transfer = Math.max(round2(share * round2(jointNet)), 0);
      const rest = inc - get(costs, x.id) - get(debt, x.id) - get(saving, x.id) - transfer;
      return { id: x.id, name: x.name, rest: round2(rest) };
    });

    const debts = plans.map(([d, plan]) => ({
      id: d.id,
      remaining: d.purchaseDate && d.purchaseDate > end ? 0 : round2(plan.payments.filter((x) => !x.paid && x.date > end).reduce((a, x) => a + x.principal, -0)),
    }));
    const liquid = forecasts.filter((f) => isLiquid(accountKind(p, f.account)));
    const reserves = forecasts.filter((f) => !isLiquid(accountKind(p, f.account)));
    const atEnd = (f: Forecast) => {
      let v = f.points[0].balance;
      for (const pt of f.points) {
        if (pt.date > end) break;
        v = pt.balance;
      }
      return v;
    };
    out.push({
      month: ymOf(y, m),
      income: round2(sumSorted(income)),
      costs: round2(sumSorted(costs)),
      debtPayments: round2(sumSorted(debt)),
      savings: round2(sumSorted(saving)),
      rest: round2(sumSorted(income) - sumSorted(costs) - sumSorted(debt) - sumSorted(saving)),
      persons,
      accountBalance: liquid.length ? round2(liquid.reduce((a, f) => a + atEnd(f), -0)) : null,
      reserveBalance: reserves.length ? round2(reserves.reduce((a, f) => a + atEnd(f), -0)) : null,
      debtRemaining: round2(debts.reduce((a, d) => a + d.remaining, -0)),
      debts,
      savingsBalance: round2(p.savings.reduce((a, s) => a + balanceAt(s, end), -0)),
    });
    [y, m] = nextMonth(y, m);
  }

  const debts = plans.map(([d, plan]) => {
    const open = plan.payments.filter((x) => !x.paid);
    return {
      id: d.id,
      name: d.name,
      owner: ownerKey(p, d.owner),
      endDate: plan.endDate,
      remaining: round2(plan.remaining),
      remainingInterest: round2(open.reduce((a, x) => a + x.interest, -0)),
      monthlyRate: round2(open[0]?.amount ?? 0),
    };
  });
  const ends = debts.filter((d) => d.remaining > 0.005 && d.endDate).map((d) => d.endDate as IsoDate);
  return {
    months: out,
    debts,
    debtFreeOn: ends.length ? ends.reduce((a, b) => (b > a ? b : a)) : null,
    remainingInterest: round2(debts.reduce((a, d) => a + d.remainingInterest, -0)),
  };
}
