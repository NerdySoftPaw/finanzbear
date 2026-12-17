// Plan health of a month (Monatsabschluss), drifting amounts, missing receipts.
import { covered, isInternal, ownIds } from "./accounts";
import { addDays, firstOfMonth, subMonths, ymOf, type IsoDate } from "./date";
import { covers, isReturnPair, monthlyFactor, ownerKey } from "./model";
import { cmpStr, round2 } from "./num";
import { expected, matchId } from "./reconcile";
import { monthBounds } from "./schedule";
import type { Booking, Drift, Expected, MonthHealth, OpenBooking, Project } from "./types";

export const SKIP_PREFIX = "skip:";
export const DEVIATION_PREFIX = "dev:";
export const DRIFT_PREFIX = "drift:";
export const RECEIPT_PREFIX = "receipt:";

const dismissed = (p: Project) => new Set(p.accounts.flatMap((a) => a.ignoredRecurring ?? []));

function booked(p: Project, e: Expected): [number, string | null] | null {
  const id = matchId(e);
  const b = p.bookings.find((x) => covers(x).includes(id));
  if (b) return [(b.also ?? []).length === 0 ? b.amount : e.amount, b.id];
  const m = p.matches.find((x) => x.id === id);
  return m ? [m.amount, null] : null;
}

const isOpen = (p: Project, b: Booking, own: Set<string>) => (b.source ?? "manual") !== "manual" && b.matched == null && !isInternal(p, own, b);

const openBooking = (b: Booking): OpenBooking => ({ id: b.id, account: b.account, date: b.date, amount: round2(b.amount), payee: b.payee ?? "", purpose: b.purpose ?? "" });

export function monthHealth(p: Project, y: number, m: number, today: IsoDate): MonthHealth {
  const [first, last] = monthBounds(y, m);
  const ignored = dismissed(p);
  const own = ownIds(p);
  const inMonth = p.bookings.filter((b) => b.date >= first && b.date <= last && (b.source ?? "manual") !== "manual");
  const open = inMonth.filter((b) => isOpen(p, b, own)).map(openBooking);
  const bookings = inMonth.length;
  const assigned = bookings - open.length;
  const t3 = addDays(today, -3);
  const dueUntil = last < t3 ? last : t3;
  const missing: Expected[] = [];
  const deviations: MonthHealth["deviations"] = [];
  for (const e of expected(p, first, last)) {
    const id = matchId(e);
    const b = booked(p, e);
    if (b) {
      const [amount, booking] = b;
      if (Math.abs(Math.abs(amount) - e.amount) > Math.max(e.amount * 0.01, 0.01) && !ignored.has(`${DEVIATION_PREFIX}${id}`))
        deviations.push({ expected: e, booked: round2(Math.abs(amount)), booking });
    } else {
      const account = p.accounts.find((a) => a.id === e.account);
      if (e.recurring && e.date <= dueUntil && account && covered(account, e.date) && !ignored.has(`${SKIP_PREFIX}${id}`)) missing.push(e);
    }
  }
  return {
    month: ymOf(y, m),
    bookings,
    assigned,
    ratio: bookings === 0 ? 1 : assigned / bookings,
    open,
    missing,
    deviations,
    hasData: bookings > 0,
    done: open.length === 0 && missing.length === 0 && deviations.length === 0,
  };
}

/** Regular entries whose recent bookings differ by more than 10 % (and 5 €) from the plan. */
export function drifts(p: Project, today: IsoDate): Drift[] {
  const ignored = dismissed(p);
  const first = firstOfMonth(today);
  const since = subMonths(first, 3);
  const out: Drift[] = [];
  for (const [kind, list] of [
    ["cost", p.costs],
    ["income", p.incomes],
  ] as const) {
    for (const e of list.filter((x) => x.interval !== "once" && x.amount > 0)) {
      const prefix = `${kind}:${e.id}:`;
      const bookedAmounts = p.bookings
        .filter((b) => b.date >= since && b.date < first && (b.also ?? []).length === 0 && (b.matched ?? "").startsWith(prefix) && b.matched != null)
        .map((b) => Math.abs(b.amount));
      if (bookedAmounts.length < 2 || ignored.has(`${DRIFT_PREFIX}${kind}:${e.id}`)) continue;
      const average = bookedAmounts.reduce((a, b) => a + b, -0) / bookedAmounts.length;
      const diff = average - e.amount;
      if (Math.abs(diff) <= Math.max(e.amount * 0.1, 5)) continue;
      out.push({
        kind,
        entity: e.id,
        name: e.name,
        owner: ownerKey(p, e.owner),
        planned: round2(e.amount),
        average: round2(average),
        bookings: bookedAmounts.length,
        perYear: round2(diff * monthlyFactor(e.interval) * 12),
      });
    }
  }
  return out.sort((a, b) => Math.abs(b.perYear) - Math.abs(a.perYear));
}

/** Larger purchases of the last 90 days without a receipt. */
export function missingReceipts(p: Project, today: IsoDate, min: number): OpenBooking[] {
  const ignored = dismissed(p);
  const own = ownIds(p);
  const since = addDays(today, -90);
  const entityOf = (m: string): [string, string] | null => {
    const i = m.indexOf(":");
    if (i < 0) return null;
    const rest = m.slice(i + 1);
    const j = rest.lastIndexOf(":");
    return [m.slice(0, i), j < 0 ? rest : rest.slice(0, j)];
  };
  const regular = (m: string) => {
    const s = entityOf(m);
    if (!s) return false;
    const [kind, entity] = s;
    if (["debt", "income", "transfer", "saving"].includes(kind)) return true;
    if (kind === "cost") return p.costs.some((c) => c.id === entity && c.interval !== "once");
    return false;
  };
  const entryHasDoc = (m: string) => {
    const s = entityOf(m);
    return !!s && p.costs.some((c) => c.id === s[1] && Object.keys(c.documents ?? {}).length > 0);
  };
  return p.bookings
    .filter((b) => b.date >= since && b.date <= today && b.amount <= -min && Object.keys(b.documents ?? {}).length === 0)
    .filter((b) => (b.source ?? "manual") !== "manual" || b.matched == null)
    .filter((b) => !isInternal(p, own, b))
    // A returned debit was not paid: no receipt needed.
    .filter((b) => !isReturnPair(b.matched))
    .filter((b) => !(b.matched != null && (regular(b.matched) || entryHasDoc(b.matched))))
    .filter((b) => !ignored.has(`${RECEIPT_PREFIX}${b.id}`))
    .map(openBooking)
    .sort((a, b) => cmpStr(b.date, a.date));
}
