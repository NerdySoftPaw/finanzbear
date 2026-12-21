// Upcoming events for reminders (push / desktop notifications).
import { displayName, emptyAccount, forecast, nameOf } from "./accounts";
import { actuals } from "./actuals";
import { compute } from "./compute";
import { status as contractStatus } from "./contract";
import { addDays, addMonths, day, diffDays, firstOfMonth, month as monthOf, year as yearOf, ymOf, type IsoDate } from "./date";
import { buildPlan } from "./debt";
import { withDebits } from "./fuel";
import { monthHealth } from "./health";
import { accountOwner, JOINT, monthlyFactor, ownerKey, ownerName, RETURN_PREFIX, RETURNED_PREFIX } from "./model";
import { getLang, type Lang } from "./i18n";
import { dayMonth, dayMonthYear, intervalLabel, money, monthName, msg } from "./messages";
import { cmpStr, eur, round2 } from "./num";

export { eur };
import { balanceAt, goalInfo } from "./savings";
import { occurrencesBetween } from "./schedule";
import type { Booking, Contract, Project, Reminder } from "./types";

export type { Reminder };

const TRANSFER_REMINDER_DAYS = 3;

/** Rust `{}` of an f64 (no exponent for normal amounts, "-0" for negative zero). */
const num = (x: number) => (Object.is(x, -0) ? "-0" : String(x));

// Texts: core/src/messages.ts. Every function takes the language last (default: the device's).
function when(date: IsoDate, today: IsoDate, lang: Lang): string {
  const n = diffDays(date, today);
  return n === 0 ? msg(lang, "when.today") : n === 1 ? msg(lang, "when.tomorrow") : msg(lang, "when.in", { date: dayMonth(date, lang), n });
}
/** Person name, or "Gemeinsam"/"Joint". */
const ownerLabel = (p: Project, o: string, lang: Lang) => (p.persons.some((x) => x.id === o) ? ownerName(p, o) : msg(lang, "joint"));

/** Everything due within today..=today+days (plus monthly transfer and goal events). */
export function upcoming(project: Project, today: IsoDate, days: number, lang: Lang = getLang()): Reminder[] {
  const p = withDebits(project);
  const until = addDays(today, days);
  const out: Reminder[] = [];
  const owner = (o: string) => ownerKey(p, o);
  const eur = (v: number) => money(v, lang);

  for (const d of p.debts) {
    const plan = buildPlan(d, today);
    for (const x of plan.payments.filter((x) => !x.paid && x.date >= today && x.date <= until)) {
      const what = msg(lang, d.kind === "loan" ? "rem.debt.loan" : d.kind === "installments" ? "rem.debt.installments" : "rem.debt.other");
      out.push({
        key: `debt:${d.id}:${x.originalDate}`,
        kind: "debt",
        owner: owner(d.owner),
        title: msg(lang, "rem.debt.title", { what, when: when(x.date, today, lang), name: d.name }),
        body: msg(lang, "rem.debt.body", { amount: eur(x.amount), provider: d.provider, owner: ownerLabel(p, d.owner, lang) }),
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
        title: msg(lang, "rem.cost.title", { when: when(date, today, lang), name: c.name }),
        body: msg(lang, "rem.cost.body", { amount: eur(c.amount), interval: intervalLabel(c.interval, lang), owner: ownerLabel(p, c.owner, lang) }),
        date,
        amount: c.amount,
      });
  }

  if (day(today) <= TRANSFER_REMINDER_DAYS) {
    const month = today.slice(0, 7);
    const summary = compute({ ...p, referenceMonth: month }, today);
    for (const x of summary.persons.filter((x) => x.transferDone == null && x.transferDue > 0.005)) {
      const carry = Math.abs(x.carryOver) >= 0.01 ? msg(lang, "rem.transfer.carry", { amount: eur(x.carryOver) }) : "";
      out.push({
        key: `transfer:${month}:${x.id}`,
        kind: "transfer",
        owner: x.id,
        title: msg(lang, "rem.transfer.title"),
        body: msg(lang, "rem.transfer.body", { name: x.name, amount: eur(x.transferDue), carry }),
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
        title: msg(lang, "rem.goal.reached.title", { name: s.name }),
        body: msg(lang, "rem.goal.reached.body", { balance: eur(balanceAt(s, today)), target: eur(g.target) }),
        date: today,
        amount: null,
      });
    else if (g.onTrack === false) {
      const need = g.neededPerMonth != null ? msg(lang, "rem.goal.risk.need", { amount: eur(g.neededPerMonth) }) : "";
      out.push({
        key: `goal:${s.id}:offtrack:${today.slice(0, 7)}`,
        kind: "goal",
        owner: owner(s.owner),
        title: msg(lang, "rem.goal.risk.title", { name: s.name }),
        body: msg(lang, "rem.goal.risk.body", { target: eur(g.target), need }),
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
        const renew = m != null ? msg(lang, "rem.notice.renew", { count: m }) : "";
        out.push({
          key: `notice:${id}:${by}:${stage}`,
          kind: "contract",
          owner: owner(own),
          title: msg(lang, "rem.notice.title", { when: when(by, today, lang), name }),
          body: msg(lang, "rem.notice.body", { end: dayMonthYear(st.nextEnd, lang), by: dayMonthYear(by, lang), renew }),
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
        title: msg(lang, "rem.fixedRate.title", { when: when(f, today, lang), name }),
        body: msg(lang, "rem.fixedRate.body"),
        date: f,
        amount: null,
      });
  }

  return out.sort((a, b) => cmpStr(a.date, b.date) || cmpStr(a.key, b.key));
}

/** Summary of the previous month, on the first days of a month. */
export function monthSummary(p: Project, today: IsoDate, lang: Lang = getLang()): Reminder | null {
  const eur = (v: number) => money(v, lang);
  if (day(today) > TRANSFER_REMINDER_DAYS || !p.persons.length) return null;
  const prev = addDays(firstOfMonth(today), -1);
  const y = yearOf(prev);
  const m = monthOf(prev);
  const key = ymOf(y, m);
  const s = compute({ ...p, referenceMonth: key }, today);
  const parts: string[] = [];
  const short = s.persons.filter((x) => x.rest < -0.005).map((x) => msg(lang, "rem.summary.short", { name: x.name, amount: eur(-x.rest) }));
  parts.push(short.length ? short.join(", ") : msg(lang, "rem.summary.ok"));
  const transfers = s.persons.map((x) => {
    const t = x.transferDone;
    if (t) return t.difference <= 0.005 ? msg(lang, "rem.summary.transferOk", { name: x.name }) : msg(lang, "rem.summary.transferOpen", { name: x.name, amount: eur(t.difference) });
    return x.transferDue > 0.005 ? msg(lang, "rem.summary.transferMissing", { name: x.name }) : msg(lang, "rem.summary.transferOk", { name: x.name });
  });
  parts.push(msg(lang, "rem.summary.transfers", { list: transfers.join(", ") }));
  const a = actuals(p, y, m, today);
  if (a.accountsWithData.length) {
    const over: [string, number][] = [];
    for (const r of a.rows) {
      const limit = r.budget ?? r.plan;
      const diff = r.actual - limit;
      if (limit > 0 && diff > 20 && diff > limit * 0.1) over.push([r.category, diff]);
    }
    over.sort((x, z) => z[1] - x[1]);
    if (over.length) parts.push(over.slice(0, 2).map(([c, d]) => msg(lang, "rem.summary.over", { category: c, amount: eur(d) })).join(", "));
  }
  return { key: `summary:${key}`, kind: "summary", owner: JOINT, title: msg(lang, "rem.summary.title", { month: monthName(m, lang) }), body: parts.join(" · "), date: today, amount: null };
}

/** Reminder to close the previous month, from the 2nd on, when something is open. */
export function monthClose(p: Project, today: IsoDate, lang: Lang = getLang()): Reminder | null {
  const d = day(today);
  if (d < 2 || d > TRANSFER_REMINDER_DAYS + 2) return null;
  const prev = addDays(firstOfMonth(today), -1);
  const y = yearOf(prev);
  const m = monthOf(prev);
  const h = monthHealth(p, y, m, today);
  if (!h.hasData || h.done) return null;
  const parts: string[] = [];
  if (h.open.length) parts.push(msg(lang, "rem.close.open", { count: h.open.length }));
  if (h.deviations.length) parts.push(msg(lang, "rem.close.deviations", { count: h.deviations.length }));
  if (h.missing.length) parts.push(msg(lang, "rem.close.missing", { count: h.missing.length }));
  return { key: `close:${ymOf(y, m)}`, kind: "close", owner: JOINT, title: msg(lang, "rem.close.title", { month: monthName(m, lang) }), body: parts.join(", "), date: today, amount: null };
}

/** "Bald abbezahlt": last open regular payment within the next five weeks. */
export function milestones(p: Project, today: IsoDate, lang: Lang = getLang()): Reminder[] {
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
      title: msg(lang, "rem.milestone.title", { name: d.name }),
      body: msg(lang, "rem.milestone.body", { when: when(last.date, today, lang), month: monthName(monthOf(freeFrom), lang), amount: money(rate, lang) }),
      date: last.date,
      amount: round2(rate),
    });
  }
  return out;
}

/** "Dauerauftrag anpassen": from the 20th, when next month's share changes by ≥ 5 €. */
export function transferChange(p: Project, today: IsoDate, lang: Lang = getLang()): Reminder[] {
  const eur = (v: number) => money(v, lang);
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
      title: msg(lang, "rem.transferChange.title"),
      body: msg(lang, "rem.transferChange.body", { name: b.name, month: monthName(monthOf(nextDay), lang), amount: eur(b.transfer), before: eur(a.transfer), diff: `${diff > 0 ? "+" : "−"}${eur(Math.abs(diff))}` }),
      date: nextDay,
      amount: round2(b.transfer),
    });
  }
  return out;
}

/** Words in (German) bank bookings worth a warning (lower case) → what they mean (message key). */
export const ALERTS: [string, string][] = [
  ["rücklastschrift", "rem.alert.return"],
  ["ruecklastschrift", "rem.alert.return"],
  ["rückbelastung", "rem.alert.return"],
  ["rueckbelastung", "rem.alert.return"],
  ["lastschriftrückgabe", "rem.alert.return"],
  ["mahngebühr", "rem.alert.dunning"],
  ["mahnung", "rem.alert.dunning"],
  ["zahlungserinnerung", "rem.alert.dunning"],
  ["inkasso", "rem.alert.collection"],
];

/** Names of the planned payments a return booking reverted (paired by detectReturns), else empty. */
function revertedPayments(p: Project, b: Booking): string[] {
  const m = b.matched ?? "";
  if (!m.startsWith(RETURN_PREFIX)) return [];
  const original = p.bookings.find((x) => x.id === m.slice(RETURN_PREFIX.length) && x.matched === `${RETURNED_PREFIX}${b.id}`);
  return (original?.also ?? []).map((id) => nameOf(p, id) ?? "").filter((n) => n !== "");
}

/** Returned direct debits, dunning, collection in the last week's bank bookings. */
export function bankAlerts(p: Project, today: IsoDate, lang: Lang = getLang()): Reminder[] {
  const since = addDays(today, -7);
  const out: Reminder[] = [];
  for (const b of p.bookings.filter((b) => b.date >= since && (b.source ?? "manual") !== "manual")) {
    const payee = b.payee ?? "";
    const purpose = b.purpose ?? "";
    const text = `${payee} ${purpose}`.toLowerCase();
    const reverted = revertedPayments(p, b);
    const hit = ALERTS.find(([w]) => text.includes(w)) ?? ((b.matched ?? "").startsWith(RETURN_PREFIX) ? ["", "rem.alert.return"] : undefined);
    if (!hit) continue;
    const who = payee.trim() === "" ? purpose.trim() : payee.trim();
    const acc = p.accounts.find((a) => a.id === b.account) ?? emptyAccount(b.account);
    const ao = accountOwner(p, b.account);
    out.push({
      key: `alert:${b.id}`,
      kind: "alert",
      owner: ao,
      title: msg(lang, "rem.alert.title", { what: msg(lang, hit[1] as "rem.alert.return") }),
      body: reverted.length
        ? msg(lang, "rem.alert.reverted", { names: reverted.join(", "), amount: money(Math.abs(b.amount), lang) })
        : msg(lang, "rem.alert.body", {
            amount: money(Math.abs(b.amount), lang),
            who: who === "" ? "" : `„${Array.from(who).slice(0, 60).join("")}“`,
            date: dayMonth(b.date, lang),
            account: displayName(acc, ownerLabel(p, ao, lang), lang),
          }),
      date: b.date,
      amount: round2(b.amount),
    });
  }
  return out;
}

/** Accounts that drop below zero within the next two weeks. */
export function forecastWarnings(p: Project, today: IsoDate, lang: Lang = getLang()): Reminder[] {
  // Account names from the forecast are in the device's language: rebuilt for `lang`.
  const nameOf = (id: string, fallback: string) => {
    const a = p.accounts.find((x) => x.id === id);
    return a ? displayName(a, ownerLabel(p, accountOwner(p, id), lang), lang) : fallback;
  };
  return forecast(p, today, 14)
    .filter((f) => f.negativeFrom != null)
    .map((f) => ({
      key: `forecast:${f.account}:${f.negativeFrom}`,
      kind: "forecast",
      owner: accountOwner(p, f.account),
      title: msg(lang, "rem.forecast.title", { name: lang === getLang() ? f.name : nameOf(f.account, f.name) }),
      body: msg(lang, "rem.forecast.body", { from: dayMonth(f.negativeFrom!, lang), min: f.min < 0 ? `-${money(f.min, lang)}` : money(f.min, lang), date: dayMonth(f.minDate, lang) }),
      date: f.negativeFrom!,
      amount: round2(f.min),
    }));
}

export const isFor = (r: Reminder, person: string | null): boolean => r.owner === JOINT || (person != null && r.owner === person);
