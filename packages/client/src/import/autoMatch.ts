// Bank bookings fetched by the server → sure matches with the plan's payments, like a
// statement import with only the "sicher zugeordnet" ones confirmed.
import { expectedPayments } from "../core";
import { setOverride } from "../debt";
import type { Booking, Project } from "../types";
import { addDays } from "../util";
import type { Transaction } from "./csv";
import { reconcile, toBankMatch } from "./reconcile";

const DAYS = 60;

/** Project with the new sure matches, or null if there are none. Requires `coreReady`. */
export function autoMatch(project: Project, today: string): Project | null {
  const since = addDays(today, -DAYS);
  const open = project.bookings.filter((b) => b.source === "bank" && !b.matched && b.date >= since);
  if (open.length === 0) return null;
  let p = project;
  let found = 0;
  for (const account of new Set(open.map((b) => b.account))) {
    const mine = open.filter((b) => b.account === account);
    const txs = new Map<Transaction, Booking>(mine.map((b) => [{ date: b.date, amount: b.amount, payee: b.payee, purpose: b.purpose }, b]));
    const dates = mine.map((b) => b.date).sort();
    const expected = expectedPayments(p, addDays(dates[0], -10), addDays(dates[dates.length - 1], 10)).filter((e) => e.account === account);
    const sure = reconcile([...txs.keys()], expected, p.matches).matches.filter((m) => m.confidence === "sure");
    if (sure.length === 0) continue;
    const matched = new Map(sure.map((m) => [txs.get(m.tx)!.id, `${m.expected.kind}:${m.expected.entity}:${m.expected.due}`]));
    p = {
      ...p,
      bookings: p.bookings.map((b) => (matched.has(b.id) ? { ...b, matched: matched.get(b.id)! } : b)),
      matches: [...p.matches, ...sure.map((m) => toBankMatch(m, true))],
      debts: p.debts.map((d) => sure.filter((m) => m.expected.kind === "debt" && m.expected.entity === d.id).reduce((x, m) => setOverride(x, m.expected.due, { paid: true }), d)),
    };
    found += sure.length;
  }
  return found ? p : null;
}
