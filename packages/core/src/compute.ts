// The monthly summary: who pays what, what is left, debts, savings, budgets.
import * as contract from "./contract";
import { day, month as monthOf, year as yearOf, ymOf, type IsoDate } from "./date";
import { buildPlan, cashDueInMonth, duePerMonth, refinancePayoffs } from "./debt";
import { status as fuelStatus, withDebits } from "./fuel";
import { ledger } from "./ledger";
import { DEBT_KIND_LABEL, JOINT, JOINT_NAME, monthlyFactor, ownerKey, ownerName } from "./model";
import { addTo, round2, sumSorted } from "./num";
import { monthStatus } from "./reconcile";
import { balanceAt, goalInfo, monthlySaving, perMonth } from "./savings";
import { bookingsPerMonth, monthBounds, monthlyAmount, parseMonth } from "./schedule";
import type { Amount, BudgetStatus, ContractStatus, DebtSummary, PersonSummary, PlanRow, Project, SavingsSummary, Summary } from "./types";
import { getLang } from "./i18n";
import { dayMonthYear, money, msg } from "./messages";

const OUTLOOK_MONTHS = 24;
const MAX_CARRY_MONTHS = 60;

const nextMonth = (y: number, m: number): [number, number] => (m === 12 ? [y + 1, 1] : [y, m + 1]);
export const fmtDe = (d: IsoDate) => `${String(day(d)).padStart(2, "0")}.${String(monthOf(d)).padStart(2, "0")}.${yearOf(d)}`;

function outlook(p: Project, debts: DebtSummary[], today: IsoDate) {
  let [y, m] = [yearOf(today), monthOf(today)];
  const out = [];
  for (let i = 0; i < OUTLOOK_MONTHS; i++) {
    const [, end] = monthBounds(y, m);
    const savings = p.savings.reduce((a, s) => a + balanceAt(s, end), -0);
    let debt = -0;
    for (const d of debts) for (const pay of d.plan.payments) if (!pay.paid && pay.date > end) debt += pay.principal;
    out.push({ month: ymOf(y, m), savings: round2(savings), debt: round2(debt) });
    [y, m] = nextMonth(y, m);
  }
  return out;
}

/** Difference still owed by `person` from months before ry-rm (month by month). */
function carryIn(p: Project, today: IsoDate, person: string, ry: number, rm: number): number {
  const records = p.transfers.filter((t) => t.person === person);
  const months = records.map((t) => parseMonth(t.month)).filter((x): x is [number, number] => x !== null);
  if (months.length === 0) return 0;
  let [y, m] = months.reduce((a, b) => (b[0] < a[0] || (b[0] === a[0] && b[1] < a[1]) ? b : a));
  const base: Project = { ...p, transfers: [] };
  let carry = 0;
  for (let i = 0; i < MAX_CARRY_MONTHS; i++) {
    if (y > ry || (y === ry && m >= rm)) break;
    const key = ymOf(y, m);
    const t = records.find((r) => r.month === key);
    if (t) {
      const expected = compute({ ...base, referenceMonth: key }, today).persons.find((x) => x.id === person)?.transfer ?? 0;
      carry = round2(expected + carry - t.amount);
    } else carry = 0;
    [y, m] = nextMonth(y, m);
  }
  return carry;
}

function contractStatus(p: Project, today: IsoDate): Record<string, ContractStatus> {
  const items: [string, typeof p.costs[number]["contract"], number][] = [
    ...[...p.costs, ...p.incomes].map((e) => [e.id, e.contract, 0] as [string, typeof e.contract, number]),
    ...p.debts.map((d) => [d.id, d.contract, d.amount] as [string, typeof d.contract, number]),
    ...p.savings.map((s) => [s.id, s.contract, 0] as [string, typeof s.contract, number]),
  ];
  const out: Record<string, ContractStatus> = {};
  for (const [id, c, base] of items) if (c) out[id] = contract.status(c, today, base);
  return Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]]));
}

export function compute(input: Project, today: IsoDate): Summary {
  const p = withDebits(input);
  const [ry, rm] = parseMonth(p.referenceMonth) ?? [yearOf(today), monthOf(today)];
  const warnings: string[] = [];
  const entryMonthly: Record<string, number> = {};
  const income = new Map<string, number>();
  const costs = new Map<string, number>();
  const debtDue = new Map<string, number>();
  const debtLeft = new Map<string, number>();
  const categories = new Map<string, number>();
  const byProvider = new Map<string, number>();

  for (const e of p.incomes) {
    const m = monthlyAmount(e, ry, rm);
    entryMonthly[e.id] = round2(m);
    addTo(income, ownerKey(p, e.owner), m);
  }
  for (const e of p.costs) {
    const m = monthlyAmount(e, ry, rm);
    entryMonthly[e.id] = round2(m);
    addTo(costs, ownerKey(p, e.owner), m);
    const cat = e.category.trim() === "" ? "Sonstiges" : e.category.trim();
    addTo(categories, cat, m);
  }

  const debts: DebtSummary[] = [];
  const payoffs = refinancePayoffs(p.debts);
  for (const d of p.debts) {
    const plan = buildPlan(d, today);
    if (plan.warning) warnings.push(msg(getLang(), "warn.debt", { name: d.name, warning: plan.warning }));
    for (const [y, s, limit] of contract.extraOverAllowance(d))
      warnings.push(msg(getLang(), "warn.extraOverAllowance", { name: d.name, year: y, amount: money(s), limit: money(limit) }));
    const key = ownerKey(p, d.owner);
    const due = cashDueInMonth(plan, d.id, ry, rm, payoffs);
    addTo(debtDue, key, due);
    addTo(debtLeft, key, plan.remaining);
    const provider = d.provider.trim() === "" ? "Sonstiges" : d.provider.trim();
    addTo(byProvider, provider, plan.remaining);
    debts.push({ id: d.id, name: d.name, owner: key, ownerName: ownerName(p, d.owner), provider, kindLabel: DEBT_KIND_LABEL[d.kind], refMonthPayment: due, plan });
  }

  const saving = new Map<string, number>();
  const saved = new Map<string, number>();
  const [, yearEnd] = monthBounds(p.year, 12);
  const savings: SavingsSummary[] = p.savings.map((s) => {
    const key = ownerKey(p, s.owner);
    const inMonth = monthlySaving(s, ry, rm);
    const now = balanceAt(s, today);
    addTo(saving, key, inMonth);
    addTo(saved, key, now);
    const goal = goalInfo(s, today);
    if (goal && goal.onTrack === false && goal.neededPerMonth !== null && goal.goalDate)
      warnings.push(msg(getLang(), "warn.goalOffTrack", { name: s.name, date: getLang() === "de" ? fmtDe(goal.goalDate) : dayMonthYear(goal.goalDate), amount: money(goal.neededPerMonth) }));
    return {
      id: s.id,
      name: s.name,
      owner: key,
      ownerName: ownerName(p, s.owner),
      balanceNow: now,
      balanceYearEnd: balanceAt(s, yearEnd),
      refMonthSaving: inMonth,
      monthlyRate: round2(s.interval === "once" ? 0 : s.rate * monthlyFactor(s.interval)),
      goal,
    };
  });
  const savingsTotal = sumSorted(saving);

  const catKeys = () => [...categories.keys()].sort();
  const budgets: BudgetStatus[] = p.budgets.map((b) => {
    const want = b.category.trim().toLowerCase();
    let spent = -0;
    for (const c of catKeys()) if (c.toLowerCase() === want) spent += categories.get(c)!;
    if (spent > b.amount + 0.005) warnings.push(msg(getLang(), "warn.budgetOver", { category: b.category, spent: money(spent), budget: money(b.amount) }));
    return { id: b.id, category: b.category, budget: round2(b.amount), spent: round2(spent), remaining: round2(b.amount - spent), ratio: b.amount > 0 ? spent / b.amount : 0 };
  });

  const debtTotal = sumSorted(debtDue);
  if (debtTotal > 0) categories.set("Kredite & Raten", debtTotal);

  const get = (m: Map<string, number>, k: string) => m.get(k) ?? 0;
  const joint = {
    costs: round2(get(costs, JOINT)),
    income: round2(get(income, JOINT)),
    debt: round2(get(debtDue, JOINT)),
    savings: round2(get(saving, JOINT)),
    net: round2(get(costs, JOINT) + get(debtDue, JOINT) + get(saving, JOINT) - get(income, JOINT)),
    debtRemaining: round2(get(debtLeft, JOINT)),
    savingsBalance: round2(get(saved, JOINT)),
  };

  const personIncome = p.persons.reduce((a, x) => a + get(income, x.id), -0);
  const n = Math.max(p.persons.length, 1);
  if (personIncome <= 0 && p.persons.length > 0) warnings.push(msg(getLang(), "warn.noIncome"));
  const refKey = ymOf(ry, rm);
  const persons: PersonSummary[] = p.persons.map((x) => {
    const inc = get(income, x.id);
    const share = personIncome > 0 ? inc / personIncome : 1 / n;
    const transfer = round2(share * joint.net);
    const carryOver = carryIn(p, today, x.id, ry, rm);
    const transferDue = round2(Math.max(transfer + carryOver, 0));
    const t = p.transfers.find((r) => r.person === x.id && r.month === refKey);
    const ownCosts = get(costs, x.id);
    const ownDebt = get(debtDue, x.id);
    const ownSavings = get(saving, x.id);
    return {
      id: x.id,
      name: x.name,
      income: round2(inc),
      ownCosts: round2(ownCosts),
      ownDebt: round2(ownDebt),
      ownSavings: round2(ownSavings),
      share,
      transfer,
      carryOver,
      transferDue,
      transferDone: t ? { amount: round2(t.amount), date: t.date, note: t.note, difference: round2(transferDue - t.amount), auto: !!t.auto } : null,
      rest: round2(inc - ownCosts - ownDebt - ownSavings - transferDue),
      debtRemaining: round2(get(debtLeft, x.id)),
      savingsBalance: round2(get(saved, x.id)),
    };
  });
  for (const x of persons.filter((q) => q.rest < 0)) warnings.push(msg(getLang(), "warn.personShort", { name: x.name, amount: money(-x.rest) }));

  const totalIncome = sumSorted(income);
  const totalCosts = sumSorted(costs);
  const owners: [string, string][] = [...p.persons.map((x) => [x.id, x.name] as [string, string]), [JOINT, getLang() === "de" ? JOINT_NAME : msg(getLang(), "joint")]];
  const debtByOwner: Amount[] = owners.map(([id, name]) => ({ label: name, amount: round2(get(debtLeft, id)) }));
  const savingsByOwner: Amount[] = owners.map(([id, name]) => ({ label: name, amount: round2(get(saved, id)) }));

  const ownerRank = (k: string) => {
    const i = owners.findIndex(([id]) => id === k);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const year = p.year;
  const row = (label: string, kind: string, owner: string, months: number[]): PlanRow => ({
    label,
    kind: kind as PlanRow["kind"],
    owner: ownerKey(p, owner),
    ownerName: ownerName(p, owner),
    total: round2(months.reduce((a, b) => a + b, -0)),
    months: months.map(round2),
  });
  const planRows: PlanRow[] = [];
  for (const e of p.incomes) planRows.push(row(e.name, "income", e.owner, bookingsPerMonth(e, year)));
  for (const e of p.costs) planRows.push(row(e.name, "cost", e.owner, bookingsPerMonth(e, year)));
  p.debts.forEach((d, i) => planRows.push(row(`${d.name} (${debts[i].provider})`, "debt", d.owner, duePerMonth(debts[i].plan, year))));
  for (const s of p.savings) planRows.push(row(`${s.name} (Sparen)`, "saving", s.owner, perMonth(s, year)));
  const kindRank = (k: string) => (k === "income" ? 0 : k === "cost" ? 1 : k === "debt" ? 2 : 3);
  planRows.sort((a, b) => ownerRank(a.owner) - ownerRank(b.owner) || kindRank(a.kind) - kindRank(b.kind));

  const ends = debts.map((d) => d.plan.payments.filter((x) => !x.paid).map((x) => x.date)).filter((l) => l.length).map((l) => l.reduce((a, b) => (b > a ? b : a)));
  const debtFreeOn = ends.length ? ends.reduce((a, b) => (b > a ? b : a)) : null;
  const [fuelCards, vehicles] = fuelStatus(p, today);
  return {
    refYear: ry,
    refMonth: rm,
    planYear: year,
    persons,
    joint,
    totalIncome: round2(totalIncome),
    totalCosts: round2(totalCosts),
    totalDebt: round2(debtTotal),
    totalSavings: round2(savingsTotal),
    balance: round2(totalIncome - totalCosts - debtTotal - savingsTotal),
    categories: catKeys()
      .map((label) => ({ label, amount: round2(categories.get(label)!) }))
      .filter((a) => a.amount !== 0),
    debts,
    debtByOwner,
    debtByProvider: [...byProvider.keys()].sort().map((label) => ({ label, amount: round2(byProvider.get(label)!) })),
    outlook: outlook(p, debts, today),
    debtFreeOn,
    savings,
    budgets,
    ledger: ledger(p),
    contracts: contractStatus(p, today),
    reconcile: monthStatus(p, ry, rm),
    fuelCards,
    vehicles,
    savingsByOwner,
    planRows,
    entryMonthly: Object.fromEntries(Object.keys(entryMonthly).sort().map((k) => [k, entryMonthly[k]])),
    warnings,
  };
}
