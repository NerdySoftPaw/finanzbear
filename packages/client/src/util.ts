import { formatLocale } from "@finanzbear/core";

export { formatLocale };
import { JOINT, JOINT_NAME, type AccountKind, type Project } from "./types";

// Formats follow the device's region (formatLocale: "de-DE" unless set otherwise), not the language.
const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();
function fmt<T extends Intl.NumberFormat | Intl.DateTimeFormat>(kind: string, make: (loc: string) => T): T {
  const key = `${kind}|${formatLocale()}`;
  let f = cache.get(key) as T | undefined;
  if (!f) cache.set(key, (f = make(formatLocale())));
  return f;
}

export const money = (v: number) => fmt("eur", (l) => new Intl.NumberFormat(l, { style: "currency", currency: "EUR" })).format(v);
export const percent = (v: number) => fmt("pct", (l) => new Intl.NumberFormat(l, { style: "percent", maximumFractionDigits: 1 })).format(v);

export const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
export const MONTHS_LONG = [
  "Januar", "Februar", "März", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];

export const newId = () => crypto.randomUUID();

/** "2026-03-01" → "01.03.2026" */
export const fmtDate = (iso?: string | null) => {
  if (!iso) return "–";
  const [y, m, d] = iso.split("-");
  if (!d || formatLocale() === "de-DE") return `${d}.${m}.${y}`;
  return fmt("date", (l) => new Intl.DateTimeFormat(l, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
};

const pad = (n: number) => String(n).padStart(2, "0");
export const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayIso = () => toIso(new Date());
export const currentMonth = () => todayIso().slice(0, 7);

const parse = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};

export const addDays = (iso: string, days: number) => {
  const d = parse(iso);
  d.setDate(d.getDate() + days);
  return toIso(d);
};

/** Adds months and clamps to the month end (31.01. + 1 → 28.02.), like the Rust side. */
export const addMonths = (iso: string, months: number) => {
  const d = parse(iso);
  const day = d.getDate();
  const target = new Date(d.getFullYear(), d.getMonth() + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, last));
  return toIso(target);
};

/** First booking date on or after `from`, continuing the rhythm of `start`. */
export function nextOccurrence(start: string, interval: string, from: string): string {
  const months: Record<string, number> = { monthly: 1, bimonthly: 2, quarterly: 3, halfyearly: 6, yearly: 12 };
  const days: Record<string, number> = { weekly: 7, biweekly: 14 };
  for (let k = 0; k < 10_000; k++) {
    const d = interval in days ? addDays(start, days[interval] * k) : addMonths(start, (months[interval] ?? 1) * k);
    if (d >= from) return d;
  }
  return from;
}

/** Accepts "1.234,56", "1234,56", "3.000" (thousands) and "1234.56". */
export const parseAmount = (s: string): number | null => {
  const t = s.replace(/\s|€/g, "");
  if (!t) return null;
  const normalized = t.includes(",")
    ? t.replace(/\./g, "").replace(",", ".")
    : /^-?\d{1,3}(\.\d{3})+$/.test(t)
      ? t.replace(/\./g, "")
      : t;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
};

// Input fields stay German ("1234,56") until the parser follows the region too (i18n phase I3).
export const formatAmount = (n: number) =>
  n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const ownerOptions = (p: Project) => [
  ...p.persons.map((x) => ({ value: x.id, label: x.name })),
  { value: JOINT, label: JOINT_NAME },
];

export const ownerName = (p: Project, owner: string) =>
  p.persons.find((x) => x.id === owner)?.name ?? JOINT_NAME;

// ---------- accounts (mirrors Project helpers in packages/core/src/model.ts) ----------

export const ACCOUNT_KINDS: { value: AccountKind; label: string }[] = [
  { value: "giro", label: "Girokonto" },
  { value: "credit", label: "Kreditkarte" },
  { value: "paypal", label: "PayPal" },
  { value: "savings", label: "Tagesgeld" },
  { value: "depot", label: "Depot" },
  { value: "cash", label: "Bargeld" },
];

/** Main accounts have the owner key as id (person id or "joint"). */
export const isMainAccount = (p: Project, id: string) => id === JOINT || p.persons.some((x) => x.id === id);

const ownerKey = (p: Project, owner: string) => (p.persons.some((x) => x.id === owner) ? owner : JOINT);

/** Owner key of an account (person id or "joint"). */
export function accountOwner(p: Project, id: string): string {
  if (isMainAccount(p, id)) return id;
  return ownerKey(p, p.accounts.find((a) => a.id === id)?.owner ?? JOINT);
}

/** Further accounts that are not archived. */
export const furtherAccounts = (p: Project) =>
  p.accounts
    .filter((a) => !a.archived && !isMainAccount(p, a.id))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

/** Account an entry is booked on: its account if it exists (not archived), else the owner's main account. */
export function accountOf(p: Project, owner: string, account?: string | null): string {
  if (account && (isMainAccount(p, account) || furtherAccounts(p).some((a) => a.id === account))) return account;
  return ownerKey(p, owner);
}

/** Display name of an account (as in packages/core/src/accounts.ts display_name). */
export function accountName(p: Project, id: string): string {
  const a = p.accounts.find((x) => x.id === id);
  if (a?.name?.trim()) return a.name.trim();
  if (id === JOINT) return "Gemeinschaftskonto";
  const owner = ownerName(p, accountOwner(p, id));
  const kind = ACCOUNT_KINDS.find((k) => k.value === (a?.kind ?? "giro"))?.label ?? "Konto";
  return `${kind} ${owner}`;
}

/** All accounts to choose from: main accounts, then further ones. */
export const accountOptions = (p: Project) => [
  ...p.persons.map((x) => ({ value: x.id, label: accountName(p, x.id) })),
  { value: JOINT, label: accountName(p, JOINT) },
  ...furtherAccounts(p).map((a) => ({ value: a.id, label: accountName(p, a.id) })),
];
