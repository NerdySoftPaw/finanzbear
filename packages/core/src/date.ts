// Calendar dates as "YYYY-MM-DD" strings (like chrono's NaiveDate): no time zone,
// arithmetic on day numbers since 1970-01-01.

export type IsoDate = string;

const DAY = 86_400_000;

export function toDays(d: IsoDate): number {
  const [y, m, day] = d.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, day) / DAY);
}

export function fromDays(n: number): IsoDate {
  return new Date(n * DAY).toISOString().slice(0, 10);
}

export function ymd(y: number, m: number, d: number): IsoDate | null {
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Like `NaiveDate::from_ymd_opt(..).unwrap()` – throws on invalid dates. */
export function date(y: number, m: number, d: number): IsoDate {
  const r = ymd(y, m, d);
  if (!r) throw new Error(`invalid date ${y}-${m}-${d}`);
  return r;
}

export const year = (d: IsoDate) => Number(d.slice(0, 4));
export const month = (d: IsoDate) => Number(d.slice(5, 7));
export const day = (d: IsoDate) => Number(d.slice(8, 10));

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export const addDays = (d: IsoDate, n: number): IsoDate => fromDays(toDays(d) + n);

/** Signed number of days from `b` to `a` (`a - b`). */
export const diffDays = (a: IsoDate, b: IsoDate): number => toDays(a) - toDays(b);

/** chrono `checked_add_months`: same day, clamped to the end of the target month. */
export function addMonths(d: IsoDate, n: number): IsoDate {
  const total = year(d) * 12 + (month(d) - 1) + n;
  const y = Math.floor(total / 12);
  const m = total - y * 12 + 1;
  return date(y, m, Math.min(day(d), daysInMonth(y, m)));
}

export const subMonths = (d: IsoDate, n: number) => addMonths(d, -n);

/** chrono `with_day`: None when the month has no such day. */
export const withDay = (d: IsoDate, dd: number): IsoDate | null => ymd(year(d), month(d), dd);

export const firstOfMonth = (d: IsoDate): IsoDate => `${d.slice(0, 7)}-01`;

export function lastOfMonth(d: IsoDate): IsoDate {
  return date(year(d), month(d), daysInMonth(year(d), month(d)));
}

/** 0 = Monday … 6 = Sunday (chrono `weekday().num_days_from_monday()`). */
export function weekday(d: IsoDate): number {
  return (new Date(toDays(d) * DAY).getUTCDay() + 6) % 7;
}

/** ISO week number (chrono `iso_week().week()`). */
export function isoWeek(d: IsoDate): number {
  const t = toDays(d);
  const thursday = t - weekday(d) + 3;
  const y = new Date(thursday * DAY).getUTCFullYear();
  return Math.floor((thursday - toDays(`${y}-01-01`)) / 7) + 1;
}

export function isoWeekYear(d: IsoDate): number {
  const thursday = toDays(d) - weekday(d) + 3;
  return new Date(thursday * DAY).getUTCFullYear();
}

/** "YYYY-MM" of a date. */
export const ym = (d: IsoDate) => d.slice(0, 7);

export function ymOf(y: number, m: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
}

export const isIsoDate = (v: unknown): v is IsoDate => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && ymd(year(v), month(v), day(v)) !== null;

export const minDate = (a: IsoDate, b: IsoDate) => (a < b ? a : b);
export const maxDate = (a: IsoDate, b: IsoDate) => (a > b ? a : b);
