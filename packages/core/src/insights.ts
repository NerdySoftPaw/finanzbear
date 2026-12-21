// Insights: budget pace, unusual bookings, savings pace, weekly summary.
import { forecast, ledger, NO_MATCH } from "./accounts";
import { actuals } from "./actuals";
import { addDays, addMonths, diffDays, isoWeek, isoWeekYear, month, subMonths, weekday, year, type IsoDate } from "./date";
import { isReturnPair, JOINT, monthlyFactor } from "./model";
import { fixed, round2, sum } from "./num";
import { balanceAt, goalInfo } from "./savings";
import { monthBounds } from "./schedule";
import type { Anomaly, Booking, BudgetPace, Insights, Project, Reminder, SavingsPace } from "./types";
import { getLang, type Lang } from "./i18n";
import { dayMonth, msg } from "./messages";

const utf8Len = (s: string) => new TextEncoder().encode(s).length;
const ALNUM = /[\p{Alphabetic}\p{N}]/u;

/** Budgets used up faster than the month goes by. */
export function budgetPace(p: Project, today: IsoDate): BudgetPace[] {
  const a = actuals(p, year(today), month(today), today);
  if (!a.accountsWithData.length) return [];
  const [first, last] = monthBounds(year(today), month(today));
  const days = diffDays(last, first) + 1;
  const elapsed = (diffDays(today, first) + 1) / days;
  const out: BudgetPace[] = [];
  for (const r of a.rows) {
    const budget = r.budget;
    if (budget == null || !(budget > 0)) continue;
    const used = r.actual / budget;
    if (used > elapsed + 0.2 && used >= 0.33) out.push({ category: r.category, budget, spent: r.actual, used, elapsed, projected: round2(r.actual / elapsed) });
  }
  return out;
}

function payeeKey(b: Booking): string {
  const s = (b.payee ?? "").trim() === "" ? (b.purpose ?? "") : (b.payee ?? "");
  return Array.from(s.toLowerCase()).filter((c) => ALNUM.test(c)).slice(0, 24).join("");
}

/** Possible double debits and unusually high amounts within the last `days` days. */
export function anomalies(p: Project, today: IsoDate, days: number): Anomaly[] {
  const since = addDays(today, -days);
  // A returned debit is no spending (its retry would otherwise look like a double debit).
  const outs = p.bookings.filter((b) => b.amount < 0 && (b.source ?? "manual") !== "manual" && b.matched !== NO_MATCH && !isReturnPair(b.matched));
  const keys = new Map(outs.map((b) => [b, payeeKey(b)]));
  const out: Anomaly[] = [];
  for (const b of outs.filter((b) => b.date >= since && b.date <= today)) {
    const key = keys.get(b)!;
    if (utf8Len(key) < 3) continue;
    const o = outs.find(
      (o) =>
        o.id !== b.id &&
        o.account === b.account &&
        Math.abs(o.amount - b.amount) < 0.005 &&
        keys.get(o) === key &&
        (o.date < b.date || (o.date === b.date && o.id < b.id)) &&
        diffDays(b.date, o.date) <= 2,
    );
    const base = { booking: b.id, account: b.account, date: b.date, amount: b.amount, payee: b.payee ?? "" };
    if (o) {
      out.push({ kind: "duplicate", ...base, other: o.id, typical: null });
      continue;
    }
    const earlier = outs.filter((o) => o.id !== b.id && o.date < b.date && keys.get(o) === key).map((o) => -o.amount);
    if (earlier.length >= 3) {
      earlier.sort((x, y) => x - y);
      const median = earlier[Math.floor(earlier.length / 2)];
      if (-b.amount > median * 2 && -b.amount - median > 50) out.push({ kind: "unusual", ...base, other: null, typical: round2(median) });
    }
  }
  return out;
}

/** Savings goals: when they are reached at the pace of the last three months. */
export function savingsPace(p: Project, today: IsoDate): SavingsPace[] {
  const out: SavingsPace[] = [];
  for (const s of p.savings) {
    const goal = s.goalAmount;
    if (goal == null || !(goal > 0)) continue;
    const start = subMonths(today, 3);
    if (s.balanceDate > start) continue;
    const now = balanceAt(s, today);
    if (now >= goal) continue;
    const perMonth = round2((now - balanceAt(s, start)) / 3);
    const months = perMonth > 0 ? Math.ceil((goal - now) / perMonth) : null;
    out.push({
      id: s.id,
      name: s.name,
      perMonth,
      planned: round2(s.interval === "once" ? 0 : s.rate * monthlyFactor(s.interval)),
      goal,
      reachedOnPlan: goalInfo(s, today)?.reachedOn ?? null,
      reachedOnPace: months == null || months > 3_000_000 ? null : addMonths(today, months),
    });
  }
  return out;
}

export const insights = (p: Project, today: IsoDate): Insights => ({ pace: budgetPace(p, today), anomalies: anomalies(p, today, 30), savings: savingsPace(p, today) });

const eur0 = (v: number, lang: Lang) => (lang === "en" ? `€${fixed(Math.abs(v), 0)}`.replace(/^/, v < 0 ? "−" : "") : `${fixed(v, 0)} €`.replaceAll("-", "−"));
/** "Girokonto Kevin" / "Kevin's current account" → "Kevin"; the joint account in `lang`. */
const short = (name: string, lang: Lang) => {
  let n = name;
  while (n.startsWith("Girokonto ")) n = n.slice("Girokonto ".length);
  if (n.endsWith("'s current account")) n = n.slice(0, -"'s current account".length);
  if (lang === "en" && n === "Gemeinschaftskonto") return "Joint account";
  if (lang === "de" && n === "Joint account") return "Gemeinschaftskonto";
  return n;
};

/** Sunday summary: balances, what's due in the coming week, anything unusual. */
export function weeklyDigest(p: Project, today: IsoDate, lang: Lang = getLang()): Reminder | null {
  if (weekday(today) !== 6 || !p.bookings.length) return null;
  const lg = ledger(p, addDays(today, 1), addDays(today, 7), today);
  const parts: string[] = [];
  const balances = lg.accounts.filter((a) => a.balance != null).map((a) => `${short(a.name, lang)} ${eur0(a.balance!, lang)}`);
  if (balances.length) parts.push(balances.join(", "));
  const upcoming = lg.rows.filter((r) => r.status === "upcoming" && r.amount < 0);
  if (upcoming.length)
    parts.push(msg(lang, "weekly.due", { count: upcoming.length, amount: eur0(sum(upcoming.map((r) => -r.amount)), lang) }));
  const i = insights(p, today);
  const weekAgo = addDays(today, -7);
  const recent = i.anomalies.filter((a) => a.date > weekAgo).length;
  if (recent > 0) parts.push(msg(lang, "weekly.anomalies", { count: recent }));
  const pace = i.pace[0];
  if (pace) parts.push(msg(lang, "weekly.budget", { category: pace.category, percent: fixed(pace.used * 100, 0) }));
  for (const f of forecast(p, today, 14).filter((f) => f.negativeFrom != null)) parts.push(msg(lang, "weekly.negative", { name: short(f.name, lang), date: dayMonth(f.negativeFrom!, lang) }));
  if (!parts.length) return null;
  return {
    key: `weekly:${isoWeekYear(today)}-${String(isoWeek(today)).padStart(2, "0")}`,
    kind: "weekly",
    owner: JOINT,
    title: msg(lang, "weekly.title"),
    body: parts.join(" · "),
    date: today,
    amount: null,
  };
}
