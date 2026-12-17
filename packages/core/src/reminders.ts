// Upcoming events for reminders (push / desktop notifications).
import { displayName, emptyAccount, forecast, nameOf } from "./accounts";
import { actuals } from "./actuals";
import { compute } from "./compute";
import { status as contractStatus } from "./contract";
import { addDays, addMonths, day, diffDays, firstOfMonth, month as monthOf, year as yearOf, ymOf, type IsoDate } from "./date";
import { buildPlan } from "./debt";
import { withDebits } from "./fuel";
import { monthHealth } from "./health";
import { accountOwner, INTERVAL_LABEL, JOINT, monthlyFactor, ownerKey, ownerName, RETURN_PREFIX, RETURNED_PREFIX } from "./model";
import { cmpStr, eur, round2 } from "./num";

export { eur };
import { balanceAt, goalInfo } from "./savings";
import { occurrencesBetween } from "./schedule";
import type { Booking, Contract, Project, Reminder } from "./types";

export type { Reminder };

const TRANSFER_REMINDER_DAYS = 3;
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

const pad = (n: number) => String(n).padStart(2, "0");
const dm = (d: IsoDate) => `${pad(day(d))}.${pad(monthOf(d))}.`;
const dmy = (d: IsoDate) => `${dm(d)}${yearOf(d)}`;
/** Rust `{}` of an f64 (no exponent for normal amounts, "-0" for negative zero). */
const num = (x: number) => (Object.is(x, -0) ? "-0" : String(x));

function when(date: IsoDate, today: IsoDate): string {
  const n = diffDays(date, today);
  return n === 0 ? "heute" : n === 1 ? "morgen" : `am ${dm(date)} (in ${n} Tagen)`;
}

/** Everything due within today..=today+days (plus monthly transfer and goal events). */
export function upcoming(project: Project, today: IsoDate, days: number): Reminder[] {
  const p = withDebits(project);
  const until = addDays(today, days);
  const out: Reminder[] = [];
  const owner = (o: string) => ownerKey(p, o);

  for (const d of p.debts) {
    const plan = buildPlan(d, today);
    for (const x of plan.payments.filter((x) => !x.paid && x.date >= today && x.date <= until)) {
      const what = d.kind === "loan" ? "Kreditrate" : d.kind === "installments" ? "Rate" : "Zahlung";
      out.push({
        key: `debt:${d.id}:${x.originalDate}`,
        kind: "debt",
        owner: owner(d.owner),
        title: `${what} ${when(x.date, today)}: ${d.name}`,
        body: `${eur(x.amount)} an ${d.provider} · ${ownerName(p, d.owner)}`,
        date: x.date,
        amount: x.amount,
      });
    }
  }

  for (const c of p.costs) {
    if (!["bimonthly", "quarterly", "halfyearly", "yearly", "once"].includes(c.interval)) continue;
    const from = c.interval === "once" ? addDays(today, 1) : today;
    for (const date of occurrencesBetween(c.startDate, c.endDate, c.interval, from, until))
      out.push({
        key: `cost:${c.id}:${date}`,
        kind: "cost",
        owner: owner(c.owner),
        title: `Fällig ${when(date, today)}: ${c.name}`,
        body: `${eur(c.amount)} (${INTERVAL_LABEL[c.interval]}) · ${ownerName(p, c.owner)}`,
        date,
        amount: c.amount,
      });
  }

  if (day(today) <= TRANSFER_REMINDER_DAYS) {
    const month = today.slice(0, 7);
    const summary = compute({ ...p, referenceMonth: month }, today);
    for (const x of summary.persons.filter((x) => x.transferDone == null && x.transferDue > 0.005)) {
      const carry = Math.abs(x.carryOver) >= 0.01 ? ` (inkl. Vortrag ${eur(x.carryOver)})` : "";
      out.push({
        key: `transfer:${month}:${x.id}`,
        kind: "transfer",
        owner: x.id,
        title: "Überweisung aufs Gemeinschaftskonto",
        body: `${x.name}: bitte ${eur(x.transferDue)} überweisen${carry}.`,
        date: today,
        amount: x.transferDue,
      });
    }
  }

  for (const s of p.savings) {
    const g = goalInfo(s, today);
    if (!g) continue;
    if (g.reached)
      out.push({
        key: `goal:${s.id}:reached:${num(round2(g.target))}`,
        kind: "goal",
        owner: owner(s.owner),
        title: `Sparziel erreicht: ${s.name} 🎉`,
        body: `${eur(balanceAt(s, today))} von ${eur(g.target)} angespart.`,
        date: today,
        amount: null,
      });
    else if (g.onTrack === false) {
      const need = g.neededPerMonth != null ? ` Nötig wären ${eur(g.neededPerMonth)} pro Monat.` : "";
      out.push({
        key: `goal:${s.id}:offtrack:${today.slice(0, 7)}`,
        kind: "goal",
        owner: owner(s.owner),
        title: `Sparziel in Gefahr: ${s.name}`,
        body: `Mit der aktuellen Rate wird ${eur(g.target)} nicht rechtzeitig erreicht.${need}`,
        date: today,
        amount: null,
      });
    }
  }

  const contracts: [string, string, string, Contract | null | undefined][] = [
    ...p.costs.map((e) => [e.id, e.name, e.owner, e.contract] as [string, string, string, Contract | null | undefined]),
    ...p.incomes.map((e) => [e.id, e.name, e.owner, e.contract] as [string, string, string, Contract | null | undefined]),
    ...p.debts.map((d) => [d.id, d.name, d.owner, d.contract] as [string, string, string, Contract | null | undefined]),
    ...p.savings.map((s) => [s.id, s.name, s.owner, s.contract] as [string, string, string, Contract | null | undefined]),
  ];
  for (const [id, name, own, c] of contracts) {
    if (!c) continue;
    const st = contractStatus(c, today, 0);
    if (st.noticeBy && st.nextEnd) {
      const by = st.noticeBy;
      const left = diffDays(by, today);
      const stage = left <= 7 ? 7 : left <= 30 ? 30 : null;
      if (stage != null) {
        const m = c.renewalMonths;
        const renew = m != null ? `, sonst verlängert er sich um ${m} Monat${m === 1 ? "" : "e"}` : "";
        out.push({
          key: `notice:${id}:${by}:${stage}`,
          kind: "contract",
          owner: owner(own),
          title: `Kündigungsfrist ${when(by, today)}: ${name}`,
          body: `Vertragsende ${dmy(st.nextEnd)}. Kündigen bis ${dmy(by)}${renew}.`,
          date: by,
          amount: null,
        });
      }
    }
    const f = c.fixedRateUntil;
    if (f && f >= today && diffDays(f, today) <= 90)
      out.push({
        key: `fixedrate:${id}:${f}`,
        kind: "contract",
        owner: owner(own),
        title: `Zinsbindung endet ${when(f, today)}: ${name}`,
        body: "Zeit, Anschlussfinanzierung oder Sondertilgung zu planen.",
        date: f,
        amount: null,
      });
  }

  return out.sort((a, b) => cmpStr(a.date, b.date) || cmpStr(a.key, b.key));
}

/** Summary of the previous month, on the first days of a month. */
export function monthSummary(p: Project, today: IsoDate): Reminder | null {
  if (day(today) > TRANSFER_REMINDER_DAYS || !p.persons.length) return null;
  const prev = addDays(firstOfMonth(today), -1);
  const y = yearOf(prev);
  const m = monthOf(prev);
  const key = ymOf(y, m);
  const s = compute({ ...p, referenceMonth: key }, today);
  const parts: string[] = [];
  const short = s.persons.filter((x) => x.rest < -0.005).map((x) => `${x.name} fehlten ${eur(-x.rest)}`);
  parts.push(short.length ? short.join(", ") : "Plan ist aufgegangen");
  const transfers = s.persons.map((x) => {
    const t = x.transferDone;
    if (t) return t.difference <= 0.005 ? `${x.name} ✓` : `${x.name} ${eur(t.difference)} offen`;
    return x.transferDue > 0.005 ? `${x.name} nicht eingetragen` : `${x.name} ✓`;
  });
  parts.push(`Überweisungen: ${transfers.join(", ")}`);
  const a = actuals(p, y, m, today);
  if (a.accountsWithData.length) {
    const over: [string, number][] = [];
    for (const r of a.rows) {
      const limit = r.budget ?? r.plan;
      const diff = r.actual - limit;
      if (limit > 0 && diff > 20 && diff > limit * 0.1) over.push([r.category, diff]);
    }
    over.sort((x, z) => z[1] - x[1]);
    if (over.length) parts.push(over.slice(0, 2).map(([c, d]) => `${c} ${eur(d)} drüber`).join(", "));
  }
  return { key: `summary:${key}`, kind: "summary", owner: JOINT, title: `Dein ${MONTHS[m - 1]} in finanzbear`, body: parts.join(" · "), date: today, amount: null };
}

/** Reminder to close the previous month, from the 2nd on, when something is open. */
export function monthClose(p: Project, today: IsoDate): Reminder | null {
  const d = day(today);
  if (d < 2 || d > TRANSFER_REMINDER_DAYS + 2) return null;
  const prev = addDays(firstOfMonth(today), -1);
  const y = yearOf(prev);
  const m = monthOf(prev);
  const h = monthHealth(p, y, m, today);
  if (!h.hasData || h.done) return null;
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const parts: string[] = [];
  if (h.open.length) parts.push(n(h.open.length, "Buchung offen", "Buchungen offen"));
  if (h.deviations.length) parts.push(n(h.deviations.length, "Betrag weicht ab", "Beträge weichen ab"));
  if (h.missing.length) parts.push(n(h.missing.length, "Zahlung fehlt", "Zahlungen fehlen"));
  return { key: `close:${ymOf(y, m)}`, kind: "close", owner: JOINT, title: `${MONTHS[m - 1]} abschließen`, body: parts.join(", "), date: today, amount: null };
}

/** "Bald abbezahlt": last open regular payment within the next five weeks. */
export function milestones(p: Project, today: IsoDate): Reminder[] {
  const out: Reminder[] = [];
  for (const d of p.debts.filter((d) => d.kind === "loan" || d.kind === "installments")) {
    const plan = buildPlan(d, today);
    const open = plan.payments.filter((x) => !x.paid && !x.extra);
    const last = open[open.length - 1];
    if (!last || open.length > 2) continue;
    if (last.date < today || last.date > addDays(today, 35)) continue;
    const rate = (open[0]?.amount ?? 0) * monthlyFactor(d.interval);
    const freeFrom = addMonths(firstOfMonth(last.date), 1);
    out.push({
      key: `milestone:${d.id}:${last.date}`,
      kind: "milestone",
      owner: ownerKey(p, d.owner),
      title: `${d.name} bald abbezahlt`,
      body: `Letzte Rate ${when(last.date, today)} – ab ${MONTHS[monthOf(freeFrom) - 1]} sind ${eur(rate)} im Monat frei. Tipp: unter Kredite & Raten als Schneeball-Planspiel in den nächsten Kredit stecken.`,
      date: last.date,
      amount: round2(rate),
    });
  }
  return out;
}

/** "Dauerauftrag anpassen": from the 20th, when next month's share changes by ≥ 5 €. */
export function transferChange(p: Project, today: IsoDate): Reminder[] {
  if (day(today) < 20 || !p.persons.length) return [];
  const thisMonth = today.slice(0, 7);
  const nextDay = addMonths(firstOfMonth(today), 1);
  const next = nextDay.slice(0, 7);
  const base = { ...p, transfers: [] };
  const share = (month: string) => compute({ ...base, referenceMonth: month }, today).persons;
  const now = share(thisMonth);
  const then = share(next);
  const out: Reminder[] = [];
  for (let i = 0; i < Math.min(now.length, then.length); i++) {
    const a = now[i];
    const b = then[i];
    const diff = b.transfer - a.transfer;
    if (Math.abs(diff) < 5) continue;
    out.push({
      key: `transfer-change:${b.id}:${next}`,
      kind: "transfer-change",
      owner: b.id,
      title: "Dauerauftrag anpassen",
      body: `${b.name}: ab ${MONTHS[monthOf(nextDay) - 1]} ${eur(b.transfer)} statt ${eur(a.transfer)} aufs Gemeinschaftskonto (${diff > 0 ? "+" : "−"}${eur(Math.abs(diff))}).`,
      date: nextDay,
      amount: round2(b.transfer),
    });
  }
  return out;
}

/** Words in bank bookings worth a warning (lower case) → what they mean. */
export const ALERTS: [string, string][] = [
  ["rücklastschrift", "Rücklastschrift"],
  ["ruecklastschrift", "Rücklastschrift"],
  ["rückbelastung", "Rücklastschrift"],
  ["rueckbelastung", "Rücklastschrift"],
  ["lastschriftrückgabe", "Rücklastschrift"],
  ["mahngebühr", "Mahnung"],
  ["mahnung", "Mahnung"],
  ["zahlungserinnerung", "Mahnung"],
  ["inkasso", "Inkasso"],
];

/** Names of the planned payments a return booking reverted (paired by detectReturns), else empty. */
function revertedPayments(p: Project, b: Booking): string[] {
  const m = b.matched ?? "";
  if (!m.startsWith(RETURN_PREFIX)) return [];
  const original = p.bookings.find((x) => x.id === m.slice(RETURN_PREFIX.length) && x.matched === `${RETURNED_PREFIX}${b.id}`);
  return (original?.also ?? []).map((id) => nameOf(p, id) ?? "").filter((n) => n !== "");
}

/** Returned direct debits, dunning, collection in the last week's bank bookings. */
export function bankAlerts(p: Project, today: IsoDate): Reminder[] {
  const since = addDays(today, -7);
  const out: Reminder[] = [];
  for (const b of p.bookings.filter((b) => b.date >= since && (b.source ?? "manual") !== "manual")) {
    const payee = b.payee ?? "";
    const purpose = b.purpose ?? "";
    const text = `${payee} ${purpose}`.toLowerCase();
    const reverted = revertedPayments(p, b);
    const hit = ALERTS.find(([w]) => text.includes(w)) ?? ((b.matched ?? "").startsWith(RETURN_PREFIX) ? ["", "Rücklastschrift"] : undefined);
    if (!hit) continue;
    const who = payee.trim() === "" ? purpose.trim() : payee.trim();
    const acc = p.accounts.find((a) => a.id === b.account) ?? emptyAccount(b.account);
    const ao = accountOwner(p, b.account);
    out.push({
      key: `alert:${b.id}`,
      kind: "alert",
      owner: ao,
      title: `Achtung: ${hit[1]}`,
      body: reverted.length
        ? `Rücklastschrift: ${reverted.join(", ")} ${eur(Math.abs(b.amount))} zurückgebucht – Zahlung nachholen.`
        : `${eur(Math.abs(b.amount))} ${who === "" ? "" : `„${Array.from(who).slice(0, 60).join("")}“`} am ${dm(b.date)} auf ${displayName(acc, ownerName(p, ao))} – bitte prüfen, bevor weitere Kosten entstehen.`,
      date: b.date,
      amount: round2(b.amount),
    });
  }
  return out;
}

/** Accounts that drop below zero within the next two weeks. */
export function forecastWarnings(p: Project, today: IsoDate): Reminder[] {
  return forecast(p, today, 14)
    .filter((f) => f.negativeFrom != null)
    .map((f) => ({
      key: `forecast:${f.account}:${f.negativeFrom}`,
      kind: "forecast",
      owner: accountOwner(p, f.account),
      title: `${f.name} läuft ins Minus`,
      body: `Laut Plan ab ${dm(f.negativeFrom!)} im Minus – tiefster Stand ${f.min < 0 ? `-${eur(f.min)}` : eur(f.min)} am ${dm(f.minDate)}.`,
      date: f.negativeFrom!,
      amount: round2(f.min),
    }));
}

export const isFor = (r: Reminder, person: string | null): boolean => r.owner === JOINT || (person != null && r.owner === person);
