// Contract terms: notice deadlines, fixed-rate end, free extra repayments.
import { addDays, addMonths, subMonths, year, type IsoDate } from "./date";
import { buildPlan } from "./debt";
import { round2 } from "./num";
import type { Contract, ContractStatus, Debt } from "./types";

/** Last day to give notice for the contract end `end`. */
export function noticeDeadline(c: Contract, end: IsoDate): IsoDate | null {
  const n = c.noticeValue;
  if (n == null) return null;
  switch (c.noticeUnit) {
    case "days":
      return addDays(end, -n);
    case "weeks":
      return addDays(end, -7 * n);
    default:
      return subMonths(end, n);
  }
}

/** Next contract end on or after `today` (rolled forward by automatic renewal). */
export function nextEnd(c: Contract, today: IsoDate): IsoDate | null {
  let end = c.endDate ?? (c.startDate && c.minTermMonths != null ? addMonths(c.startDate, c.minTermMonths) : null);
  if (!end) return null;
  const r = c.renewalMonths;
  if (r != null && r > 0) while ((noticeDeadline(c, end) ?? end) < today) end = addMonths(end, r);
  return end >= today ? end : null;
}

function allowance(c: Contract, base: number): number | null {
  const p = c.extraFreePercent;
  const a = c.extraFreeAmount;
  if (p != null && p > 0 && base > 0) return round2((base * p) / 100);
  if (a != null && a > 0) return round2(a);
  return null;
}

export function status(c: Contract, today: IsoDate, baseAmount: number): ContractStatus {
  const end = nextEnd(c, today);
  const by = end ? noticeDeadline(c, end) : null;
  return {
    nextEnd: end,
    noticeBy: by && by >= today ? by : null,
    fixedRateUntil: c.fixedRateUntil ?? null,
    extraAllowance: allowance(c, baseAmount),
  };
}

/** Years whose extra repayments exceed the free allowance: [year, sum, allowance]. */
export function extraOverAllowance(debt: Debt): [number, number, number][] {
  const limit = debt.contract ? allowance(debt.contract, debt.amount) : null;
  if (limit === null) return [];
  const perYear = new Map<number, number>();
  for (const p of buildPlan(debt, debt.firstDueDate).payments.filter((x) => x.extra)) perYear.set(year(p.date), (perYear.get(year(p.date)) ?? 0) + p.amount);
  return [...perYear.entries()]
    .sort((a, b) => a[0] - b[0])
    .filter(([, s]) => s > limit + 0.005)
    .map(([y, s]) => [y, round2(s), limit]);
}
