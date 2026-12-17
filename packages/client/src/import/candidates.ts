// Booking ↔ planned payment: which bookings could be a planned payment ("Taler ordnet zu")
// and which planned payments a booking could be (booking dialog).
import { expectedPayments } from "../core";
import type { Booking, Expected, Project } from "../types";
import { addDays } from "../util";
import type { Transaction } from "./csv";
import { identifies, learnedPayees } from "./reconcile";
import { isReturnPair } from "./returns";

const DAY = 86_400_000;

/** Bookings that could be this payment: same account and direction, amount within
 * ±30 % (at least 5 €), date within ±12 days – or the same payee / creditor. */
export function candidatesFor(e: Expected, bookings: Booking[], learned: Map<string, string> = new Map()): Booking[] {
  const due = Date.parse(e.date);
  return bookings.filter((b) => {
    if ((e.kind === "income") !== b.amount > 0) return false;
    const days = Math.abs(Date.parse(b.date) - due);
    const similar = b.account === e.account && Math.abs(Math.abs(b.amount) - e.amount) <= Math.max(e.amount * 0.3, 5) && days <= 12 * DAY;
    // Same payee / creditor: any amount (annual statement, back-payment …) and any account
    // (an instalment paid from another account), a bit more date slack.
    const same = days <= 20 * DAY && identifies(e, { date: b.date, amount: b.amount, payee: b.payee, purpose: b.purpose }, learned);
    return similar || same;
  });
}

/** All other bookings of the account in the same direction within ±45 days, best fit first. */
export function widerFor(e: Expected, bookings: Booking[], exclude: Booking[]): Booking[] {
  const due = Date.parse(e.date);
  const skip = new Set(exclude.map((b) => b.id));
  const fit = (b: Booking) => Math.abs(Math.abs(b.amount) - e.amount) / Math.max(e.amount, 1) + Math.abs(Date.parse(b.date) - due) / (45 * DAY);
  return bookings
    .filter((b) => !skip.has(b.id) && b.account === e.account && (e.kind === "income") === b.amount > 0 && Math.abs(Date.parse(b.date) - due) <= 45 * DAY)
    .sort((a, b) => fit(a) - fit(b))
    .slice(0, 40);
}

/** Unmatched bookings that are worth asking about (newest first). */
export function openBookings(project: Project, from: string, to: string, account: string | null): Booking[] {
  return project.bookings
    .filter((b) => b.source !== "manual" && !b.matched && b.date >= from && b.date <= to && (!account || b.account === account))
    .sort((a, b) => b.date.localeCompare(a.date));
}

export interface PlanOptions {
  /** Same payee / creditor, or similar amount (±30 %, at least 5 €) and date (±12 days). */
  fitting: Expected[];
  /** Everything else in the same direction within ±45 days. */
  other: Expected[];
}

/** Which planned payment a booking (`amount` signed) could be: fitting ones first, then
 * everything ±45 days, each by date. */
export function planOptions(project: Project, tx: Transaction): PlanOptions {
  const learned = learnedPayees(project.matches);
  const all = expectedPayments(project, addDays(tx.date, -45), addDays(tx.date, 45))
    .filter((e) => (e.kind === "income") === tx.amount > 0)
    .sort((x, y) => x.date.localeCompare(y.date) || x.name.localeCompare(y.name));
  const fits = (e: Expected) =>
    identifies(e, tx, learned) ||
    (Math.abs(Math.abs(tx.amount) - e.amount) <= Math.max(e.amount * 0.3, 5) && Math.abs(Date.parse(e.date) - Date.parse(tx.date)) <= 12 * DAY);
  return { fitting: all.filter(fits), other: all.filter((e) => !fits(e)) };
}

const planKey = (e: Expected) => `${e.kind}:${e.entity}:${e.due}`;

export interface TalerRow {
  e: Expected;
  /** Fitting open bookings (similar amount and date, or the same payee). */
  c: Booking[];
  /** Other open bookings of the account within ±45 days. */
  more: Booking[];
  /** Fitting bookings already matched to another payment (choosing one moves it here). */
  taken: Booking[];
}

export interface TalerSetup {
  /** Open planned payments around the bookings' period. */
  payments: Expected[];
  /** Payments with something to choose from – those with fitting bookings first. */
  rows: TalerRow[];
  /** Recurring payments without any open booking. */
  without: Expected[];
  /** What goes to Taler: payments with fitting bookings (at most 200) … */
  ask: { e: Expected; c: Booking[] }[];
  /** … and those bookings (at most 250). */
  sent: Booking[];
}

/** "Taler, ordne zu" for the given (open) bookings: the planned payments in their period
 * and the bookings that could be each of them. */
export function talerSetup(project: Project, bookings: Booking[]): TalerSetup {
  if (bookings.length === 0) return { payments: [], rows: [], without: [], ask: [], sent: [] };
  const dates = bookings.map((b) => b.date).sort();
  const accounts = new Set(bookings.map((b) => b.account));
  const done = new Set([...project.matches.map((m) => m.id), ...project.bookings.flatMap((b) => (b.matched ? [b.matched] : []))]);
  const learned = learnedPayees(project.matches);
  // All open bookings (every account, every month) – instalments are often paid from
  // another account than planned, or debited in the neighbouring month.
  const allOpen = openBookings(project, "0000-01-01", "9999-12-31", null);
  const payments = expectedPayments(project, addDays(dates[0], -15), addDays(dates[dates.length - 1], 15)).filter(
    (e) => !done.has(planKey(e)) && (accounts.has(e.account) || candidatesFor(e, bookings, learned).length > 0),
  );
  // Only payments with plausible bookings, and only those bookings, go to Taler.
  const ask = payments.map((e) => ({ e, c: candidatesFor(e, allOpen, learned) })).filter((x) => x.c.length > 0).slice(0, 200);
  // Bookings already matched to another payment (maybe wrongly, e.g. one of several PayPal
  // instalments): offered too, choosing one moves it here.
  const matchedElsewhere = project.bookings.filter(
    (b) => b.source !== "manual" && !!b.matched && b.matched !== "none" && !b.matched.startsWith("transfer:") && !isReturnPair(b.matched),
  );
  const rows = payments
    .map((e) => {
      const c = candidatesFor(e, allOpen, learned);
      const taken = candidatesFor(e, matchedElsewhere, learned).filter((b) => b.matched !== planKey(e));
      // For choosing by hand: every open booking of the account around the due date.
      return { e, c, more: widerFor(e, allOpen, c), taken };
    })
    .filter((x) => x.c.length > 0 || x.more.length > 0 || x.taken.length > 0)
    .sort((a, b) => Number(b.c.length > 0) - Number(a.c.length > 0) || a.e.date.localeCompare(b.e.date));
  const sent = [...new Map(ask.flatMap((x) => x.c).map((b) => [b.id, b])).values()].slice(0, 250);
  const shown = new Set(rows.map((x) => x.e));
  const without = payments.filter((e) => e.recurring && !shown.has(e) && e.date <= dates[dates.length - 1]);
  return { payments, rows, without, ask, sent };
}
