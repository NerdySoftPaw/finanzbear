// Hints from the bank bookings: plan entries whose amount changed, and payments from a
// personal account that look like household expenses (Auslagen).
import type { Booking, Entry, Expected, Expense, Project } from "../types";
import { JOINT } from "../types";
import { addDays, newId, todayIso } from "../util";
import { accountOf, accountOwner } from "../util";

export interface PriceChange {
  key: string;
  kind: "cost" | "income";
  entry: Entry;
  /** Amount of the last two bookings. */
  amount: number;
  account: string;
}

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(Math.abs(b) * 0.01, 0.05);

/** Recurring entries whose last two matched bookings agree on a different amount. */
export function priceChanges(project: Project): PriceChange[] {
  const ignored = new Set(project.accounts.flatMap((a) => a.ignoredRecurring ?? []));
  const out: PriceChange[] = [];
  for (const [kind, list] of [["cost", project.costs], ["income", project.incomes]] as const) {
    for (const e of list) {
      if (e.interval === "once") continue;
      const booked = project.bookings.filter((b) => b.matched?.startsWith(`${kind}:${e.id}:`)).sort((a, b) => a.date.localeCompare(b.date));
      if (booked.length < 2) continue;
      const [a, b] = booked.slice(-2).map((x) => Math.round(Math.abs(x.amount) * 100) / 100);
      if (!close(a, b) || Math.abs(b - e.amount) <= Math.max(e.amount * 0.03, 1)) continue;
      const key = `price:${e.id}:${b}`;
      if (!ignored.has(key)) out.push({ key, kind, entry: e, amount: b, account: booked[booked.length - 1].account });
    }
  }
  return out;
}

/** Categories of the household (joint costs and budgets), lower case. */
function householdCategories(project: Project): Set<string> {
  return new Set(
    [...project.costs.filter((c) => c.owner === JOINT).map((c) => c.category), ...project.budgets.map((b) => b.category)]
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** Recent payments from a personal account in a household category, not yet an Auslage. */
export function expenseCandidates(project: Project, today: string): Booking[] {
  if (project.persons.length < 2) return [];
  const cats = householdCategories(project);
  const since = addDays(today, -45);
  return project.bookings.filter(
    (b) =>
      project.persons.some((p) => p.id === accountOwner(project, b.account)) &&
      b.amount < 0 &&
      b.date >= since &&
      !b.matched &&
      !!b.category &&
      cats.has(b.category.trim().toLowerCase()) &&
      !project.expenses.some((x) => x.paidBy === accountOwner(project, b.account) && x.date === b.date && close(x.amount, -b.amount)),
  );
}

/** The booking as Auslage of its account's person, split by income; the booking points to it. */
export function toExpense(project: Project, b: Booking): Project {
  const e: Expense = { id: newId(), date: b.date, amount: Math.round(-b.amount * 100) / 100, paidBy: accountOwner(project, b.account), description: b.payee || b.purpose, split: "income", shares: {}, settledOn: null };
  return {
    ...project,
    expenses: [...project.expenses, e],
    bookings: project.bookings.map((x) => (x.id === b.id ? { ...x, matched: `expense:${e.id}:${e.date}` } : x)),
  };
}

const ignoredKeys = (project: Project) => new Set(project.accounts.flatMap((a) => a.ignoredRecurring ?? []));
const DAY = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const PERIOD_DAYS: Record<string, number> = { weekly: 7, biweekly: 14, monthly: 31, bimonthly: 62, quarterly: 92, halfyearly: 183, yearly: 366 };

export interface Ended {
  key: string;
  kind: "cost" | "income";
  entry: Entry;
  lastDate: string;
  account: string;
}

/** Recurring entries that were debited at least twice but not for two periods now
 * (while the account keeps getting bank bookings): cancelled? */
export function endedEntries(project: Project, today: string): Ended[] {
  const ignored = ignoredKeys(project);
  const out: Ended[] = [];
  for (const [kind, list] of [["cost", project.costs], ["income", project.incomes]] as const) {
    for (const e of list) {
      if (e.interval === "once" || (e.endDate && e.endDate < today)) continue;
      const booked = project.bookings.filter((b) => b.matched?.startsWith(`${kind}:${e.id}:`)).sort((a, b) => a.date.localeCompare(b.date));
      if (booked.length < 2) continue;
      const last = booked[booked.length - 1];
      const gap = 2 * (PERIOD_DAYS[e.interval] ?? 31) + 5;
      const fresh = project.bookings.some((b) => b.account === last.account && b.source !== "manual" && b.date >= addDays(today, -7));
      if (!fresh || daysBetween(last.date, today) <= gap) continue;
      const key = `ended:${e.id}`;
      if (!ignored.has(key)) out.push({ key, kind, entry: e, lastDate: last.date, account: last.account });
    }
  }
  return out;
}

export interface SalaryHint {
  key: string;
  person: string;
  /** Income entry to update (the person's largest). */
  entry: Entry | null;
  planned: number;
  amount: number;
  payee: string;
}

/** A person's regular income on their own account differs clearly from the plan. */
export function salaryHints(project: Project, recurringIncome: (person: string) => { amount: number; payee: string } | null): SalaryHint[] {
  const ignored = ignoredKeys(project);
  const out: SalaryHint[] = [];
  for (const p of project.persons) {
    const seen = recurringIncome(p.id);
    if (!seen) continue;
    const mine = project.incomes.filter((e) => e.owner === p.id && e.interval === "monthly" && (!e.endDate || e.endDate >= todayIso()));
    const planned = Math.round(mine.reduce((s, e) => s + e.amount, 0) * 100) / 100;
    if (Math.abs(seen.amount - planned) <= Math.max(planned * 0.1, 50)) continue;
    const key = `salary:${p.id}:${Math.round(seen.amount)}`;
    if (ignored.has(key)) continue;
    const entry = mine.slice().sort((a, b) => b.amount - a.amount)[0] ?? null;
    out.push({ key, person: p.id, entry, planned, amount: seen.amount, payee: seen.payee });
  }
  return out;
}

export interface FuelMismatch {
  key: string;
  name: string;
  recorded: number;
  debited: number;
  date: string;
  account: string;
}

/** Fuel card debits whose bank amount differs from the recorded fill-ups. */
export function fuelMismatches(project: Project, expected: Expected[]): FuelMismatch[] {
  const ignored = ignoredKeys(project);
  const out: FuelMismatch[] = [];
  for (const e of expected.filter((x) => x.kind === "cost" && x.entity.startsWith("fuel:"))) {
    const id = `${e.kind}:${e.entity}:${e.due}`;
    const provider = (e.names[0] ?? "").toLowerCase();
    const booking =
      project.bookings.find((b) => b.matched === id) ??
      project.bookings.find(
        (b) =>
          b.amount < 0 &&
          (!b.matched || b.matched === "none") &&
          provider.length >= 3 &&
          `${b.payee} ${b.purpose}`.toLowerCase().includes(provider) &&
          Math.abs(daysBetween(e.date, b.date)) <= 7,
      );
    if (!booking) continue;
    const debited = Math.round(-booking.amount * 100) / 100;
    const key = `fuel:${e.entity}`;
    if (Math.abs(debited - e.amount) > 1 && !ignored.has(key)) {
      out.push({ key, name: e.name, recorded: e.amount, debited, date: booking.date, account: booking.account });
    }
  }
  return out;
}

export interface Refund {
  booking: Booking;
  original: Booking;
  category: string;
}

/** Incoming money from a payee that was paid recently (same or higher amount): a refund? */
export function refunds(project: Project, today: string, categoryOf: (b: Booking) => string): Refund[] {
  const key = (b: Booking) => (b.payee || b.purpose).toLowerCase().replace(/[^a-zäöüß0-9]/g, "").slice(0, 16);
  const since = addDays(today, -45);
  const out: Refund[] = [];
  for (const b of project.bookings) {
    if (b.amount <= 0 || b.date < since || b.matched || b.category || key(b).length < 4) continue;
    const original = project.bookings
      .filter((o) => o.account === b.account && o.amount < 0 && -o.amount + 0.005 >= b.amount && o.date <= b.date && daysBetween(o.date, b.date) <= 60 && key(o) === key(b))
      .sort((x, y) => y.date.localeCompare(x.date))[0];
    if (original) out.push({ booking: b, original, category: categoryOf(original) || "Sonstiges" });
  }
  return out;
}

export interface OwnerMismatch {
  key: string;
  kind: "cost" | "income" | "debt";
  id: string;
  name: string;
  /** Owner in the plan (person id or "joint"). */
  planned: string;
  /** Account it is actually paid from / to. */
  account: string;
  count: number;
  lastDate: string;
}

const ownerKey = (project: Project, owner: string) => (project.persons.some((p) => p.id === owner) ? owner : JOINT);

/** Plan entries whose matched bookings come from another account than planned. */
export function ownerMismatches(project: Project): OwnerMismatch[] {
  const ignored = ignoredKeys(project);
  // Per plan entry: its matched bookings; what counts is the account of the latest one.
  const perEntry = new Map<string, { kind: OwnerMismatch["kind"]; id: string; bookings: Booking[] }>();
  for (const b of project.bookings) {
    const m = /^(cost|income|debt):(.+):[^:]+$/.exec(b.matched ?? "");
    if (!m || m[2].startsWith("fuel:")) continue;
    const k = `${m[1]}:${m[2]}`;
    const g = perEntry.get(k) ?? { kind: m[1] as OwnerMismatch["kind"], id: m[2], bookings: [] };
    g.bookings.push(b);
    perEntry.set(k, g);
  }
  const out: OwnerMismatch[] = [];
  for (const { kind, id, bookings } of perEntry.values()) {
    const entry = kind === "cost" ? project.costs.find((e) => e.id === id) : kind === "income" ? project.incomes.find((e) => e.id === id) : project.debts.find((d) => d.id === id);
    if (!entry) continue;
    const last = bookings.reduce((a, b) => (b.date > a.date ? b : a));
    const planned = accountOf(project, entry.owner, entry.account);
    const key = `owner:${id}:${last.account}`;
    if (last.account === planned || ignored.has(key)) continue;
    out.push({ key, kind, id, name: entry.name, planned, account: last.account, count: bookings.filter((b) => b.account === last.account).length, lastDate: last.date });
  }
  return out.sort((a, b) => b.lastDate.localeCompare(a.lastDate));
}

/** Books a plan entry on another account (who pays – the owner – stays). The owner's
 * main account is stored as "no account". */
export function moveOwner(project: Project, kind: OwnerMismatch["kind"], id: string, account: string): Project {
  const set = <T extends { owner: string; account?: string | null }>(e: T): T => ({ ...e, account: account === ownerKey(project, e.owner) ? null : account });
  if (kind === "debt") return { ...project, debts: project.debts.map((d) => (d.id === id ? set(d) : d)) };
  const list = kind === "cost" ? "costs" : "incomes";
  return { ...project, [list]: project[list].map((e) => (e.id === id ? set(e) : e)) };
}
