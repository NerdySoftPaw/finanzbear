// Savings accounts: balance projection, monthly saving amount and goals.
import { addDays, addMonths, diffDays, month as monthOf, year as yearOf, type IsoDate } from "./date";
import { monthlyFactor } from "./model";
import { round2 } from "./num";
import { monthBounds, occurrencesBetween } from "./schedule";
import type { GoalInfo, Savings } from "./types";

const txs = (s: Savings) =>
  Object.keys(s.transactions ?? {})
    .sort()
    .map((k) => s.transactions[k]);

/** Bookings of the saving rate within `from..=to`. */
export function rateBookings(s: Savings, from: IsoDate, to: IsoDate): IsoDate[] {
  if (s.rate <= 0 || to < from) return [];
  return occurrencesBetween(s.startDate, s.endDate, s.interval, from, to);
}

/** Walks the account from balanceDate to `to`: rate, transactions, monthly interest. */
function walk(s: Savings, to: IsoDate, stop: (d: IsoDate, balance: number) => boolean): number {
  const events: [IsoDate, number][] = rateBookings(s, s.balanceDate, to).map((d) => [d, s.rate]);
  for (const t of txs(s)) if (t.date >= s.balanceDate && t.date <= to) events.push([t.date, t.amount]);
  events.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const r = Math.max(s.interestRate ?? 0, 0) / 100 / 12;
  let balance = s.balance;
  let i = 0;
  let month = s.balanceDate;
  for (;;) {
    const [first, last] = monthBounds(yearOf(month), monthOf(month));
    const limit = last < to ? last : to;
    while (i < events.length && events[i][0] <= limit) {
      const [d, a] = events[i++];
      balance += a;
      if (stop(d, balance)) return balance;
    }
    if (last > to || (r === 0 && i >= events.length)) return balance;
    if (r > 0) {
      const days = diffDays(last, first) + 1;
      const share = month === s.balanceDate ? (diffDays(last, s.balanceDate) + 1) / days : 1;
      balance += Math.max(balance, 0) * r * share;
      if (stop(last, balance)) return balance;
    }
    month = addDays(last, 1);
  }
}

/** Balance at the end of `date` (known balance = morning of balanceDate). */
export function balanceAt(s: Savings, date: IsoDate): number {
  if (date < s.balanceDate) return round2(s.balance);
  return round2(walk(s, date, () => false));
}

/** Saving in a month: average rate (if it runs) plus deposits minus withdrawals. */
export function monthlySaving(s: Savings, y: number, m: number): number {
  const [first, last] = monthBounds(y, m);
  let rate = 0;
  if (s.rate > 0) {
    if (s.interval === "once") rate = s.startDate >= first && s.startDate <= last ? s.rate : 0;
    else if (s.startDate <= last && (!s.endDate || s.endDate >= first)) rate = s.rate * monthlyFactor(s.interval);
  }
  const tx = txs(s)
    .filter((t) => t.date >= first && t.date <= last)
    .reduce((a, t) => a + t.amount, -0);
  return round2(rate + tx);
}

/** Actual bookings (rate + transactions) per month of `year`. */
export function perMonth(s: Savings, y: number): number[] {
  const m = new Array<number>(12).fill(0);
  const [from] = monthBounds(y, 1);
  const [, to] = monthBounds(y, 12);
  for (const d of rateBookings(s, from, to)) m[monthOf(d) - 1] += s.rate;
  for (const t of txs(s)) if (yearOf(t.date) === y) m[monthOf(t.date) - 1] += t.amount;
  return m.map(round2);
}

function monthsUntil(today: IsoDate, date: IsoDate): number {
  if (date <= today) return 0;
  const months = (yearOf(date) - yearOf(today)) * 12 + monthOf(date) - monthOf(today);
  return Math.max(months, 1);
}

export function goalInfo(s: Savings, today: IsoDate): GoalInfo | null {
  const target = s.goalAmount != null && s.goalAmount > 0 ? s.goalAmount : null;
  if (target === null) return null;
  const now = balanceAt(s, today);
  const reached = now >= target;
  let reachedOn: IsoDate | null = null;
  if (reached) reachedOn = today;
  else {
    const horizon = addMonths(today, 600);
    walk(s, horizon, (d, b) => {
      const hit = d > today && b >= target - 0.005;
      if (hit) reachedOn = d;
      return hit;
    });
  }
  const neededPerMonth =
    s.goalDate && !reached ? (monthsUntil(today, s.goalDate) === 0 ? round2(target - now) : round2((target - now) / monthsUntil(today, s.goalDate))) : null;
  const onTrack = s.goalDate ? reached || (reachedOn !== null && reachedOn <= s.goalDate) : null;
  return {
    target: round2(target),
    progress: Math.min(Math.max(now / target, 0), 1),
    reached,
    reachedOn,
    goalDate: s.goalDate ?? null,
    neededPerMonth,
    onTrack,
  };
}
