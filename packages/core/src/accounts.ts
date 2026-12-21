// Bank accounts and their executed bookings: the plan books costs, incomes, instalments,
// saving rates and the monthly transfers on their due date; real bookings come from
// statements, the bank or by hand. Within an imported statement period the statement is
// the truth. Balances are anchored to a known balance.
import { compute } from "./compute";
import { getLang, type Lang } from "./i18n";
import { accountKindLabel, msg } from "./messages";
import { addDays, date as mkDate, diffDays, isIsoDate, month as monthOf, year as yearOf, ymOf, type IsoDate } from "./date";
import { buildPlan, refinancePayoffs } from "./debt";
import { withDebits } from "./fuel";
import { ACCOUNT_KIND_LABEL, accountOf, accountOwner, covers, isMainAccount, isReturnPair, JOINT, JOINT_NAME, ownerName } from "./model";
import { cmpStr, dedup, minByFirst, round2 } from "./num";
import { expected, matchId } from "./reconcile";
import { rateBookings } from "./savings";
import { monthBounds } from "./schedule";
import type { Account, AccountLedger, AccountStatus, Booking, Forecast, LedgerRow, Project, RowStatus } from "./types";

export const NO_MATCH = "none";
export const INTERNAL = "Umbuchung";

const counts = (s: RowStatus) => s !== "upcoming" && s !== "missing";

export function emptyAccount(id: string): Account {
  return {
    id,
    owner: "",
    kind: "giro",
    identifiers: [],
    internalPatterns: [],
    fundedBy: null,
    settlementDay: null,
    archived: false,
    order: 0,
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
  } as Account;
}

/** Main accounts (persons, then joint), then further non-archived ones (order, name, id). */
export function accounts(p: Project): [Account, string][] {
  const stored = (id: string) => p.accounts.find((a) => a.id === id) ?? emptyAccount(id);
  const out: [Account, string][] = p.persons.map((x) => [stored(x.id), x.name]);
  out.push([stored(JOINT), getLang() === "de" ? JOINT_NAME : msg(getLang(), "joint")]);
  const further = p.accounts
    .filter((a) => !a.archived && !isMainAccount(p, a.id))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || cmpStr(a.name ?? "", b.name ?? "") || cmpStr(a.id, b.id));
  for (const a of further) out.push([a, ownerName(p, accountOwner(p, a.id))]);
  return out;
}

export function displayName(a: Account, owner: string, lang: Lang = getLang()): string {
  const n = (a.name ?? "").trim();
  if (n) return n;
  if (lang === "en") {
    if (a.id === JOINT) return "Joint account";
    return `${owner}'s ${accountKindLabel(a.kind ?? "giro", "en").toLowerCase()}`;
  }
  if (a.id === JOINT) return "Gemeinschaftskonto";
  if ((a.kind ?? "giro") === "giro") return `Girokonto ${owner}`;
  return `${ACCOUNT_KIND_LABEL[a.kind ?? "giro"]} ${owner}`;
}

export interface Planned {
  id: string;
  account: string;
  date: IsoDate;
  amount: number;
  name: string;
  kind: string;
  entity: string;
  recurring: boolean;
  done: boolean;
}

const nextMonth = (y: number, m: number): [number, number] => (m === 12 ? [y + 1, 1] : [y, m + 1]);

export function planned(p: Project, from: IsoDate, to: IsoDate): Planned[] {
  const out: Planned[] = expected(p, from, to).map((e) => ({
    id: matchId(e),
    account: e.account,
    date: e.date,
    amount: e.kind === "income" ? e.amount : -e.amount,
    kind: e.kind === "income" ? "income" : e.kind === "debt" ? "debt" : "cost",
    name: e.name,
    entity: e.entity,
    recurring: e.recurring,
    done: false,
  }));

  const payoffs = refinancePayoffs(p.debts);
  for (const d of p.debts) {
    const account = accountOf(p, d.owner, d.account);
    for (const pay of buildPlan(d, to).payments.filter((x) => x.extra && x.date >= from && x.date <= to)) {
      if (payoffs.has(`${d.id}|${pay.date}`)) continue;
      out.push({ id: `extra:${d.id}:${pay.date}`, account, date: pay.date, amount: -round2(pay.amount), name: `${d.name} · Sondertilgung`, kind: "debt", entity: d.id, recurring: false, done: false });
    }
  }

  for (const s of p.savings) {
    const account = accountOf(p, s.owner, s.account);
    for (const d of rateBookings(s, from, to))
      out.push({ id: `saving:${s.id}:${d}`, account, date: d, amount: -round2(s.rate), name: s.name, kind: "saving", entity: s.id, recurring: true, done: false });
    for (const key of Object.keys(s.transactions ?? {}).sort()) {
      const t = s.transactions[key];
      if (t.date < from || t.date > to) continue;
      out.push({
        id: `saving:${s.id}:${key}`,
        account,
        date: t.date,
        amount: -round2(t.amount),
        name: (t.note ?? "").trim() === "" ? s.name : `${s.name} · ${(t.note ?? "").trim()}`,
        kind: "saving",
        entity: s.id,
        recurring: false,
        done: true,
      });
    }
  }

  if (p.persons.length > 0) {
    const base: Project = { ...p, transfers: [], bookings: [], matches: [] };
    let [y, m] = [yearOf(from), monthOf(from)];
    while (monthBounds(y, m)[0] <= to) {
      const key = ymOf(y, m);
      let shares: [string, number][] | null = null;
      for (const x of p.persons) {
        const record = p.transfers.find((t) => t.person === x.id && t.month === key);
        let date: IsoDate, amount: number, done: boolean;
        if (record) [date, amount, done] = [record.date, round2(record.amount), true];
        else {
          shares ??= compute({ ...base, referenceMonth: key }, from).persons.map((s) => [s.id, s.transfer] as [string, number]);
          amount = shares.find(([id]) => id === x.id)?.[1] ?? 0;
          date = monthBounds(y, m)[0];
          done = false;
        }
        if (Math.abs(amount) < 0.005 || date < from || date > to) continue;
        const id = `transfer:${x.id}:${key}`;
        const name = msg(getLang(), "transfer.name", { name: x.name });
        for (const [account, sign] of [
          [x.id, -1],
          [JOINT, 1],
        ] as [string, number][])
          out.push({ id, account, date, amount: sign * amount, name, kind: "transfer", entity: x.id, recurring: true, done });
      }
      [y, m] = nextMonth(y, m);
    }
  }
  out.push(...funding(p, out, from, to));
  return out;
}

/** Money moving to credit cards (monthly settlement) and PayPal (per purchase). */
function funding(p: Project, rows: Planned[], from: IsoDate, to: IsoDate): Planned[] {
  const out: Planned[] = [];
  for (const a of p.accounts.filter((x) => !x.archived && (x.kind === "paypal" || x.kind === "credit"))) {
    const f = a.fundedBy;
    const src = f && f !== a.id && (isMainAccount(p, f) || p.accounts.some((x) => x.id === f && !x.archived)) ? f : null;
    if (!src) continue;
    const name = displayName(a, ownerName(p, accountOwner(p, a.id)));
    const push = (date: IsoDate, amount: number, id: string) => {
      for (const [account, sign] of [
        [src, -1],
        [a.id, 1],
      ] as [string, number][])
        out.push({ id, account, date, amount: sign * amount, name: `${name} · Abbuchung`, kind: "transfer", entity: a.id, recurring: false, done: false });
    };
    if (a.kind === "paypal") {
      for (const r of rows.filter((r) => r.account === a.id && r.amount < 0)) push(r.date, -r.amount, `fund:${a.id}:${r.id}`);
      continue;
    }
    const dd = Math.min(Math.max(a.settlementDay ?? 1, 1), 28);
    let [y, m] = [yearOf(from), monthOf(from)];
    while (monthBounds(y, m)[0] <= to) {
      const date = mkDate(y, m, dd);
      const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
      const [pf, pl] = monthBounds(py, pm);
      const spent = plannedOutflows(p, a.id, pf, pl);
      if (date >= from && date <= to && spent > 0.005) push(date, round2(spent), `fund:${a.id}:${ymOf(y, m)}`);
      [y, m] = nextMonth(y, m);
    }
  }
  return out;
}

function plannedOutflows(p: Project, account: string, from: IsoDate, to: IsoDate): number {
  return expected(p, from, to)
    .filter((e) => e.account === account && e.kind !== "income")
    .reduce((a, e) => a + e.amount, -0);
}

const utf8Len = (s: string) => new TextEncoder().encode(s).length;

const normId = (s: string) => s.replace(/\s/g, "").toUpperCase();

/** Normalised IBANs and identifiers of the plan's own accounts. */
export function ownIds(p: Project): Set<string> {
  const out = new Set<string>();
  for (const a of p.accounts) {
    const iban = normId(a.iban ?? "");
    if (iban.length >= 15) out.add(iban);
    for (const i of a.identifiers ?? []) {
      const n = normId(i);
      if (n.length >= 4) out.add(n);
    }
  }
  return out;
}

/** A booking moving money between own accounts (no spending, no income). */
export function isInternal(p: Project, own: Set<string>, b: Booking): boolean {
  if (b.category === INTERNAL || (b.matched ?? "").startsWith("transfer:")) return true;
  if (b.counterIban && own.has(normId(b.counterIban))) return true;
  const text = `${b.payee} ${b.purpose}`.toLowerCase();
  return p.accounts
    .filter((a) => a.id !== b.account && !a.archived)
    .flatMap((a) => a.internalPatterns ?? [])
    .map((x) => x.trim().toLowerCase())
    .some((x) => utf8Len(x) >= 3 && text.includes(x));
}

export function covered(a: Account, d: IsoDate): boolean {
  return Object.entries(a.statements ?? {}).some(([from, to]) => isIsoDate(from) && from <= d && d <= to);
}

/** The planned payment a booking is assigned to (not "none", not a returned debit / its return). */
export const matchedOf = (b: Booking): string | null => (b.matched && b.matched !== NO_MATCH && !isReturnPair(b.matched) ? b.matched : null);

/** `<kind>:<entity>:<due>` → [kind, entity]; entity ids may contain colons. */
export function splitId(id: string): [string, string] | null {
  const i = id.indexOf(":");
  if (i < 0) return null;
  const kind = id.slice(0, i);
  const rest = id.slice(i + 1);
  const j = rest.lastIndexOf(":");
  if (j < 0) return null;
  return [kind, rest.slice(0, j)];
}

/** Name of a planned payment (`<kind>:<entity>:<due>`), null if unknown. */
export function nameOf(p: Project, id: string): string | null {
  const s = splitId(id);
  if (!s) return null;
  const [kind, entity] = s;
  switch (kind) {
    case "cost":
      return withDebits(p).costs.find((e) => e.id === entity)?.name ?? null;
    case "income":
      return p.incomes.find((e) => e.id === entity)?.name ?? null;
    case "debt":
      return p.debts.find((d) => d.id === entity)?.name ?? null;
    case "saving":
      return p.savings.find((x) => x.id === entity)?.name ?? null;
    case "transfer": {
      const x = p.persons.find((q) => q.id === entity);
      return x ? msg(getLang(), "transfer.name", { name: x.name }) : null;
    }
    default:
      return null;
  }
}

/** Accounts and their executed bookings within from..=to. */
export function ledger(p: Project, from: IsoDate, to: IsoDate, today: IsoDate): AccountLedger {
  const list = accounts(p);
  const ids = new Set(list.map(([a]) => a.id));
  const monthEnd = monthBounds(yearOf(today), monthOf(today))[1];
  const anchors = list.map(([a]) => a.balanceDate).filter((d): d is IsoDate => !!d);
  const start = [...anchors, from].reduce((a, b) => (b < a ? b : a));
  const end = [...anchors, to, monthEnd].reduce((a, b) => (b > a ? b : a));

  const real = p.bookings.filter((b) => ids.has(b.account));
  const booked = new Set(real.flatMap((b) => covers(b).map((m) => `${b.account}\u0000${m}`)));
  const bookedAnywhere = new Set(real.flatMap((b) => covers(b)).filter((m) => !m.startsWith("transfer:")));

  const rows: LedgerRow[] = [];
  for (const b of real.filter((x) => x.date >= start && x.date <= end)) {
    const m = matchedOf(b);
    const status: RowStatus = m ? "confirmed" : (b.source ?? "manual") === "manual" ? "manual" : "bank";
    const plannedName = m ? nameOf(p, m) : null;
    const detail = [(b.payee ?? "").trim(), (b.purpose ?? "").trim()].filter((x) => x).join(" · ");
    const sid = m ? splitId(m) : null;
    rows.push({
      id: b.id,
      account: b.account,
      date: b.date,
      amount: round2(b.amount),
      name: plannedName ?? ((b.payee ?? "").trim() === "" ? (b.purpose ?? "") : (b.payee ?? "")),
      detail,
      kind: (sid ? sid[0] : "booking") as LedgerRow["kind"],
      status,
      entity: sid ? sid[1] : null,
      booking: b.id,
      balance: null,
    });
  }
  const stored = new Map(list.map(([a]) => [a.id, a]));
  for (const pl of planned(p, start, end)) {
    const account = stored.get(pl.account);
    if (!account) continue;
    if (booked.has(`${pl.account}\u0000${pl.id}`) || bookedAnywhere.has(pl.id)) continue;
    const legacy = p.matches.find((x) => x.id === pl.id);
    let date: IsoDate, amount: number, status: RowStatus;
    if (legacy) [date, amount, status] = [legacy.txDate, round2(legacy.amount), "confirmed"];
    else if (covered(account, pl.date)) {
      if (!pl.recurring || pl.kind === "transfer" || pl.kind === "saving") continue;
      [date, amount, status] = [pl.date, pl.amount, "missing"];
    } else if (pl.date > today) [date, amount, status] = [pl.date, pl.amount, "upcoming"];
    else [date, amount, status] = [pl.date, pl.amount, pl.done ? "confirmed" : "planned"];
    rows.push({ id: pl.id, account: pl.account, date, amount, name: pl.name, detail: "", kind: pl.kind as LedgerRow["kind"], status, entity: pl.entity, booking: null, balance: null });
  }
  rows.sort((a, b) => cmpStr(a.date, b.date) || b.amount - a.amount || cmpStr(a.name, b.name) || cmpStr(a.id, b.id));

  const statuses: AccountStatus[] = [];
  for (const [a, owner] of list) {
    const mine = rows.map((r, i) => [r, i] as const).filter(([r]) => r.account === a.id).map(([, i]) => i);
    let balance: number | null = null;
    let atMonthEnd: number | null = null;
    if (a.balance != null && a.balanceDate) {
      const known = a.balance;
      const day = a.balanceDate;
      const before = mine.filter((i) => rows[i].date <= day);
      const after = mine.filter((i) => rows[i].date > day);
      let back = known;
      for (const i of [...before].reverse()) {
        rows[i].balance = round2(back);
        if (counts(rows[i].status)) back -= rows[i].amount;
      }
      let fwd = known;
      let now = known;
      for (const i of after) {
        if (counts(rows[i].status) || rows[i].status === "upcoming") fwd += rows[i].amount;
        if (rows[i].date <= today && counts(rows[i].status)) now = fwd;
        rows[i].balance = round2(fwd);
      }
      balance = round2(day > today ? known : now);
      atMonthEnd = round2(day >= monthEnd ? known : fwd);
    }
    let incoming = 0;
    let outgoing = 0;
    for (const i of mine) {
      const r = rows[i];
      if (r.date < from || r.date > to || !counts(r.status)) continue;
      if (r.amount >= 0) incoming += r.amount;
      else outgoing -= r.amount;
    }
    const ends = Object.values(a.statements ?? {});
    statuses.push({
      id: a.id,
      name: displayName(a, owner),
      ownerName: owner,
      bank: a.bank ?? "",
      iban: a.iban ?? "",
      balance,
      monthEnd: atMonthEnd,
      balanceDate: a.balanceDate ?? null,
      coveredUntil: ends.length ? ends.reduce((x, y) => (y > x ? y : x)) : null,
      incoming: round2(incoming),
      outgoing: round2(outgoing),
    });
  }
  return { accounts: statuses, rows: rows.filter((r) => r.date >= from && r.date <= to) };
}

/** Usual deviation from the plan in € per month drained (average of the last three full months). */
function variableSpending(p: Project, account: string, today: IsoDate): number {
  const own = p.bookings.filter((b) => b.account === account).map((b) => b.date);
  if (own.length === 0) return 0;
  const recurring = p.incomes.filter((e) => e.interval !== "once").map((e) => e.startDate);
  if (recurring.length === 0) return 0;
  const minOf = (xs: IsoDate[]) => xs.reduce((a, b) => (b < a ? b : a));
  const firstBooking = minOf(own);
  const planFrom = minOf(recurring);
  const first = firstBooking > planFrom ? firstBooking : planFrom;
  let total = 0;
  let months = 0;
  let [y, m] = [yearOf(today), monthOf(today)];
  for (let i = 0; i < 3; i++) {
    [y, m] = m === 1 ? [y - 1, 12] : [y, m - 1];
    const [from, to] = monthBounds(y, m);
    if (first > from) break;
    const actual = p.bookings.filter((b) => b.account === account && b.date >= from && b.date <= to).reduce((a, b) => a + b.amount, -0);
    const plan = planned(p, from, to)
      .filter((x) => x.account === account)
      .reduce((a, x) => a + x.amount, -0);
    total += plan - actual;
    months++;
  }
  return months === 0 ? 0 : round2(total / months);
}

/** Expected balance of every account with a known balance over the next `days` days. */
export function forecast(p: Project, today: IsoDate, days: number): Forecast[] {
  const to = addDays(today, days);
  const l = ledger(p, addDays(today, 1), to, today);
  const out: Forecast[] = [];
  for (const a of l.accounts) {
    if (a.balance === null) continue;
    const start = a.balance;
    const variable = variableSpending(p, a.id, today);
    const perDay = (variable * 12) / 365;
    const rows = l.rows.filter((r) => r.account === a.id && r.status === "upcoming");
    let dates = rows.map((r) => r.date);
    if (perDay !== 0) for (let w = 1; w <= Math.floor(days / 7); w++) dates.push(addDays(today, w * 7));
    dates.sort();
    dates = dedup(dates);
    const points = [{ date: today, balance: start }];
    for (const d of dates) {
      const plan = rows.filter((r) => r.date <= d).reduce((x, r) => x + r.amount, -0);
      const drained = perDay * diffDays(d, today);
      points.push({ date: d, balance: round2(start + plan - drained) });
    }
    const low = minByFirst(points, (x) => x.balance)!;
    out.push({
      account: a.id,
      name: a.name,
      points,
      min: low.balance,
      minDate: low.date,
      negativeFrom: points.find((x) => x.balance < 0)?.date ?? null,
      variablePerMonth: variable,
    });
  }
  return out;
}
