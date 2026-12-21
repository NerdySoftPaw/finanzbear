// Returned direct debits (Rücklastschrift): the bank books the money back, so the planned
// payment the debit stood for is open again.
//
// A return booking (incoming, not assigned yet, return wording) is paired with the assigned
// debit it reverses (same account, same amount, up to 60 days before, same counter IBAN,
// mandate, creditor id or payee):
//   debit   matched → `returned:<returnId>`, `also` → the payments it covered (only to undo)
//   return  matched → `return:<debitId>`
// Both are handled (not open, nothing to assign) and pay nothing; the match records of the
// payments are removed and instalments are open again, so the payment is "fehlt" in month
// health, Konten and Kredite until a new debit (or a manual entry) pays it. Balances don't
// change: both bookings stay real bookings.
import { ALERTS, covers, diffDays, isReturnPair, paymentName, payeeKey, RETURN_PREFIX, RETURNED_PREFIX, round2 } from "@finanzbear/core";
import { setOverride } from "../debt";
import type { BankMatch, Booking, Project } from "../types";
import { addDays } from "../util";

export { isReturnPair, RETURN_PREFIX, RETURNED_PREFIX };

/** Returns older than this (and debits further back than this before their return) are left alone. */
export const RETURN_DAYS = 60;

const isPlan = (m: string) => /^(cost|income|debt):/.test(m);

/** Lower-case words of a return beyond the bank alert words (SEPA return, returned transfer). */
const HINTS = ["rückgabe", "rueckgabe", "rücküberweisung", "rueckueberweisung", "ruecküberweisung", "lastschrift zurück", "lastschrift zurueck"];
/** SEPA return reason codes (account closed/blocked, no mandate, refused, insufficient funds, …). */
const REASON = /\b(AC0[146]|AG0[12]|AM0[45]|MD0[1267]|MS0[23]|SL01|BE05|FF05|RR0[1-4])\b/i;
const MANDATE = /\b(?:mandatsreferenz|mandatsref|mref)\s*[:+.]?\s*([a-z0-9][a-z0-9\-/.]{2,34})/i;
const CREDITOR = /\b(?:cred|gläubiger-?id|glaeubiger-?id|creditor-?id)\s*[:+.]?\s*([a-z]{2}\d{2}[a-z0-9]{5,31})/i;

const text = (b: Booking) => `${b.payee ?? ""} ${b.purpose ?? ""}`;
const norm = (s: string) => s.replace(/\s+/g, "").toUpperCase();
/** Lower-case letters only, single spaces (like the payee key, without its length limit). */
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}&+]+/gu, " ").trim();

/** Whether the booking text says it is a returned debit (Rücklastschrift, Rückgabe, reason code). */
export function hasReturnWording(b: Pick<Booking, "payee" | "purpose">): boolean {
  const t = `${b.payee ?? ""} ${b.purpose ?? ""}`;
  const lower = t.toLowerCase();
  return ALERTS.some(([w, what]) => what === "rem.alert.return" && lower.includes(w)) || HINTS.some((w) => lower.includes(w)) || REASON.test(t);
}

const mandateOf = (b: Booking) => norm(MANDATE.exec(text(b))?.[1] ?? "");
const creditorOf = (b: Booking) => norm(CREDITOR.exec(text(b))?.[1] ?? "");

/** Same counterparty: counter IBAN, mandate reference, creditor id or payee. */
function sameParty(debit: Booking, ret: Booking): boolean {
  const iban = norm(debit.counterIban ?? "");
  if (iban.length >= 15 && iban === norm(ret.counterIban ?? "")) return true;
  const mandate = mandateOf(debit);
  if (mandate && mandate === mandateOf(ret)) return true;
  const creditor = creditorOf(debit);
  if (creditor && creditor === creditorOf(ret)) return true;
  const key = payeeKey(debit.payee ?? "", debit.purpose ?? "");
  if ([...key].length < 4) return false;
  // The return names the creditor as payee, or only in the purpose ("RÜCKLASTSCHRIFT … Autobank").
  return payeeKey(ret.payee ?? "", ret.purpose ?? "") === key || ` ${words(text(ret))} `.includes(` ${key} `);
}

const isCandidate = (b: Booking, since: string) => b.source !== "manual" && b.amount > 0 && b.matched == null && b.date >= since && hasReturnWording(b);

/** The assigned debit a return booking reverses (latest one first), if any. */
function partnerOf(p: Project, ret: Booking, taken: Set<string>): Booking | null {
  const fits = p.bookings.filter(
    (o) =>
      o.id !== ret.id &&
      !taken.has(o.id) &&
      o.account === ret.account &&
      o.amount < 0 &&
      Math.abs(round2(-o.amount) - round2(ret.amount)) < 0.005 &&
      o.date <= ret.date &&
      diffDays(ret.date, o.date) <= RETURN_DAYS &&
      covers(o).some(isPlan) &&
      sameParty(o, ret),
  );
  fits.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  return fits[0] ?? null;
}

const debtOf = (id: string) => /^debt:(.+):([^:]+)$/.exec(id);

/** Pairs new return bookings with the debits they reverse; null when there is nothing to pair. */
export function detectReturns(project: Project, today: string): Project | null {
  const since = addDays(today, -RETURN_DAYS);
  const returns = project.bookings.filter((b) => isCandidate(b, since)).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const taken = new Set<string>();
  const pairs = new Map<string, string>(); // return id → debit id
  for (const r of returns) {
    const o = partnerOf(project, r, taken);
    if (!o) continue;
    taken.add(o.id);
    pairs.set(r.id, o.id);
  }
  if (pairs.size === 0) return null;
  const debits = new Map([...pairs].map(([r, o]) => [o, r]));
  const freed = new Set<string>();
  const bookings = project.bookings.map((b) => {
    const r = debits.get(b.id);
    if (r) {
      const paid = covers(b).filter(isPlan);
      for (const id of paid) freed.add(id);
      return { ...b, matched: `${RETURNED_PREFIX}${r}`, also: paid };
    }
    const o = pairs.get(b.id);
    return o ? { ...b, matched: `${RETURN_PREFIX}${o}` } : b;
  });
  let debts = project.debts;
  for (const id of freed) {
    const m = debtOf(id);
    // Due before today counts as paid unless flagged: the instalment is explicitly open again.
    if (m) debts = debts.map((d) => (d.id === m[1] ? setOverride(d, m[2], { paid: false }) : d));
  }
  return { ...project, bookings, matches: project.matches.filter((m) => !freed.has(m.id)), debts };
}

export interface ReturnPair {
  /** "returned": the debit that was returned; "return": the booking that returned it. */
  role: "returned" | "return";
  /** The other booking of the pair (null if it was deleted). */
  original: Booking | null;
  ret: Booking | null;
  /** Planned payments the debit had paid (open again). */
  payments: string[];
  /** Their names. */
  names: string[];
  amount: number;
}

/** The pairing a booking is part of, or null. */
export function returnPair(project: Project, bookingId: string): ReturnPair | null {
  const b = project.bookings.find((x) => x.id === bookingId);
  const m = b?.matched ?? "";
  if (!b || !isReturnPair(m)) return null;
  const role = m.startsWith(RETURNED_PREFIX) ? "returned" : "return";
  const otherId = m.slice(role === "returned" ? RETURNED_PREFIX.length : RETURN_PREFIX.length);
  const other = project.bookings.find((x) => x.id === otherId) ?? null;
  const original = role === "returned" ? b : other?.matched === `${RETURNED_PREFIX}${b.id}` ? other : null;
  const ret = role === "return" ? b : other?.matched === `${RETURN_PREFIX}${b.id}` ? other : null;
  const payments = (original?.also ?? []).filter(isPlan);
  return { role, original, ret, payments, names: payments.map((id) => paymentName(project, id) ?? id), amount: round2(Math.abs(b.amount)) };
}

/**
 * Undoes a pairing ("Zuordnung rückgängig", either booking): the debit gets its payments
 * back (those not paid by another booking meanwhile), instalments are paid again, and the
 * return booking becomes "gehört zu nichts im Plan" so it is not paired again.
 */
export function undoReturn(project: Project, bookingId: string): Project {
  const pair = returnPair(project, bookingId);
  if (!pair) return project;
  const { original, ret } = pair;
  const self = project.bookings.find((x) => x.id === bookingId)!;
  const debit = original ?? (pair.role === "returned" ? self : null);
  const back = ret ?? (pair.role === "return" ? self : null);
  const skip = new Set([debit?.id, back?.id]);
  const used = new Set([...project.bookings.filter((b) => !skip.has(b.id)).flatMap((b) => covers(b))]);
  const restored = pair.payments.filter((id) => !used.has(id));
  const bookings = project.bookings.map((b) => {
    if (b.id === debit?.id) return { ...b, matched: restored[0] ?? null, also: restored.slice(1) };
    if (b.id === back?.id) return { ...b, matched: "none" };
    return b;
  });
  const records: BankMatch[] = debit
    ? restored.map((id) => ({ id, txDate: debit.date, amount: debit.amount, payee: (debit.payee ?? "").slice(0, 80), purpose: (debit.purpose ?? "").slice(0, 120), auto: false }))
    : [];
  let debts = project.debts;
  for (const id of restored) {
    const m = debtOf(id);
    if (m) debts = debts.map((d) => (d.id === m[1] ? setOverride(d, m[2], { paid: true }) : d));
  }
  return { ...project, bookings, matches: [...project.matches.filter((m) => !restored.includes(m.id)), ...records], debts };
}
