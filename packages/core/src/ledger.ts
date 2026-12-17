// Shared expenses (Auslagen): open balance per person and the fewest settling transfers.
import { month, year, type IsoDate } from "./date";
import { personOf } from "./model";
import { maxByLast, round2 } from "./num";
import { monthlyAmount } from "./schedule";
import type { Expense, LedgerSummary, Project } from "./types";

/** Weights per person (summing to 1) for an expense. */
export function weights(p: Project, e: Expense): [string, number][] {
  const persons = p.persons.map((x) => x.id);
  let raw: number[];
  if (e.split === "equal") raw = persons.map(() => 1);
  else if (e.split === "income")
    raw = persons.map((id) => p.incomes.filter((i) => i.owner === id).reduce((a, i) => a + monthlyAmount(i, year(e.date), month(e.date)), -0));
  else raw = persons.map((id) => Math.max(e.shares?.[id] ?? 0, 0));
  const total = raw.reduce((a, b) => a + b, -0);
  const n = Math.max(persons.length, 1);
  return persons.map((id, i) => [id, total > 0 ? raw[i] / total : 1 / n]);
}

export function ledger(p: Project): LedgerSummary {
  const paid = new Map<string, number>();
  const share = new Map<string, number>();
  const shares: Record<string, Record<string, number>> = {};
  const open = p.expenses.filter((e) => e.settledOn == null && e.amount !== 0 && personOf(p, e.paidBy));
  for (const e of open) {
    paid.set(e.paidBy, (paid.get(e.paidBy) ?? 0) + e.amount);
    const per: Record<string, number> = {};
    for (const [pid, w] of weights(p, e)) per[pid] = round2(w * e.amount);
    for (const pid of Object.keys(per).sort()) share.set(pid, (share.get(pid) ?? 0) + per[pid]);
    shares[e.id] = Object.fromEntries(Object.keys(per).sort().map((k) => [k, per[k]]));
  }
  const balances = p.persons.map((x) => {
    const pd = paid.get(x.id) ?? 0;
    const sh = share.get(x.id) ?? 0;
    return { person: x.id, name: x.name, paid: round2(pd), share: round2(sh), net: round2(pd - sh) };
  });
  const debtors = balances.map((b, i) => [i, -b.net] as [number, number]).filter((_, i) => balances[i].net < -0.005);
  const creditors = balances.map((b, i) => [i, b.net] as [number, number]).filter((_, i) => balances[i].net > 0.005);
  const transfers = [];
  for (;;) {
    const d = maxByLast(debtors, (x) => x[1]);
    const c = maxByLast(creditors, (x) => x[1]);
    if (!d || !c) break;
    const amount = Math.min(d[1], c[1]);
    if (amount < 0.005) break;
    const from = balances[d[0]];
    const to = balances[c[0]];
    transfers.push({ from: from.person, fromName: from.name, to: to.person, toName: to.name, amount: round2(amount) });
    d[1] -= amount;
    c[1] -= amount;
  }
  return {
    openCount: open.length,
    openTotal: round2(open.reduce((a, e) => a + e.amount, -0)),
    balances,
    transfers,
    shares,
  };
}

/** Marks all open expenses as settled on `date`. */
export function settle(p: Project, date: IsoDate): Project {
  return { ...p, expenses: p.expenses.map((e) => (e.settledOn == null ? { ...e, settledOn: date } : e)) };
}
