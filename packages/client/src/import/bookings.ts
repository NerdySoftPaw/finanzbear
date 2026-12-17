// Bank statement → bookings of an account (kept for the booking list and the balance).
import type { Account, Booking, Project } from "../types";
import type { Transaction } from "./csv";

/** FNV-1a, 32 bit, as hex – short stable ids. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Stable booking ids: importing an overlapping statement again doesn't duplicate anything.
 * Identical bookings on the same day are told apart by their position. */
export function bookingIds(account: string, txs: Transaction[]): string[] {
  const seen = new Map<string, number>();
  return txs.map((t) => {
    const key = `${t.date}|${t.amount.toFixed(2)}|${t.payee.trim()}|${t.purpose.trim()}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return `csv:${account}:${hash(`${key}|${n}`)}`;
  });
}

export const normIban = (s: string) => s.replace(/\s+/g, "").toUpperCase();

/** Account whose IBAN appears in the statement file, if any. */
export function accountByIban(project: Project, text: string): string | null {
  const flat = normIban(text);
  return project.accounts.find((a) => normIban(a.iban).length >= 15 && flat.includes(normIban(a.iban)))?.id ?? null;
}

export function emptyAccount(id: string): Account {
  return {
    id,
    name: "",
    bank: "",
    iban: "",
    balance: null,
    balanceDate: null,
    statements: {},
    note: "",
    aliases: [],
    nextMonthFrom: null,
    ignoredRecurring: [],
    owner: "",
    kind: "giro",
    identifiers: [],
    internalPatterns: [],
    fundedBy: null,
    settlementDay: null,
    archived: false,
    order: 0,
  };
}

/** Stores the statement on `account`: all bookings (matched ones point to their payment)
 * and the covered period. */
export function storeStatement(p: Project, account: string, txs: Transaction[], matched: Map<Transaction, string>): Project {
  if (txs.length === 0) return p;
  const ids = bookingIds(account, txs);
  const add: Booking[] = txs.map((t, i) => ({
    id: ids[i],
    account,
    date: t.date,
    amount: t.amount,
    payee: t.payee.slice(0, 80),
    purpose: t.purpose.slice(0, 160),
    source: "csv",
    matched: matched.get(t) ?? null,
    note: "",
  }));
  const byId = new Map(add.map((b) => [b.id, b]));
  // Keep a match confirmed earlier on a booking that is imported again.
  const old = new Map(p.bookings.map((b) => [b.id, b]));
  for (const b of add) if (!b.matched && old.get(b.id)?.matched) b.matched = old.get(b.id)!.matched;
  const dates = txs.map((t) => t.date).sort();
  const [from, to] = [dates[0], dates[dates.length - 1]];
  const acc = p.accounts.find((a) => a.id === account) ?? emptyAccount(account);
  const prev = acc.statements[from];
  const next: Account = { ...acc, statements: { ...acc.statements, [from]: prev && prev > to ? prev : to } };
  return {
    ...p,
    bookings: [...p.bookings.filter((b) => !byId.has(b.id)), ...add],
    accounts: [...p.accounts.filter((a) => a.id !== account), next],
  };
}
