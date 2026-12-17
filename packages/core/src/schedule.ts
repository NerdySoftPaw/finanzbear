// Booking dates of recurring entries.
import { addDays, addMonths, date, daysInMonth, month as monthOf, type IsoDate } from "./date";
import { monthlyFactor } from "./model";
import type { Entry, Interval } from "./types";

/** The k-th booking date from `start`; monthly intervals keep the day (or the month end). */
export function occurrence(start: IsoDate, interval: Interval, k: number): IsoDate | null {
  switch (interval) {
    case "once":
      return k === 0 ? start : null;
    case "weekly":
      return addDays(start, 7 * k);
    case "biweekly":
      return addDays(start, 14 * k);
    case "monthly":
      return addMonths(start, k);
    case "bimonthly":
      return addMonths(start, 2 * k);
    case "quarterly":
      return addMonths(start, 3 * k);
    case "halfyearly":
      return addMonths(start, 6 * k);
    case "yearly":
      return addMonths(start, 12 * k);
  }
}

/** All booking dates within `from..=to`. */
export function occurrencesBetween(start: IsoDate, end: IsoDate | null | undefined, interval: Interval, from: IsoDate, to: IsoDate): IsoDate[] {
  const last = end && end < to ? end : to;
  const out: IsoDate[] = [];
  for (let k = 0; k < 100_000; k++) {
    const d = occurrence(start, interval, k);
    if (!d || d > last) break;
    if (d >= from) out.push(d);
  }
  return out;
}

export function monthBounds(y: number, m: number): [IsoDate, IsoDate] {
  return [date(y, m, 1), date(y, m, daysInMonth(y, m))];
}

/** "YYYY-MM" → [year, month]. */
export function parseMonth(s: string): [number, number] | null {
  const i = s.indexOf("-");
  if (i < 0) return null;
  const ys = s.slice(0, i);
  const ms = s.slice(i + 1);
  if (!/^[+-]?\d+$/.test(ys) || !/^\+?\d+$/.test(ms)) return null;
  const y = Number(ys);
  const m = Number(ms);
  return m >= 1 && m <= 12 ? [y, m] : null;
}

export function isActiveInMonth(e: Entry, y: number, m: number): boolean {
  const [first, last] = monthBounds(y, m);
  if (e.interval === "once") return e.startDate >= first && e.startDate <= last;
  return e.startDate <= last && (!e.endDate || e.endDate >= first);
}

export const monthlyAmount = (e: Entry, y: number, m: number): number => (isActiveInMonth(e, y, m) ? e.amount * monthlyFactor(e.interval) : 0);

/** Actual bookings per month (Jan..Dec) of `year`. */
export function bookingsPerMonth(e: Entry, y: number): number[] {
  const months = new Array<number>(12).fill(0);
  const [from] = monthBounds(y, 1);
  const [, to] = monthBounds(y, 12);
  for (const d of occurrencesBetween(e.startDate, e.endDate, e.interval, from, to)) months[monthOf(d) - 1] += e.amount;
  return months;
}
