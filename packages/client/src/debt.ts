import type { Debt, Payment, PaymentOverride } from "./types";
import { addDays, addMonths } from "./util";

/** Sets or merges the override of one payment; drops empty overrides. */
export function setOverride(debt: Debt, originalDate: string, patch: PaymentOverride): Debt {
  const merged: PaymentOverride = { ...debt.overrides[originalDate], ...patch };
  if (merged.newDate === originalDate) merged.newDate = null;
  const overrides = { ...debt.overrides };
  const empty = !merged.newDate && (merged.paid === null || merged.paid === undefined) && !merged.note;
  if (empty) delete overrides[originalDate];
  else overrides[originalDate] = merged;
  return { ...debt, overrides };
}

export type ShiftUnit = "days" | "months";

/** Shifts the payment at `fromIndex` and all following ones by `amount` days/months. */
export function shiftFollowing(debt: Debt, payments: Payment[], fromIndex: number, amount: number, unit: ShiftUnit): Debt {
  let next = debt;
  for (const p of payments.filter((x) => x.index >= fromIndex)) {
    const newDate = unit === "days" ? addDays(p.date, amount) : addMonths(p.date, amount);
    next = setOverride(next, p.originalDate, { newDate });
  }
  return next;
}

export function resetShifts(debt: Debt): Debt {
  let next = debt;
  for (const key of Object.keys(debt.overrides)) next = setOverride(next, key, { newDate: null });
  return next;
}
