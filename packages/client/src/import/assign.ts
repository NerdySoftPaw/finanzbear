// Assigning a booking to a planned payment (or to nothing) – the same bookkeeping as
// the booking dialog: one booking per payment, match record, instalment marked paid.
import { setOverride } from "../debt";
import type { Project } from "../types";
import { emptyAccount } from "./bookings";
import { isReturnPair, undoReturn } from "./returns";

const isPlan = (m?: string | null) => !!m && /^(cost|income|debt):/.test(m);

export function assign(project: Project, bookingId: string, matched: string | null): Project {
  const pair = project.bookings.find((x) => x.id === bookingId);
  // A returned debit / return booking assigned anew: dissolve the pairing first.
  if (pair && pair.matched !== matched && isReturnPair(pair.matched)) project = undoReturn(project, bookingId);
  const b = project.bookings.find((x) => x.id === bookingId);
  if (!b || b.matched === matched) return project;
  const before = b.matched;
  let next: Project = {
    ...project,
    bookings: project.bookings.map((x) =>
      x.id === bookingId ? { ...x, matched } : isPlan(matched) && x.matched === matched ? { ...x, matched: null } : x,
    ),
    matches: [
      ...project.matches.filter((m) => m.id !== before && m.id !== matched),
      ...(isPlan(matched) ? [{ id: matched!, txDate: b.date, amount: b.amount, payee: b.payee.slice(0, 80), purpose: b.purpose.slice(0, 120), auto: false }] : []),
    ],
  };
  const m = /^debt:(.+):([^:]+)$/.exec(matched ?? "");
  if (m) next = { ...next, debts: next.debts.map((d) => (d.id === m[1] ? setOverride(d, m[2], { paid: true }) : d)) };
  return next;
}

/** Adds a dismissal key (`skip:<id>`, `dev:<id>`) to the account of the payment. */
export function dismiss(project: Project, account: string, key: string): Project {
  const acc = project.accounts.find((a) => a.id === account) ?? emptyAccount(account);
  const ignored = acc.ignoredRecurring ?? [];
  if (ignored.includes(key)) return project;
  return { ...project, accounts: [...project.accounts.filter((a) => a.id !== account), { ...acc, ignoredRecurring: [...ignored, key] }] };
}

/**
 * A collective debit: the booking covers several planned payments (`ids`, first one
 * becomes `matched`, the rest `also`). Other bookings release these payments, payments
 * this booking covered before are freed, instalments are marked paid.
 */
export function assignSplit(project: Project, bookingId: string, ids: string[]): Project {
  if (isReturnPair(project.bookings.find((x) => x.id === bookingId)?.matched)) project = undoReturn(project, bookingId);
  const b = project.bookings.find((x) => x.id === bookingId);
  if (!b) return project;
  const plan = ids.filter(isPlan);
  const before = [b.matched, ...(b.also ?? [])].filter(isPlan) as string[];
  let next: Project = {
    ...project,
    bookings: project.bookings.map((x) => {
      if (x.id === bookingId) return { ...x, matched: plan[0] ?? null, also: plan.slice(1) };
      const matched = x.matched && plan.includes(x.matched) ? null : x.matched;
      const also = (x.also ?? []).filter((i) => !plan.includes(i));
      return matched === x.matched && also.length === (x.also ?? []).length ? x : { ...x, matched, also };
    }),
    matches: [
      ...project.matches.filter((m) => !plan.includes(m.id) && !before.includes(m.id)),
      ...plan.map((id) => ({ id, txDate: b.date, amount: b.amount, payee: b.payee.slice(0, 80), purpose: b.purpose.slice(0, 120), auto: false })),
    ],
  };
  for (const id of plan) {
    const m = /^debt:(.+):([^:]+)$/.exec(id);
    if (m) next = { ...next, debts: next.debts.map((d) => (d.id === m[1] ? setOverride(d, m[2], { paid: true }) : d)) };
  }
  return next;
}
