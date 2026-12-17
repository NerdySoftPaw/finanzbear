// Finds recurring payments (rent, subscriptions, salary, instalments) in transactions.
import type { Interval, Project } from "../types";
import type { Transaction } from "./csv";

export interface Suggestion {
  key: string;
  kind: "cost" | "income" | "debt";
  name: string;
  amount: number;
  interval: Interval;
  /** Last booking date (keeps the rhythm). */
  lastDate: string;
  count: number;
  category: string;
  provider: string;
}

const INTERVALS: { interval: Interval; min: number; max: number }[] = [
  { interval: "weekly", min: 6, max: 8 },
  { interval: "biweekly", min: 13, max: 16 },
  { interval: "monthly", min: 26, max: 35 },
  { interval: "bimonthly", min: 55, max: 66 },
  { interval: "quarterly", min: 84, max: 98 },
  { interval: "halfyearly", min: 170, max: 192 },
  { interval: "yearly", min: 350, max: 380 },
];

const CATEGORIES: [RegExp, string][] = [
  [/miete|wohnungs|hausverwaltung|vonovia|leg immobilien|nebenkosten/i, "Wohnen"],
  [/strom|gas|stadtwerke|vattenfall|e\.on|eon|enbw|rwe|yello|tibber|wasser/i, "Wohnen"],
  [/telekom|vodafone|o2|telefonica|1&1|congstar|freenet|unitymedia|internet|mobilfunk/i, "Kommunikation"],
  [/netflix|spotify|disney|amazon prime|prime video|apple\.com|icloud|youtube|dazn|sky|audible|google one|chatgpt|openai/i, "Abos"],
  [/versicherung|allianz|huk|ergo|axa|debeka|generali|r\+v|devk|signal iduna|krankenkasse|aok|tk |barmer/i, "Versicherungen"],
  [/rewe|edeka|aldi|lidl|netto|penny|kaufland|dm |rossmann|globus/i, "Lebensmittel"],
  [/fitness|mcfit|urban sports|gym|verein/i, "Freizeit"],
  [/kita|kindergarten|schule|hort/i, "Kinder"],
  [/tankstelle|aral|shell|esso|jet |db vertrieb|deutsche bahn|bvg|mvg|hvv|kfz|leasing/i, "Mobilität"],
  [/rundfunk|ard zdf|gez/i, "Abos"],
  [/sparplan|depot|trade republic|scalable|comdirect sparplan|etf/i, "Sparen"],
];

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Payee without ids, numbers and legal forms – groups "REWE Markt GmbH 1234" variants. */
export function payeeKey(t: Transaction): string {
  const base = t.payee || t.purpose;
  return base
    .toLowerCase()
    .replace(/\b(gmbh|ag|kg|se|e\.v\.|ug|co\.?|mbh|europe|s\.a\.r\.l\.|sarl|ltd)\b/g, "")
    .replace(/[0-9]+/g, "")
    .replace(/[^a-zäöüß&+ ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
}

const titleCase = (s: string) =>
  s
    .toLowerCase()
    .split(" ")
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");

function isInstalment(t: Transaction): string | null {
  const text = `${t.payee} ${t.purpose}`.toLowerCase();
  if (/klarna/.test(text) && /(rate|ratenkauf|finanzierung|in 3|monatlich)/.test(text)) return "Klarna";
  if (/paypal/.test(text) && /(ratenzahlung|in 3|raten)/.test(text)) return "PayPal";
  if (/(ratenkredit|darlehen|kredit|finanzierung|santander|targobank|consors finanz|easycredit)/.test(text)) return "Bank";
  return null;
}

/** Groups of ≥ 2 payments with a regular rhythm and similar amounts. */
export function findRecurring(txs: Transaction[]): Suggestion[] {
  const groups = new Map<string, Transaction[]>();
  for (const t of txs) {
    if (Math.abs(t.amount) < 0.01) continue;
    const key = `${t.amount < 0 ? "out" : "in"}:${payeeKey(t)}`;
    if (!payeeKey(t)) continue;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const out: Suggestion[] = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    const gaps = sorted.slice(1).map((t, i) => days(sorted[i].date, t.date)).filter((d) => d > 0);
    if (gaps.length === 0) continue;
    const gap = median(gaps);
    const match = INTERVALS.find((x) => gap >= x.min && gap <= x.max);
    if (!match) continue;
    // Similar amounts: most bookings within ±15 % of the median.
    const amounts = sorted.map((t) => Math.abs(t.amount));
    const med = median(amounts);
    const similar = amounts.filter((a) => Math.abs(a - med) <= med * 0.15).length;
    if (similar < Math.max(2, Math.ceil(amounts.length * 0.6))) continue;
    // Weekly/biweekly need more evidence than monthly or yearly payments.
    if ((match.interval === "weekly" || match.interval === "biweekly") && sorted.length < 4) continue;

    const last = sorted[sorted.length - 1];
    const text = `${last.payee} ${last.purpose}`;
    const provider = isInstalment(last);
    const incoming = last.amount > 0;
    out.push({
      key,
      kind: provider && !incoming ? "debt" : incoming ? "income" : "cost",
      name: titleCase(last.payee || last.purpose).slice(0, 60) || "Unbekannt",
      amount: Math.round(Math.abs(last.amount) * 100) / 100,
      interval: match.interval,
      lastDate: last.date,
      count: sorted.length,
      category: incoming ? "" : (CATEGORIES.find(([re]) => re.test(text))?.[1] ?? ""),
      provider: provider ?? "",
    });
  }
  // Biggest monthly impact first.
  const perMonth = (s: Suggestion) => s.amount * ({ weekly: 52 / 12, biweekly: 26 / 12, monthly: 1, bimonthly: 0.5, quarterly: 1 / 3, halfyearly: 1 / 6, yearly: 1 / 12, once: 0 }[s.interval] ?? 1);
  return out.sort((a, b) => perMonth(b) - perMonth(a));
}

/**
 * Probably already in the plan: similar name, or same interval with an amount
 * within ±10 % (rent 1.200 € vs. "Miete 1.250 €").
 */
export function isDuplicate(s: Suggestion, p: Project): boolean {
  const key = payeeKey({ payee: s.name, purpose: "", date: "", amount: 0 });
  const existing = [...p.costs, ...p.incomes].map((e) => ({ name: e.name, amount: e.amount, interval: e.interval as Interval }));
  for (const d of p.debts) existing.push({ name: d.name, amount: d.rate, interval: d.interval });
  return existing.some((e) => {
    const n = payeeKey({ payee: e.name, purpose: "", date: "", amount: 0 });
    // Same leading word ("Netflix International" ↔ "Netflix Abo") or one contains the other.
    const first = (x: string) => x.split(" ")[0] ?? "";
    const sameName = !!n && !!key && (n.includes(key) || key.includes(n) || (first(n).length >= 4 && first(n) === first(key)));
    const similarAmount = e.interval === s.interval && Math.abs(e.amount - s.amount) <= Math.max(1, s.amount * 0.1);
    return sameName || similarAmount;
  });
}
