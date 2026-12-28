// The state of the Girokonten for the app's ambient light and the curve in the start hero.
import * as core from "@finanzbear/core";
import type { Project } from "./types";

/** plus = fine, tight = the forecast falls below 0 € before the next salary, overdraft = an account is below 0 € today. */
export type MoodLevel = "plus" | "tight" | "overdraft";

export interface MoodPoint {
  date: string;
  balance: number;
}

export interface AccountMood {
  level: MoodLevel;
  /** First day an account falls below 0 € (only for "tight"). */
  date: string | null;
  /** Name of the account behind "tight" / "overdraft". */
  account: string | null;
  /** Sum of the Girokonten per day: up to today from the bookings … */
  past: MoodPoint[];
  /** … and from today on as forecast (starts with today). */
  future: MoodPoint[];
}

const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const round2 = (v: number) => Math.round(v * 100) / 100;

export function accountMood(project: Project, today: string, back = 14, ahead = 31): AccountMood {
  const p = core.parseProject(project);
  const giro = core.liquidity(p, today, 0).giro.filter((a) => a.balance != null);
  const ids = new Set(giro.map((a) => a.id));
  const forecasts = core.balanceForecast(p, today, ahead).filter((f) => ids.has(f.account));

  // Salaries: incomes of at least half the largest one (child benefit & co. don't end a tight month).
  const income = core
    .accountLedger(p, addDays(today, 1), addDays(today, ahead), today)
    .rows.filter((r) => r.kind === "income" && r.status === "upcoming" && r.amount > 0);
  const largest = Math.max(0, ...income.map((r) => r.amount));
  const salaries = income.filter((r) => r.amount >= largest / 2);
  const firstDate = (rows: typeof salaries) => rows.map((r) => r.date).sort()[0];

  let level: MoodLevel = "plus";
  let date: string | null = null;
  let account: string | null = null;
  const below = giro.find((a) => a.balance! < 0);
  if (below) {
    level = "overdraft";
    account = below.name;
  } else {
    for (const f of forecasts) {
      const salary = firstDate(salaries.filter((r) => r.account === f.account)) ?? firstDate(salaries);
      const low = f.points.find((x) => x.balance < 0 && (!salary || x.date < salary));
      if (low && (!date || low.date < date)) {
        level = "tight";
        date = low.date;
        account = f.name;
      }
    }
  }

  const now = round2(giro.reduce((sum, a) => sum + a.balance!, 0));
  const bookings = p.bookings.filter((b) => ids.has(b.account) && b.date <= today);
  const past: MoodPoint[] = [];
  if (giro.length > 0 && bookings.some((b) => b.date > addDays(today, -back))) {
    for (let i = back; i >= 0; i--) {
      const d = addDays(today, -i);
      past.push({ date: d, balance: round2(now - bookings.filter((b) => b.date > d).reduce((sum, b) => sum + b.amount, 0)) });
    }
  }
  const future: MoodPoint[] = [];
  if (forecasts.length > 0) {
    for (let i = 0; i <= ahead; i++) {
      const d = addDays(today, i);
      future.push({ date: d, balance: round2(forecasts.reduce((sum, f) => sum + (f.points.filter((x) => x.date <= d).at(-1)?.balance ?? 0), 0)) });
    }
  }
  return { level, date, account, past, future };
}
