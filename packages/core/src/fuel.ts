// Fuel cards: fill-ups of a calendar month become one debit on the card's debit day in
// the following month, added to the plan as one-off costs; card and vehicle status.
import { date, daysInMonth, month as monthOf, year as yearOf, ymOf, type IsoDate } from "./date";
import { ownerKey } from "./model";
import { round, round2 } from "./num";
import type { CardStatus, Entry, FuelCard, FuelUp, Project, VehicleStatus } from "./types";
import { getLang } from "./i18n";
import { monthName, msg } from "./messages";

export const DEBIT_PREFIX = "fuel:";
const CATEGORY = "Mobilität";
export const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

const nextMonth = (y: number, m: number): [number, number] => (m === 12 ? [y + 1, 1] : [y, m + 1]);

/** Debit date for the fill-ups of month y-m. */
export function debitDate(card: FuelCard, y: number, m: number): IsoDate {
  const [ny, nm] = nextMonth(y, m);
  return date(ny, nm, Math.min(Math.max(card.debitDay, 1), daysInMonth(ny, nm)));
}

type Agg = [number, number, number]; // sum, count, without amount
const key = (card: string, y: number, m: number) => `${card}\u0000${String(y).padStart(6, "0")}\u0000${String(m).padStart(2, "0")}`;

/** (card, year, month) → [sum, count, without amount], sorted like a BTreeMap. */
function perMonth(p: Project): [string, number, number, Agg][] {
  const out = new Map<string, [string, number, number, Agg]>();
  for (const f of p.fuelUps) {
    const y = yearOf(f.date);
    const m = monthOf(f.date);
    const k = key(f.card, y, m);
    const e = out.get(k) ?? [f.card, y, m, [0, 0, 0] as Agg];
    e[3][0] += f.amount ?? 0;
    e[3][1] += 1;
    if (f.amount == null) e[3][2] += 1;
    out.set(k, e);
  }
  return [...out.values()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1] || a[2] - b[2]));
}

/** The project with one cost per card and month (id `fuel:<card>:<YYYY-MM>`). */
export function withDebits(p: Project): Project {
  const had = p.costs.some((c) => c.id.startsWith(DEBIT_PREFIX));
  if (p.fuelUps.length === 0 && !had) return p;
  const costs = p.costs.filter((c) => !c.id.startsWith(DEBIT_PREFIX));
  for (const [cardId, y, m, [sum, count]] of perMonth(p)) {
    const card = p.fuelCards.find((c) => c.id === cardId);
    if (!card || sum <= 0) continue;
    const payee = card.provider.trim() === "" ? card.name : card.provider;
    const e: Entry = {
      id: `${DEBIT_PREFIX}${cardId}:${ymOf(y, m)}`,
      name: `${card.name} ${monthName(m)}`,
      amount: round2(sum),
      interval: "once",
      startDate: debitDate(card, y, m),
      endDate: null,
      owner: card.owner,
      account: card.account ?? null,
      category: CATEGORY,
      note: msg(getLang(), "fuel.debitNote", { count }),
      documents: {},
      contract: { ...EMPTY_CONTRACT, payee },
    };
    costs.push(e);
  }
  return { ...p, costs };
}

export const EMPTY_CONTRACT = {
  number: "",
  startDate: null,
  endDate: null,
  minTermMonths: null,
  noticeValue: null,
  noticeUnit: "months" as const,
  renewalMonths: null,
  fixedRateUntil: null,
  effectiveRate: null,
  extraFreePercent: null,
  extraFreeAmount: null,
  extraConditions: "",
  prepaymentPenalty: "",
  fees: "",
  creditorId: "",
  mandateRef: "",
  iban: "",
  payee: "",
  summary: "",
  sourceDoc: null,
};

function cardMonth(card: FuelCard, y: number, m: number, months: Map<string, Agg>) {
  const [spent, count, missing] = months.get(key(card.id, y, m)) ?? [0, 0, 0];
  return { month: ymOf(y, m), spent: round2(spent), count, missing, debitDate: debitDate(card, y, m) };
}

/** Consumption from odometer readings (every fill-up fills the tank): [l/100 km, €/100 km]. */
export function consumption(ups: FuelUp[], intervals: number): [number | null, number | null] {
  const sorted = [...ups].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  const segments: [number, number, number | null][] = [];
  let lastKm: number | null = null;
  let liters = 0;
  let amount = 0;
  let priced = true;
  for (const f of sorted) {
    if (lastKm !== null) {
      liters += f.liters ?? 0;
      if (f.amount != null) amount += f.amount;
      else priced = false;
    }
    const km = f.odometer != null && f.odometer > 0 ? f.odometer : null;
    if (km !== null) {
      if (lastKm !== null && km > lastKm && liters > 0) segments.push([km - lastKm, liters, priced ? amount : null]);
      if (lastKm === null || km > lastKm) lastKm = km;
      liters = 0;
      amount = 0;
      priced = true;
    }
  }
  const recent = segments.slice(Math.max(segments.length - intervals, 0));
  const km = recent.reduce((a, s) => a + s[0], 0);
  if (km <= 0) return [null, null];
  const l = recent.reduce((a, s) => a + s[1], 0);
  const cost = recent.every((s) => s[2] !== null) ? recent.reduce((a, s) => a + (s[2] as number), 0) : null;
  const r1 = (v: number) => round(v * 10) / 10;
  return [r1((l / km) * 100), cost === null ? null : round2((cost / km) * 100)];
}

export function status(p: Project, today: IsoDate): [CardStatus[], VehicleStatus[]] {
  const months = new Map(perMonth(p).map(([c, y, m, a]) => [key(c, y, m), a]));
  const ty = yearOf(today);
  const tm = monthOf(today);
  const [py, pm] = tm === 1 ? [ty - 1, 12] : [ty, tm - 1];
  const cards: CardStatus[] = p.fuelCards.map((c) => {
    const current = cardMonth(c, ty, tm, months);
    const hasLimit = c.limit > 0;
    return {
      id: c.id,
      name: c.name,
      owner: ownerKey(p, c.owner),
      limit: round2(c.limit),
      current,
      remaining: hasLimit ? round2(c.limit - current.spent) : null,
      ratio: hasLimit ? current.spent / c.limit : null,
      previous: cardMonth(c, py, pm, months),
    };
  });
  const vehicles: VehicleStatus[] = p.vehicles.map((v) => {
    const all = p.fuelUps.filter((f) => f.vehicle === v.id);
    const thisMonth = all.filter((f) => yearOf(f.date) === ty && monthOf(f.date) === tm);
    const priced = all.filter((f) => f.amount != null && f.liters != null && f.liters > 0);
    const a = priced.reduce((s, f) => s + (f.amount as number), 0);
    const l = priced.reduce((s, f) => s + (f.liters as number), 0);
    const [cons, costPer] = consumption(all, 3);
    const hist = [5, 4, 3, 2, 1, 0].map((back) => {
      const total = ty * 12 + tm - 1 - back;
      const y = Math.floor(total / 12);
      const m = total - y * 12 + 1;
      const list = all.filter((f) => yearOf(f.date) === y && monthOf(f.date) === m);
      return { month: ymOf(y, m), spent: round2(list.reduce((s, f) => s + (f.amount ?? 0), -0)), liters: round2(list.reduce((s, f) => s + (f.liters ?? 0), -0)) };
    });
    const odos = all.map((f) => f.odometer).filter((x): x is number => x != null);
    return {
      id: v.id,
      name: v.name,
      spent: round2(thisMonth.reduce((s, f) => s + (f.amount ?? 0), -0)),
      liters: round2(thisMonth.reduce((s, f) => s + (f.liters ?? 0), -0)),
      avgPrice: l > 0 ? round((a / l) * 1000) / 1000 : null,
      consumption: cons,
      costPer100km: costPer ?? (cons !== null && l > 0 ? round2(cons * (a / l)) : null),
      lastOdometer: odos.length ? Math.max(...odos) : null,
      months: hist,
    };
  });
  return [cards, vehicles];
}
