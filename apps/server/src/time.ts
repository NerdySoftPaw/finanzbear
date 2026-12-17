// Local calendar date and hour in the configured time zone.
import type { IsoDate } from "@finanzbear/core";

const fmts = new Map<string, Intl.DateTimeFormat>();
function parts(tz: string, at: Date) {
  let f = fmts.get(tz);
  if (!f) fmts.set(tz, (f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })));
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}` as IsoDate, hour: Number(p.hour) };
}

/** Today (local date) and the local hour. */
export const localToday = (tz: string, at = new Date()): [IsoDate, number] => {
  const p = parts(tz, at);
  return [p.date, p.hour];
};

/** Local date of a unix timestamp (seconds). */
export const localDate = (tz: string, unix: number): IsoDate => parts(tz, new Date(unix * 1000)).date;

/** `dd.mm.yyyy` of an ISO date. */
export const dmy = (d: IsoDate) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
