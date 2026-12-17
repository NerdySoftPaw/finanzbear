// Transfers to the joint account, detected from its bank bookings: incoming money from a
// person (by the IBAN of their account, else by name) is summed up per calendar month and
// recorded as that month's "Überweisung erledigt" – unless one was entered by hand.
// Only for the running and the previous month: older months stay as they were (their
// bookings would otherwise turn into a large carry-over).
// A booking assigned by hand (matched `transfer:<person>:<month>`) keeps its person and
// month; senders assigned by hand are remembered on the person's account (aliases).
import type { Booking, Project, Transfer } from "../types";
import { JOINT } from "../types";
import { normIban } from "./bookings";
import { addMonths } from "../util";
import { accountOwner } from "../util";

const norm = (s: string) => s.toLowerCase().replace(/[^a-zäöüß0-9]/g, "");

/** Person a joint-account booking comes from, if recognisable. */
export function senderOf(project: Project, b: Booking): string | null {
  const iban = normIban(b.counterIban ?? "");
  if (iban) {
    // Any own account of a person (main or further, e.g. a second Girokonto).
    const acc = project.accounts.find((a) => a.id !== JOINT && normIban(a.iban) === iban);
    const person = acc ? accountOwner(project, acc.id) : null;
    if (person && project.persons.some((p) => p.id === person)) return person;
  }
  const payee = norm(b.payee);
  const learned = project.accounts.filter(
    (a) => a.id !== JOINT && (a.aliases ?? []).some((x) => (iban && x === iban) || (x.length >= 3 && x === payee)),
  );
  const learnedOwner = learned.length === 1 ? accountOwner(project, learned[0].id) : null;
  if (learnedOwner && project.persons.some((p) => p.id === learnedOwner)) return learnedOwner;
  const hits = project.persons.filter((p) => norm(p.name).length >= 3 && payee.includes(norm(p.name)));
  return hits.length === 1 ? hits[0].id : null;
}

/** What a manual assignment remembers about the sender: the IBAN, else the name. */
export const senderKey = (b: Booking) => normIban(b.counterIban ?? "") || norm(b.payee);

/** Month a transfer counts for: from the person's cut-off day on, the next one. */
export function transferMonth(project: Project, person: string, date: string): string {
  const from = project.accounts.find((a) => a.id === person)?.nextMonthFrom;
  return from && Number(date.slice(8, 10)) >= from ? addMonths(`${date.slice(0, 7)}-01`, 1).slice(0, 7) : date.slice(0, 7);
}

export const transferMatch = (person: string, month: string) => `transfer:${person}:${month}`;

/** Project with detected transfers (records + bookings marked), or null if nothing changed. */
export function detectTransfers(project: Project, today: string): Project | null {
  const from = addMonths(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
  const incoming = project.bookings.filter(
    (b) => b.account === JOINT && b.amount > 0 && (b.matched?.startsWith("transfer:") || (b.source !== "manual" && !b.matched)),
  );
  // transfer:<person>:<month> → bookings
  const groups = new Map<string, Booking[]>();
  for (const b of incoming) {
    let key = b.matched?.startsWith("transfer:") ? b.matched : null;
    if (!key) {
      const person = senderOf(project, b);
      if (!person) continue;
      key = transferMatch(person, transferMonth(project, person, b.date));
    }
    groups.set(key, [...(groups.get(key) ?? []), b]);
  }
  const marks = new Map<string, string>();
  // Automatic records of older months (from an earlier version) are dropped again.
  const transfers = project.transfers.filter((t) => !(t.auto && t.month < from));
  let changed = transfers.length !== project.transfers.length;
  for (const [key, list] of groups) {
    const [, person, month] = key.split(":");
    for (const b of list) if (b.matched !== key) marks.set(b.id, key);
    if (month < from) continue;
    const id = `${month}:${person}`;
    const existing = transfers.find((t) => t.id === id);
    if (existing && !existing.auto) continue; // entered by hand: stays
    const amount = Math.round(list.reduce((s, b) => s + b.amount, 0) * 100) / 100;
    const date = list.map((b) => b.date).sort().reverse()[0];
    const note = `automatisch · ${list.length} Überweisung${list.length === 1 ? "" : "en"}`;
    if (existing && existing.amount === amount && existing.date === date && existing.note === note) continue;
    const t: Transfer = { id, month, person, amount, date, note, auto: true };
    transfers.splice(existing ? transfers.indexOf(existing) : transfers.length, existing ? 1 : 0, t);
    changed = true;
  }
  if (marks.size === 0 && !changed) return null;
  return {
    ...project,
    transfers,
    bookings: project.bookings.map((b) => (marks.has(b.id) ? { ...b, matched: marks.get(b.id)! } : b)),
  };
}
