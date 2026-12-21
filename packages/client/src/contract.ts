// Contract terms: mapping of extracted values (OpenAI) onto entries, debts and savings.
import { INTERVALS, type Contract, type Debt, type Entry, type Interval, type NoticeUnit, type Savings } from "./types";
import { fmtDate, money, formatLocale } from "./util";
import { intervalLabel } from "@finanzbear/core";
import { m, mOr } from "./messages";

export type ExtractTarget = "debt" | "cost" | "income" | "saving";
export type Extracted = Record<string, string | number | null>;
type Item = Entry | Debt | Savings;

interface Row {
  key: string;
  label: string;
  /** Proposed value from the extraction (null = nothing found). */
  next: (v: Extracted) => unknown;
  current: (x: Item) => unknown;
  apply: (x: Item, value: unknown) => Item;
  show: (value: unknown) => string;
}

const UNITS: Record<NoticeUnit, true> = { days: true, weeks: true, months: true };
const str = (v: unknown) => (v === null || v === undefined || v === "" ? "–" : String(v));
const date = (v: unknown) => (v ? fmtDate(String(v)) : "–");
const eur = (v: unknown) => (typeof v === "number" ? money(v) : "–");
const pct = (v: unknown) => (typeof v === "number" ? `${v.toLocaleString(formatLocale())} %` : "–");
const months = (v: unknown) => (typeof v === "number" ? m("unit.months", { count: v }) : "–");
const interval = (v: unknown) => (INTERVALS.some((i) => i.value === v) ? intervalLabel(String(v)) : "–");
const isDate = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const PLACEHOLDER = /^(unbekannt|nicht angegeben|keine angabe|k\. ?a\.|n\/a|-|–)$/i;
const text = (v: unknown) => (typeof v === "string" && v.trim() && !PLACEHOLDER.test(v.trim()) ? v.trim() : null);

const contractOf = (x: Item): Contract => x.contract ?? {};
const withContract = (x: Item, patch: Partial<Contract>): Item => ({ ...x, contract: { ...contractOf(x), ...patch } });

function c<K extends keyof Contract>(key: K, label: string, from: string, parse: (v: unknown) => unknown, show: (v: unknown) => string): Row {
  return {
    key: `contract.${key}`,
    label,
    next: (v) => parse(v[from]),
    current: (x) => contractOf(x)[key] ?? null,
    apply: (x, value) => withContract(x, { [key]: value } as Partial<Contract>),
    show,
  };
}

function e(key: string, label: string, from: string | string[], parse: (v: unknown) => unknown, show: (v: unknown) => string): Row {
  const froms = Array.isArray(from) ? from : [from];
  return {
    key,
    label,
    next: (v) => froms.map((f) => parse(v[f])).find((x) => x !== null && x !== undefined) ?? null,
    current: (x) => (x as unknown as Record<string, unknown>)[key] ?? null,
    apply: (x, value) => ({ ...x, [key]: value }) as Item,
    show,
  };
}

const intervalOf = (v: unknown) => (INTERVALS.some((i) => i.value === v && v !== "once") ? (v as Interval) : null);

const CONTRACT_ROWS: Row[] = [
  c("number", "Vertragsnummer", "contractNumber", text, str),
  c("startDate", "Vertragsbeginn", "startDate", (v) => (isDate(v) ? v : null), date),
  c("endDate", "Vertragsende", "endDate", (v) => (isDate(v) ? v : null), date),
  c("minTermMonths", "Mindestlaufzeit", "minTermMonths", num, months),
  {
    key: "contract.notice",
    label: "Kündigungsfrist",
    next: (v) => (num(v.noticeValue) ? { value: num(v.noticeValue), unit: typeof v.noticeUnit === "string" && Object.hasOwn(UNITS, v.noticeUnit) ? (v.noticeUnit as NoticeUnit) : "months" } : null),
    current: (x) => (contractOf(x).noticeValue ? { value: contractOf(x).noticeValue, unit: contractOf(x).noticeUnit ?? "months" } : null),
    apply: (x, n) => {
      const { value, unit } = n as { value: number; unit: NoticeUnit };
      return withContract(x, { noticeValue: value, noticeUnit: unit });
    },
    show: (n) => {
      if (!n) return "–";
      const { value, unit } = n as { value: number; unit: NoticeUnit };
      return m(`unit.${unit}`, { count: value });
    },
  },
  c("renewalMonths", "Verlängert sich um", "renewalMonths", num, months),
  c("fixedRateUntil", "Zinsbindung bis", "fixedRateUntil", (v) => (isDate(v) ? v : null), date),
  c("effectiveRate", "Effektivzins", "effectiveRate", num, pct),
  c("extraFreePercent", "Sondertilgung frei (% p. a.)", "extraFreePercent", num, pct),
  c("extraFreeAmount", "Sondertilgung frei (€ p. a.)", "extraFreeAmount", num, eur),
  c("extraConditions", "Sondertilgung sonst", "extraConditions", text, str),
  c("prepaymentPenalty", "Vorfälligkeitsentschädigung", "prepaymentPenalty", text, str),
  c("fees", "Gebühren", "fees", text, str),
  c("creditorId", "Gläubiger-ID", "creditorId", text, str),
  c("mandateRef", "Mandatsreferenz", "mandateRef", text, str),
  c("iban", "IBAN Empfänger", "iban", text, str),
  c("payee", "Name auf dem Kontoauszug", "payee", text, str),
  c("summary", "Zusammenfassung", "summary", text, str),
];

function entityRows(target: ExtractTarget): Row[] {
  switch (target) {
    case "debt":
      return [
        e("provider", "Anbieter", "provider", text, str),
        e("amount", "Betrag", "amount", num, eur),
        e("rate", "Rate", "rate", num, eur),
        e("interval", "Intervall", "interval", intervalOf, interval),
        e("count", "Anzahl Raten", "count", num, str),
        e("firstDueDate", "Erste Rate", "firstDueDate", (v) => (isDate(v) ? v : null), date),
        e("interestRate", "Sollzins", "interestRate", num, pct),
      ];
    case "saving":
      return [e("rate", "Sparrate", "rate", num, eur), e("interval", "Intervall", "interval", intervalOf, interval)];
    default:
      return [e("amount", "Betrag", ["rate", "amount"], num, eur), e("interval", "Intervall", "interval", intervalOf, interval)];
  }
}

export interface Suggestion {
  key: string;
  label: string;
  current: string;
  next: string;
  /** Preselected: something new or different was found. */
  changed: boolean;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Rows with a proposed value, for the review dialog. */
export function suggestions(target: ExtractTarget, item: Item, values: Extracted): Suggestion[] {
  const rows = [...entityRows(target), ...CONTRACT_ROWS];
  return rows
    .map((r) => ({ r, next: r.next(values), cur: r.current(item) }))
    .filter(({ next }) => next !== null && next !== undefined)
    .map(({ r, next, cur }) => ({ key: r.key, label: mOr(`field.${target === "saving" && r.key === "rate" ? "saving.rate" : r.key}`, r.label), current: r.show(cur), next: r.show(next), changed: !same(cur, next) }));
}

/** Applies the chosen suggestions (and remembers the source document). */
export function applySuggestions<T extends Item>(target: ExtractTarget, item: T, values: Extracted, keys: Set<string>, doc: string): T {
  let out: Item = item;
  for (const r of [...entityRows(target), ...CONTRACT_ROWS]) {
    if (!keys.has(r.key)) continue;
    const v = r.next(values);
    if (v !== null && v !== undefined) out = r.apply(out, v);
  }
  if (!out.name?.trim() && typeof values.name === "string") out = { ...out, name: values.name };
  return withContract(out, { sourceDoc: doc }) as T;
}

/** Whether any contract term is filled in. */
export const hasContract = (c: Contract | null | undefined) =>
  !!c && Object.entries(c).some(([k, v]) => k !== "noticeUnit" && k !== "sourceDoc" && v !== null && v !== undefined && v !== "");
