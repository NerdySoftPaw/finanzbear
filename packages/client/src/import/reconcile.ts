// Matches bank transactions to the payments the plan expects (bank reconciliation).
import type { BankMatch, Expected } from "../types";
import type { Transaction } from "./csv";
import { payeeKey } from "./recurring";
import { m } from "../messages";

export type Confidence = "sure" | "check";

export interface Candidate {
  expected: Expected;
  tx: Transaction;
  confidence: Confidence;
  /** Why it matched (for the UI). */
  reasons: string[];
  /** Booked amount differs by more than 1 %. */
  amountDiffers: boolean;
  score: number;
}

export interface ReconcileResult {
  matches: Candidate[];
  /** Expected within the statement period but not found. */
  missing: Expected[];
  /** Period covered by the statement. */
  from: string;
  to: string;
}

const DAY = 86_400_000;
const daysBetween = (a: string, b: string) => Math.abs(Math.round((Date.parse(a) - Date.parse(b)) / DAY));
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);

/** Learned payees: payee key → `<kind>:<entity>` from earlier confirmed matches. */
export function learnedPayees(matches: BankMatch[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of matches) {
    const key = payeeKey({ payee: m.payee, purpose: "", date: "", amount: 0 });
    const [kind, entity] = m.id.split(":");
    if (key && kind && entity) out.set(key, `${kind}:${entity}`);
  }
  return out;
}

function nameHit(e: Expected, tx: Transaction): boolean {
  const t = payeeKey(tx);
  if (!t) return false;
  const first = (x: string) => x.split(" ")[0] ?? "";
  return e.names.some((n) => {
    const k = payeeKey({ payee: n, purpose: "", date: "", amount: 0 });
    return !!k && (t.includes(k) || k.includes(t) || (first(k).length >= 4 && first(k) === first(t)));
  });
}

/** Same payee or direct-debit creditor as the planned payment, whatever the amount:
 * mandate reference / creditor id in the booking text, the name, or a learned payee. */
export function identifies(e: Expected, tx: Transaction, learned: Map<string, string>): boolean {
  const text = norm(`${tx.purpose} ${tx.payee}`);
  const idHit = (!!e.mandateRef && text.includes(norm(e.mandateRef))) || (!!e.creditorId && text.includes(norm(e.creditorId)));
  // Provider or entry name anywhere in payee or purpose ("PP.1234.PP PayPal … Ihr Einkauf bei …").
  const letters = (x: string) => x.toLowerCase().replace(/[^a-zäöüß0-9]/g, "");
  const textHit = e.names.some((n) => letters(n).length >= 4 && letters(`${tx.payee} ${tx.purpose}`).includes(letters(n)));
  return idHit || textHit || nameHit(e, tx) || learned.get(payeeKey(tx)) === `${e.kind}:${e.entity}`;
}

function score(e: Expected, tx: Transaction, learned: Map<string, string>): Candidate | null {
  if ((e.kind === "income") !== tx.amount > 0) return null;
  const days = daysBetween(e.date, tx.date);
  if (days > 10) return null;
  const text = norm(`${tx.purpose} ${tx.payee}`);
  const reasons: string[] = [];
  const idHit = (!!e.mandateRef && text.includes(norm(e.mandateRef))) || (!!e.creditorId && text.includes(norm(e.creditorId)));
  if (idHit) reasons.push(m("reason.mandate"));
  const learnedHit = learned.get(payeeKey(tx)) === `${e.kind}:${e.entity}`;
  const named = nameHit(e, tx) || learnedHit;
  if (named) reasons.push(m(learnedHit ? "reason.learned" : "reason.name"));
  const booked = Math.abs(tx.amount);
  const amountOk = Math.abs(booked - e.amount) <= Math.max(e.amount * 0.01, 0.01);
  const amountClose = Math.abs(booked - e.amount) <= e.amount * 0.15;
  if (amountOk) reasons.push(m("reason.amount"));
  if (days <= 5) reasons.push(days === 0 ? m("reason.date") : m("reason.dateNear", { days }));
  const identified = idHit || named;
  // Without a name/id only an exact amount on (almost) the same day counts – as a suggestion.
  if (!identified && !(amountOk && days <= 3)) return null;
  if (identified && !amountClose && !idHit) return null;
  const s = (idHit ? 50 : 0) + (named ? 30 : 0) + (amountOk ? 20 : amountClose ? 5 : 0) + (10 - days);
  const sure = identified && amountOk && days <= 5;
  return { expected: e, tx, confidence: sure ? "sure" : "check", reasons, amountDiffers: !amountOk, score: s };
}

const matchId = (e: Expected) => `${e.kind}:${e.entity}:${e.due}`;

export function reconcile(txs: Transaction[], expected: Expected[], existing: BankMatch[]): ReconcileResult {
  const dates = txs.map((t) => t.date).sort();
  const from = dates[0] ?? "";
  const to = dates[dates.length - 1] ?? "";
  const done = new Set(existing.map((m) => m.id));
  const learned = learnedPayees(existing);
  const open = expected.filter((e) => !done.has(matchId(e)));

  const all: Candidate[] = [];
  for (const e of open) for (const tx of txs) {
    const c = score(e, tx, learned);
    if (c) all.push(c);
  }
  // Sure only if unambiguous on both sides.
  const sureCount = (pred: (c: Candidate) => boolean) => all.filter((c) => c.confidence === "sure" && pred(c)).length;
  for (const c of all) {
    if (c.confidence === "sure" && (sureCount((x) => x.expected === c.expected) > 1 || sureCount((x) => x.tx === c.tx) > 1)) c.confidence = "check";
  }
  all.sort((a, b) => b.score - a.score);
  const usedE = new Set<Expected>();
  const usedT = new Set<Transaction>();
  const matches: Candidate[] = [];
  for (const c of all) {
    if (usedE.has(c.expected) || usedT.has(c.tx)) continue;
    usedE.add(c.expected);
    usedT.add(c.tx);
    matches.push(c);
  }
  // Missing: due within the statement period (bank bookings may lag a few days).
  const lastDue = to ? addDays(to, -3) : "";
  const missing = open.filter((e) => e.recurring && !usedE.has(e) && e.date >= from && e.date <= lastDue);
  matches.sort((a, b) => a.expected.date.localeCompare(b.expected.date));
  return { matches, missing, from, to };
}

export function toBankMatch(c: Candidate, auto: boolean): BankMatch {
  return {
    id: matchId(c.expected),
    txDate: c.tx.date,
    amount: c.tx.amount,
    payee: c.tx.payee.slice(0, 80),
    purpose: c.tx.purpose.slice(0, 120),
    auto,
  };
}
