// Rescheduling calculator ("Umschuldung"): a new loan pays off selected debts on a payout date.
import { addMonths, day, month, year, ymOf, type IsoDate } from "./date";
import { buildPlan } from "./debt";
import { JOINT } from "./model";
import { addTo, powi, round2, sum } from "./num";
import type { Debt, DebtPlan, Project, RefinanceInput, RefinanceResult } from "./types";
import { getLang } from "./i18n";
import { dayMonthYear, msg } from "./messages";

/** Monthly rate of an annuity loan. */
export function annuity(principal: number, interestRate: number, months: number): number {
  if (months === 0) return principal;
  const r = interestRate / 100 / 12;
  if (Math.abs(r) < 1e-12) return round2(principal / months);
  return round2((principal * r) / (1 - powi(1 + r, -months)));
}

const monthKey = (d: IsoDate) => ymOf(year(d), month(d));
const deDate = (d: IsoDate) => `${String(day(d)).padStart(2, "0")}.${String(month(d)).padStart(2, "0")}.${year(d)}`;

function addPayments(map: Map<string, number>, plan: DebtPlan, from: IsoDate) {
  for (const p of plan.payments.filter((p) => p.date >= from)) addTo(map, monthKey(p.date), p.amount);
}
const sortedMap = (m: Map<string, number>) => new Map([...m].sort((a, b) => (a[0] < b[0] ? -1 : 1)));

export function refinance(p: Project, input: RefinanceInput, today: IsoDate): RefinanceResult {
  const payout = input.payoutDate;
  const warnings: string[] = [];
  const old: RefinanceResult["old"] = [];
  const oldByMonth = new Map<string, number>();
  let owner = input.owner ?? null;
  for (const d of p.debts.filter((d) => input.debts.includes(d.id))) {
    const plan = buildPlan(d, today);
    const before = plan.payments.filter((x) => x.date < payout);
    const after = plan.payments.filter((x) => x.date >= payout);
    const balance = before.length ? before[before.length - 1].balanceAfter : after.length ? after[0].balanceAfter + after[0].principal : 0;
    if (balance <= 0.005) warnings.push(msg(getLang(), "refi.paidOff", { name: d.name }));
    addPayments(oldByMonth, plan, payout);
    const contract = d.contract ?? null;
    const penalty = Math.max(input.penalties?.[d.id] ?? 0, 0);
    const penaltyNote = contract ? (contract.prepaymentPenalty ?? "").trim() : "";
    if (penalty === 0 && penaltyNote !== "")
      warnings.push(msg(getLang(), "refi.penaltyNote", { name: d.name, note: penaltyNote }));
    const until = contract?.fixedRateUntil ?? null;
    if (until && until > payout) warnings.push(msg(getLang(), "refi.fixedRate", { name: d.name, date: getLang() === "de" ? deDate(until) : dayMonthYear(until) }));
    owner ??= d.owner;
    old.push({
      id: d.id,
      name: d.name,
      balance: round2(Math.max(balance, 0)),
      penalty: round2(penalty),
      futurePayments: round2(sum(after.map((x) => x.amount))),
      futureInterest: round2(sum(after.map((x) => x.interest))),
      endDate: plan.endDate,
      penaltyNote,
      fixedRateUntil: until,
    });
  }

  const fee = Math.max(input.fee ?? 0, 0);
  const financed = input.feeFinanced ?? false;
  const principal = round2(sum(old.map((o) => o.balance + o.penalty)) + (financed ? fee : 0));
  const r = input.rate != null && input.rate > 0 ? input.rate : null;
  const n = input.months != null && input.months > 0 ? input.months : null;
  const rate = r ?? annuity(principal, input.interestRate, n ?? 60);
  const firstDue = input.firstDueDate ?? addMonths(payout, 1);
  const newDebt: Debt = {
    id: "",
    name: input.name ?? "Umschuldung",
    owner: owner ?? JOINT,
    account: null,
    provider: "Bank",
    kind: "loan",
    purchaseDate: payout,
    amount: principal,
    interestRate: input.interestRate,
    rate,
    count: 0,
    interval: "monthly",
    firstDueDate: firstDue,
    currentBalance: null,
    note: "",
    overrides: {},
    extraPayments: {},
    refinances: old.filter((o) => o.balance > 0.005).map((o) => o.id),
    documents: {},
    contract: null,
  } as Debt;
  const newPlan = buildPlan(newDebt, today);
  if (newPlan.warning) warnings.push(msg(getLang(), "refi.newLoan", { warning: newPlan.warning }));
  const newByMonth = new Map<string, number>();
  addPayments(newByMonth, newPlan, payout);

  const cashFee = financed ? 0 : fee;
  const oldTotal = round2(sum(old.map((o) => o.futurePayments)));
  const newPayments = round2(sum(newPlan.payments.map((x) => x.amount)));
  const newTotal = round2(newPayments + cashFee);
  const ob = sortedMap(oldByMonth);
  const nb = sortedMap(newByMonth);
  const keys = [...new Set([...ob.keys(), ...nb.keys()])].sort();
  const months = keys.map((m) => ({ month: m, old: round2(ob.get(m) ?? 0), new: round2(nb.get(m) ?? 0) }));
  let cumulative = -cashFee;
  let breakEven: string | null = null;
  for (const m of months) {
    cumulative += m.old - m.new;
    if (cumulative < -0.005) breakEven = null;
    else breakEven ??= m.month;
  }
  const firstFull = monthKey(firstDue);
  const at = (m: Map<string, number>) => round2(m.get(firstFull) ?? 0);
  return {
    old,
    newDebt,
    newPlanEnd: newPlan.endDate,
    newInterest: round2(newPlan.totalInterest),
    newPayments,
    cashFee: round2(cashFee),
    oldTotal,
    newTotal,
    saving: round2(oldTotal - newTotal),
    monthlyOld: at(ob),
    monthlyNew: at(nb),
    breakEven,
    months,
    warnings,
  };
}
