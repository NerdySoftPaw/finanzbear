// Planning helpers shared by web and the native apps: defaults for new entries,
// "Kann ich mir das leisten?" and the reserve for rare payments.
import { JOINT, type Debt, type Projection, type ProjectionMonth, type Project, type Savings, type SavingsPace } from "./types";
import { addDays, addMonths, newId, nextOccurrence, todayIso } from "./util";
import { m } from "./messages";

/** A new debt with the dialog's defaults (PayPal, 3 instalments, first one in 30 days). */
export function newDebt(project: Project, owner?: string | null, today = todayIso()): Debt {
  return {
    id: newId(),
    name: "",
    owner: owner ?? project.persons[0]?.id ?? JOINT,
    provider: "PayPal",
    kind: "installments",
    purchaseDate: today,
    amount: 0,
    interestRate: 0,
    rate: 0,
    count: 3,
    interval: "monthly",
    firstDueDate: addDays(today, 30),
    currentBalance: null,
    note: "",
    overrides: {},
  };
}

function nextMonthFirst(iso: string) {
  const [y, m] = iso.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

/** A new savings account; the saving rate starts on the next first of a month (or today
 * if that is the 1st). */
export function newSavings(project: Project, owner?: string | null, today = todayIso()): Savings {
  return {
    id: newId(),
    name: "",
    owner: owner ?? project.persons[0]?.id ?? JOINT,
    balance: 0,
    balanceDate: today,
    rate: 0,
    interval: "monthly",
    startDate: today.endsWith("-01") ? today : nextMonthFirst(today),
    endDate: null,
    interestRate: 0,
    goalAmount: null,
    goalDate: null,
    note: "",
    transactions: {},
  };
}

// ---------- "Kann ich mir das leisten?" ----------

/** Monthly rate of an annuity (0 % → amount / count). */
export function rateOf(amount: number, count: number, interest: number): number {
  const r = interest / 100 / 12;
  if (count <= 0) return amount;
  if (r <= 0) return Math.round((amount / count) * 100) / 100;
  return Math.round(((amount * r) / (1 - (1 + r) ** -count)) * 100) / 100;
}

export interface AffordInput {
  name: string;
  /** Price. */
  amount: number | null;
  /** Number of instalments (1 = paid at once). */
  count: number | null;
  /** Interest % p. a. */
  interest: number | null;
  /** First instalment (or payment date). */
  first: string;
  owner: string;
  /** Keeps the id stable while the form is edited. */
  id?: string | null;
}

/** The planned purchase as a debt, or null while price or count are missing. */
export function affordDebt(project: Project, input: AffordInput, today = todayIso()): Debt | null {
  const { amount, count } = input;
  if (!amount || amount <= 0 || !count || count < 1) return null;
  const base = newDebt(project, input.owner, today);
  const interest = input.interest ?? 0;
  const loan = interest > 0;
  return {
    ...base,
    id: input.id || base.id,
    name: input.name.trim() || m("planning.defaultName"),
    kind: count === 1 ? "once" : loan ? "loan" : "installments",
    amount,
    count,
    interestRate: loan ? interest : 0,
    rate: count === 1 ? 0 : rateOf(amount, count, interest),
    firstDueDate: input.first,
    purchaseDate: today,
  };
}

export interface AffordVerdict {
  /** First month whose rest turns negative because of the purchase. */
  negRest: ProjectionMonth | null;
  /** Lowest forecast account balance with / without the purchase. */
  low: ProjectionMonth | null;
  baseLow: ProjectionMonth | null;
  /** The balance forecast is negative even without the purchase. */
  alreadyNegative: boolean;
  /** Instalment (or the one payment). */
  monthly: number;
  /** Smallest monthly rest while paying. */
  restAfter: number;
  tone: "pos" | "warn" | "neg";
  /** Months the debt-free date moves back. */
  later: number;
}

const monthIndex = (s: string) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7));

/** Verdict of a purchase: forecast without (`base`) and with it (`withIt`). */
export function affordVerdict(base: Projection, withIt: Projection, debt: Debt): AffordVerdict {
  const count = debt.count || 1;
  // Only what the purchase changes counts: months that were fine without it.
  const negRest = withIt.months.find((m, i) => m.rest < 0 && (base.months[i]?.rest ?? 0) >= 0) ?? null;
  const lowest = (ms: ProjectionMonth[]) => {
    const b = ms.filter((m) => m.accountBalance !== null);
    return b.length ? b.reduce((a, m) => (m.accountBalance! < a.accountBalance! ? m : a)) : null;
  };
  const low = lowest(withIt.months);
  const baseLow = lowest(base.months);
  const alreadyNegative = !!baseLow && baseLow.accountBalance! < 0;
  const newNegative = !!low && low.accountBalance! < 0 && !alreadyNegative;
  const monthly = debt.kind === "once" ? debt.amount : debt.rate;
  const span = withIt.months.slice(0, Math.min(withIt.months.length, count + 1)).map((m) => m.rest);
  const restAfter = span.length ? Math.min(...span) : 0;
  const tone = negRest || newNegative ? "neg" : restAfter < 200 || (low && !alreadyNegative && low.accountBalance! < 500) ? "warn" : "pos";
  const later = base.debtFreeOn && withIt.debtFreeOn ? monthIndex(withIt.debtFreeOn) - monthIndex(base.debtFreeOn) : 0;
  return { negRest, low, baseLow, alreadyNegative, monthly, restAfter, tone, later };
}

// ---------- reserve for rare payments ----------

const RARE: Record<string, number> = { bimonthly: 2, quarterly: 3, halfyearly: 6, yearly: 12 };

export interface ReserveItem {
  id: string;
  name: string;
  amount: number;
  /** Next payment date. */
  next: string;
  /** What to put aside per month. */
  monthly: number;
  /** What should be saved by now (share of the period already gone). */
  due: number;
}

export interface ReservePlan {
  /** Rare (bimonthly … yearly) running costs, next one first. */
  items: ReserveItem[];
  /** Monthly amount to put aside (rounded up). */
  monthly: number;
  /** What the reserve should hold now (rounded). */
  needed: number;
  /** The savings account named "…Rücklage…", if any, and its balance now. */
  reserve: { id: string; name: string } | null;
  reserveBalance: number | null;
  /** Rate for a new reserve account (monthly rounded up to 5 €). */
  suggestedRate: number;
  /** Savings goals reached later at the pace of the last months than planned. */
  slower: SavingsPace[];
}

/** Rare large payments (quarterly … yearly): what to put aside per month, whether the
 * reserve covers it, and savings goals at the pace of the last months. */
export function reservePlan(
  project: Project,
  summary: { savings: { id: string; balanceNow: number }[] },
  pace: SavingsPace[],
  today = todayIso(),
): ReservePlan {
  const items = project.costs
    .filter((c) => RARE[c.interval] && (!c.endDate || c.endDate >= today))
    .map((c) => {
      const months = RARE[c.interval];
      const next = nextOccurrence(c.startDate, c.interval, today);
      // Share of the period already gone since the last payment → what should be saved by now.
      const last = addMonths(next, -months);
      const gone = Math.min(1, Math.max(0, (Date.parse(today) - Date.parse(last)) / (Date.parse(next) - Date.parse(last))));
      return { id: c.id, name: c.name, amount: c.amount, next, monthly: c.amount / months, due: c.amount * gone };
    })
    .sort((a, b) => a.next.localeCompare(b.next));
  const slower = pace.filter((p) => p.reachedOnPlan && (!p.reachedOnPace || p.reachedOnPace.slice(0, 7) !== p.reachedOnPlan.slice(0, 7)));
  const monthly = Math.ceil(items.reduce((s, i) => s + i.monthly, 0));
  const needed = Math.round(items.reduce((s, i) => s + i.due, 0));
  const r = project.savings.find((s) => /rücklage|reserve/i.test(s.name));
  const reserveBalance = r ? (summary.savings.find((s) => s.id === r.id)?.balanceNow ?? 0) : null;
  return {
    items,
    monthly,
    needed,
    reserve: r ? { id: r.id, name: r.name } : null,
    reserveBalance,
    suggestedRate: Math.ceil(monthly / 5) * 5,
    slower,
  };
}

// ---------- forecast comparison ----------

export interface ForecastStats {
  /** Average monthly rest of the plan, and the difference to the base. */
  restAvg: number;
  restDelta: number | null;
  /** Months the plan is debt-free earlier (+) or later (−) than the base. */
  freeDelta: number | null;
  /** Interest the plan saves (+) compared with the base. */
  interestDelta: number | null;
  /** Difference of the last month's account balance. */
  balanceDelta: number | null;
  firstNegative: ProjectionMonth | null;
  hasBalance: boolean;
  hasDebt: boolean;
  hasSavings: boolean;
  /** Index of the first month whose rest differs from the base (≥ 0,50 €). */
  firstDiff: number | null;
}

const avg = (ms: ProjectionMonth[], f: (m: ProjectionMonth) => number) => (ms.length ? ms.reduce((s, m) => s + f(m), 0) / ms.length : 0);

/** Key figures of a forecast, compared with a base forecast (real plan or other scenario). */
export function forecastStats(plan: Projection, base: Projection | null): ForecastStats {
  const restAvg = avg(plan.months, (m) => m.rest);
  const lastPlan = plan.months[plan.months.length - 1];
  const lastBase = base?.months[base.months.length - 1];
  const firstDiff = base ? plan.months.findIndex((m, i) => i < base.months.length && Math.abs(m.rest - base.months[i].rest) >= 0.5) : -1;
  return {
    restAvg,
    restDelta: base ? restAvg - avg(base.months, (m) => m.rest) : null,
    freeDelta: base && plan.debtFreeOn && base.debtFreeOn ? monthIndex(base.debtFreeOn) - monthIndex(plan.debtFreeOn) : null,
    interestDelta: base ? base.remainingInterest - plan.remainingInterest : null,
    balanceDelta:
      lastPlan && lastBase && lastPlan.accountBalance !== null && lastBase.accountBalance !== null ? lastPlan.accountBalance - lastBase.accountBalance : null,
    firstNegative: plan.months.find((m) => m.rest < 0) ?? null,
    hasBalance: plan.months.some((m) => m.accountBalance !== null),
    hasDebt: plan.months.some((m) => m.debtRemaining > 0) || !!base?.months.some((m) => m.debtRemaining > 0),
    hasSavings: plan.months.some((m) => m.savingsBalance !== 0) || !!base?.months.some((m) => m.savingsBalance !== 0),
    firstDiff: firstDiff >= 0 ? firstDiff : null,
  };
}
