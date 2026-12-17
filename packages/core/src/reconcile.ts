// Bank reconciliation: expected payments of a period and how many are confirmed.
import { addDays, type IsoDate } from "./date";
import { buildPlan } from "./debt";
import { withDebits } from "./fuel";
import { accountOf, covers, ownerKey } from "./model";
import { cmpStr, dedup, round2 } from "./num";
import { monthBounds, occurrencesBetween } from "./schedule";
import type { Contract, Expected, Project, ReconcileStatus } from "./types";

export const NO_MATCH = "none";

export const matchId = (e: Expected) => `${e.kind}:${e.entity}:${e.due}`;

function names(contract: Contract | null | undefined, extra: string[]): string[] {
  const out: string[] = [];
  const payee = (contract?.payee ?? "").trim();
  if (payee) out.push(payee);
  for (const s of extra) if (s.trim()) out.push(s.trim());
  return dedup(out);
}

const ids = (c: Contract | null | undefined) => (c ? { mandateRef: c.mandateRef ?? "", creditorId: c.creditorId ?? "", iban: c.iban ?? "" } : { mandateRef: "", creditorId: "", iban: "" });

/** All payments expected within from..=to. */
export function expected(project: Project, from: IsoDate, to: IsoDate): Expected[] {
  const p = withDebits(project);
  const out: Expected[] = [];
  for (const [kind, list] of [
    ["cost", p.costs],
    ["income", p.incomes],
  ] as const) {
    for (const e of list) {
      const i = ids(e.contract);
      for (const d of occurrencesBetween(e.startDate, e.endDate, e.interval, from, to))
        out.push({
          kind,
          entity: e.id,
          name: e.name,
          owner: ownerKey(p, e.owner),
          account: accountOf(p, e.owner, e.account),
          due: d,
          date: d,
          amount: round2(e.amount),
          recurring: e.interval !== "once",
          names: names(e.contract, [e.name]),
          ...i,
        });
    }
  }
  for (const d of p.debts) {
    const i = ids(d.contract);
    for (const pay of buildPlan(d, to).payments.filter((x) => !x.extra && x.date >= from && x.date <= to))
      out.push({
        kind: "debt",
        entity: d.id,
        name: d.name,
        owner: ownerKey(p, d.owner),
        account: accountOf(p, d.owner, d.account),
        due: pay.originalDate,
        date: pay.date,
        amount: round2(pay.amount),
        recurring: true,
        names: names(d.contract, [d.provider, d.name]),
        ...i,
      });
  }
  return out.sort((a, b) => cmpStr(a.date, b.date) || cmpStr(a.name, b.name));
}

/** Booked amount of a planned payment (collective debit: planned amount), else a match record. */
export function bookedAmount(p: Project, e: Expected): number | null {
  const id = matchId(e);
  const b = p.bookings.find((x) => covers(x).includes(id));
  if (b) return (b.also ?? []).length === 0 ? b.amount : e.amount;
  return p.matches.find((m) => m.id === id)?.amount ?? null;
}

export function monthStatus(p: Project, y: number, m: number): ReconcileStatus | null {
  const dates = [...p.matches.map((x) => x.txDate), ...p.bookings.filter((b) => b.matched && b.matched !== NO_MATCH).map((b) => b.date)];
  if (dates.length === 0) return null;
  const coveredUntil = dates.reduce((a, b) => (b > a ? b : a));
  const [first, last] = monthBounds(y, m);
  const c3 = addDays(coveredUntil, -3);
  const cutoff = last < c3 ? last : c3;
  if (cutoff < first) return null;
  const all = expected(p, first, cutoff).filter((e) => e.recurring || bookedAmount(p, e) !== null);
  let confirmed = 0;
  const missing: Expected[] = [];
  const deviations: [Expected, number][] = [];
  for (const e of all) {
    const amount = bookedAmount(p, e);
    if (amount !== null) {
      confirmed++;
      if (Math.abs(Math.abs(amount) - e.amount) > Math.max(e.amount * 0.01, 0.01)) deviations.push([e, round2(Math.abs(amount))]);
    } else missing.push(e);
  }
  return { expected: all.length, confirmed, missing, deviations, coveredUntil };
}
