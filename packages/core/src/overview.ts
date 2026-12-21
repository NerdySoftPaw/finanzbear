// Household overview: emergency fund ("Notgroschen"), subscriptions ("Abos"), net worth ("Vermögen").
import { ledger } from "./accounts";
import { actuals } from "./actuals";
import { compute } from "./compute";
import { status as contractStatus } from "./contract";
import { addMonths, diffDays, firstOfMonth, month as monthOf, subMonths, year as yearOf, ymOf, type IsoDate } from "./date";
import { buildPlan } from "./debt";
import { drifts } from "./health";
import { covers, monthlyFactor, ownerKey } from "./model";
import { round2, sum } from "./num";
import { projection } from "./projection";
import { balanceAt } from "./savings";
import { monthBounds } from "./schedule";
import type { EmergencyFund, NetWorthPoint, Project, Subscription } from "./types";

export const FUND_MONTHS = 3;

const isFundName = (name: string) => {
  const n = name.toLowerCase();
  return ["notgroschen", "notfall", "puffer", "notreserve", "emergency"].some((w) => n.includes(w));
};

export function emergencyFund(p: Project, today: IsoDate): EmergencyFund {
  const s = compute({ ...p, referenceMonth: today.slice(0, 7) }, today);
  const plannedMonthly = round2(s.totalCosts + s.totalDebt);
  const spent: number[] = [];
  let m = firstOfMonth(today);
  for (let i = 0; i < 3; i++) {
    m = subMonths(m, 1);
    const a = actuals(p, yearOf(m), monthOf(m), today);
    if (a.accountsWithData.length) spent.push(sum(a.rows.map((r) => r.actual)) + a.uncategorized);
  }
  const actualMonthly = spent.length ? round2(sum(spent) / spent.length) : null;
  const monthlyNeed = round2(Math.max(plannedMonthly, actualMonthly ?? 0));
  const target = round2(monthlyNeed * FUND_MONTHS);
  const fund = p.savings.find((x) => isFundName(x.name));
  const current = fund ? balanceAt(fund, today) : 0;
  const monthlyRate = fund ? (fund.interval === "once" ? 0 : fund.rate * monthlyFactor(fund.interval)) : 0;
  const reachedOn = current < target && monthlyRate > 0 ? addMonths(today, Math.ceil((target - current) / monthlyRate)) : null;
  return {
    monthlyNeed,
    plannedMonthly,
    actualMonthly,
    months: FUND_MONTHS,
    target,
    fund: fund?.id ?? null,
    fundName: fund?.name ?? "",
    current: round2(current),
    monthlyRate: round2(monthlyRate),
    reachedOn,
  };
}

const ABO_NAMES = [
  "netflix", "spotify", "disney", "prime", "apple", "icloud", "youtube", "google one", "adobe", "microsoft", "office 365", "xbox",
  "playstation", "nintendo", "world of warcraft", "wow", "chatgpt", "openai", "dazn", "sky", "audible", "fitness", "gym", "zeitung",
  "abo", "magenta",
];

export function isSubscription(name: string, category: string): boolean {
  const c = category.toLowerCase();
  if (["abo", "streaming", "software", "mitglied"].some((w) => c.includes(w))) return true;
  const n = name.toLowerCase();
  const tokens = n.split(/[^\p{Alphabetic}\p{N}]/u);
  return ABO_NAMES.some((w) => tokens.includes(w) || (w.includes(" ") && n.includes(w)));
}

export function subscriptions(p: Project, today: IsoDate): Subscription[] {
  const dr = drifts(p, today);
  return p.costs
    .filter((e) => e.interval !== "once" && (e.endDate == null || e.endDate >= today) && e.startDate <= today)
    .filter((e) => isSubscription(e.name, e.category ?? ""))
    .map((e) => {
      const prefix = `cost:${e.id}:`;
      const dates = p.bookings.filter((b) => covers(b).some((m) => m.startsWith(prefix))).map((b) => b.date);
      const lastBooking = dates.length ? dates.reduce((a, b) => (b >= a ? b : a)) : null;
      const periodDays = Math.trunc(365 / (monthlyFactor(e.interval) * 12));
      return {
        id: e.id,
        name: e.name,
        owner: ownerKey(p, e.owner),
        amount: round2(e.amount),
        interval: e.interval,
        yearly: round2(e.amount * monthlyFactor(e.interval) * 12),
        lastBooking,
        silent: lastBooking != null && diffDays(today, lastBooking) > 2 * periodDays + 5,
        noticeBy: e.contract ? contractStatus(e.contract, today, 0).noticeBy : null,
        bookedAverage: dr.find((d) => d.entity === e.id)?.average ?? null,
      };
    })
    .sort((a, b) => b.yearly - a.yearly);
}

/** Net worth at the end of the last `back` months, this month and the next `ahead` months. */
export function netWorth(p: Project, today: IsoDate, back: number, ahead: number): NetWorthPoint[] {
  const first = firstOfMonth(today);
  const start = subMonths(first, back);
  const lg = ledger(p, start, today, today);
  const plans = p.debts.map((d) => [d, buildPlan(d, today)] as const);
  const debtAt = (end: IsoDate) =>
    sum(plans.filter(([d]) => d.purchaseDate == null || d.purchaseDate <= end).map(([, pl]) => sum(pl.payments.filter((x) => x.date > end).map((x) => x.principal))));
  const known = lg.accounts.filter((a) => a.balance != null);
  const balanceOf = (end: IsoDate): number | null => {
    if (!known.length) return null;
    return sum(
      known.map((a) => {
        const rows = lg.rows.filter((r) => r.account === a.id && r.balance != null);
        const upto = rows.filter((r) => r.date <= end);
        if (upto.length) return upto[upto.length - 1].balance ?? 0;
        return rows.length ? (rows[0].balance ?? 0) - rows[0].amount : (a.balance ?? 0);
      }),
    );
  };
  const out: NetWorthPoint[] = [];
  for (let m = start; m <= first; m = addMonths(m, 1)) {
    const [, last] = monthBounds(yearOf(m), monthOf(m));
    const end = last < today ? last : today;
    const b = balanceOf(end);
    const accounts = b == null ? null : round2(b);
    const savings = round2(sum(p.savings.map((s) => balanceAt(s, end))));
    const debt = round2(debtAt(end));
    out.push({ month: ymOf(yearOf(m), monthOf(m)), accounts, savings, debt, net: round2((accounts ?? 0) + savings - debt), future: false });
  }
  if (ahead > 0) {
    for (const pm of projection(p, today, ahead + 1).months.slice(1)) {
      const accounts = pm.accountBalance == null && pm.reserveBalance == null ? null : round2((pm.accountBalance ?? 0) + (pm.reserveBalance ?? 0));
      out.push({ month: pm.month, accounts, savings: pm.savingsBalance, debt: pm.debtRemaining, net: round2((accounts ?? 0) + pm.savingsBalance - pm.debtRemaining), future: true });
    }
  }
  return out;
}

