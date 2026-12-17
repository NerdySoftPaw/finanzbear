// JSON-friendly entry points for the native apps (engine module "native"): the client
// logic whose regular signature takes a Map/Set or lives in a component, with plain
// arrays and objects in and out. The logic itself stays in its own module – this only adapts.
import * as core from "@finanzbear/core";
import { ACCOUNT_KINDS } from "./util";
import { applySuggestions, suggestions, type Extracted, type ExtractTarget, type Suggestion } from "./contract";
import { applyRuleTo as applyRuleToSet, ruleHits as ruleHitsOf } from "./core";
import { storeStatement as storeStatementMap } from "./import/bookings";
import {
  candidatesFor as candidates,
  openBookings as open,
  planOptions as options,
  talerSetup as taler,
  widerFor as wider,
  type PlanOptions,
  type TalerSetup,
} from "./import/candidates";
import type { Transaction } from "./import/csv";
import { payeeGroups as groups, type PayeeGroup } from "./import/groups";
import { internalIds as internal, uncategorized as uncategorizedOf } from "./import/internal";
import { learnedPayees } from "./import/reconcile";
import {
  affordDebt,
  affordVerdict,
  forecastStats as stats,
  newDebt as debtDefaults,
  newSavings as savingsDefaults,
  rateOf as rate,
  reservePlan,
  type AffordInput,
  type AffordVerdict,
  type ForecastStats,
  type ReservePlan,
} from "./planning";
import { DEBT_KINDS, INTERVALS, type Booking, type Debt, type Entry, type Expected, type Project, type Projection, type Rule, type Savings } from "./types";
import { todayIso } from "./util";

/** Stores a statement on `account`; `matched[i]` is the planned payment of `txs[i]` (or null). */
export function storeStatement(project: Project, account: string, txs: Transaction[], matched: (string | null)[]): Project {
  const map = new Map<Transaction, string>();
  txs.forEach((t, i) => {
    if (matched[i]) map.set(t, matched[i]!);
  });
  return storeStatementMap(project, account, txs, map);
}

/** Applies one (not stored) rule to the given bookings, whatever their age. */
export function applyRuleTo(project: Project, rule: Rule, ids: string[]): { project: Project; assigned: number } {
  return applyRuleToSet(project, rule, ids);
}

/** Planned payments a booking (`amount` signed) could be: fitting ones, then the rest ±45 days. */
export function planOptions(project: Project, tx: Transaction): PlanOptions {
  return options(project, tx);
}

/** Bookings that could be the planned payment (similar amount and date, or the same payee
 * / creditor – also payees learned from earlier matches). */
export function candidatesFor(project: Project, expected: Expected, bookings: Booking[]): Booking[] {
  return candidates(expected, bookings, learnedPayees(project.matches));
}

/** Other bookings of the account in the same direction within ±45 days, best fit first. */
export function widerFor(expected: Expected, bookings: Booking[], exclude: Booking[]): Booking[] {
  return wider(expected, bookings, exclude);
}

/** "Taler, ordne zu" for the given open bookings: planned payments, rows to choose from,
 * payments without bookings, and what to send to Taler. */
export function talerSetup(project: Project, bookings: Booking[]): TalerSetup {
  return taler(project, bookings);
}

/** Unmatched bank bookings (newest first), optionally within from..to and of one account. */
export function openBookings(project: Project, from?: string | null, to?: string | null, account?: string | null): Booking[] {
  return open(project, from ?? "0000-01-01", to ?? "9999-12-31", account ?? null);
}

/** Ids of the internal bookings (transfers between own accounts), of all or of `bookingIds`. */
export function internalIds(project: Project, bookingIds?: string[] | null): string[] {
  return internal(project, bookingIds);
}

/** Outgoing bookings of the month "YYYY-MM" without category (own transfers left out). */
export function uncategorized(project: Project, month: string): Booking[] {
  return uncategorizedOf(project, month);
}

/** Open bank bookings since `since`, grouped by payee ("Nach Empfänger zuordnen"). */
export function payeeGroups(project: Project, since: string): PayeeGroup[] {
  return groups(project, since);
}

/** Rule id → number of bookings the rule describes. */
export function ruleHits(project: Project): Record<string, number> {
  return ruleHitsOf(project);
}

/** Monthly rate of an annuity (0 % → amount / count). */
export function rateOf(amount: number, count: number, interest: number): number {
  return rate(amount, count, interest);
}

/** A new debt with the dialog's defaults. */
export function newDebt(project: Project, owner?: string | null, today?: string | null): Debt {
  return debtDefaults(project, owner, today ?? todayIso());
}

/** A new savings account with the dialog's defaults. */
export function newSavings(project: Project, owner?: string | null, today?: string | null): Savings {
  return savingsDefaults(project, owner, today ?? todayIso());
}

/** "Kann ich mir das leisten?": the purchase as a debt and its verdict against the forecast
 * (`months` ahead), or null while price or count are missing. */
export function afford(project: Project, input: AffordInput, today?: string | null, months = 24): { debt: Debt; verdict: AffordVerdict } | null {
  const day = today ?? todayIso();
  const debt = affordDebt(project, input, day);
  if (!debt) return null;
  const p = core.parseProject(project);
  const base = core.projection(p, day, months);
  const withIt = core.projection(core.parseProject({ ...project, debts: [...project.debts, debt] }), day, months);
  return { debt, verdict: affordVerdict(base, withIt, debt) };
}

/** What the reserve card shows: rare payments, monthly amount, reserve balance, slower goals
 * (`summary` for the balances – computed when null). */
export function reserve(project: Project, summary?: { savings: { id: string; balanceNow: number }[] } | null, today?: string | null): ReservePlan {
  const day = today ?? todayIso();
  const p = core.parseProject(project);
  return reservePlan(project, summary ?? core.compute(p, day), core.insights(p, day).savings, day);
}

/** Key figures of a forecast compared with a base forecast (or null). */
export function forecastStats(plan: Projection, base?: Projection | null): ForecastStats {
  return stats(plan, base ?? null);
}

/** `[{ value, label }]` of the payment intervals ("monatlich" …). */
export const intervalLabels = () => INTERVALS;

/** `[{ value, label, hint }]` of the debt kinds ("Kredit" …). */
export const debtKinds = () => DEBT_KINDS;

/** `[{ value, label }]` of the account kinds ("Girokonto" …). */
export const accountKinds = () => ACCOUNT_KINDS;

type Item = Entry | Debt | Savings;

/** Rows of a contract extraction (`/api/plans/:id/extract` values) for the review. */
export function contractSuggestions(target: ExtractTarget, item: Item, values: Extracted): Suggestion[] {
  return suggestions(target, item, values);
}

/** Applies the chosen rows (`keys`) of an extraction and remembers the source document. */
export function applyContract(target: ExtractTarget, item: Item, values: Extracted, keys: string[], doc: string): Item {
  return applySuggestions(target, item, values, new Set(keys), doc);
}

// ---------- Apple Pay (Shortcuts) and share-sheet inbox ----------

/** What an earlier entry of the same merchant says about a new payment. */
export interface MerchantGuess {
  category: string;
  /** Person id or "joint". */
  owner: string;
  /** Name for the new entry: the earlier entry's name, else the merchant as given. */
  name: string;
  /** Where it was learned from ("cost:<id>" / "booking:<id>"), null = nothing found. */
  from: string | null;
}

/** 3 = same payee key, 2 = one starts with the other, 1 = same first word (≥ 3 letters), 0 = no. */
function merchantScore(key: string, other: string): number {
  if (key === "" || other === "") return 0;
  if (key === other) return 3;
  if (other.startsWith(`${key} `) || key.startsWith(`${other} `)) return 2;
  const a = key.split(" ")[0];
  return a.length >= 3 && a === other.split(" ")[0] ? 1 : 0;
}

/** Category, owner and name for a card payment at `merchant` (Apple Pay automation), learned
 * from earlier costs and bank bookings of the same merchant (best match, then newest).
 * Owner falls back to `myPersonId` ("Ich bin"), then the first person. */
export function learnFromMerchant(project: Project, merchant: string, myPersonId?: string | null): MerchantGuess {
  const persons = project.persons ?? [];
  const isOwner = (o: string | null | undefined): o is string => !!o && (o === "joint" || persons.some((p) => p.id === o));
  const fallbackOwner = isOwner(myPersonId) ? myPersonId : (persons[0]?.id ?? "joint");
  const name = merchant.trim();
  const key = core.payeeKey(name, "");
  const none: MerchantGuess = { category: "", owner: fallbackOwner, name, from: null };
  if (key === "") return none;

  type Hit = { score: number; date: string; guess: MerchantGuess };
  const hits: Hit[] = [];
  for (const c of project.costs ?? []) {
    const score = merchantScore(key, core.payeeKey(c.name, ""));
    if (score > 0) hits.push({ score, date: c.startDate, guess: { category: c.category.trim(), owner: isOwner(c.owner) ? c.owner : fallbackOwner, name: c.name.trim() || name, from: `cost:${c.id}` } });
  }
  const own = core.ownIds(project as unknown as core.Project);
  for (const b of project.bookings ?? []) {
    if (b.amount >= 0) continue;
    const score = merchantScore(key, core.payeeKey(b.payee ?? "", b.purpose ?? ""));
    if (score === 0) continue;
    const category = core.categoryOf(project as unknown as core.Project, own, b as unknown as core.Booking);
    if (category === null) continue; // own transfer
    const [kind, entity] = (b.matched ?? "").split(":");
    const entry = kind === "cost" ? project.costs.find((c) => c.id === entity) : undefined;
    const account = project.accounts.find((a) => a.id === b.account);
    const owner = isOwner(entry?.owner) ? entry.owner : isOwner(account?.owner) ? account.owner : fallbackOwner;
    hits.push({ score, date: b.date, guess: { category, owner, name, from: `booking:${b.id}` } });
  }
  // Hits that know a category beat those that don't; then match quality, then the newest.
  hits.sort((x, y) => Number(y.guess.category !== "") - Number(x.guess.category !== "") || y.score - x.score || (y.date > x.date ? 1 : y.date < x.date ? -1 : 0));
  return hits[0]?.guess ?? none;
}

/** Lists that carry Paperless documents, by the kind the native inbox uses. */
const DOC_LISTS = { cost: "costs", income: "incomes", debt: "debts", savings: "savings", booking: "bookings", fuelup: "fuelUps", expense: "expenses" } as const;
export type DocKind = keyof typeof DOC_LISTS;

/** Links Paperless document `docId` to the entry `id` of `kind` (inbox "zuordnen");
 * unchanged project when the entry is gone. */
export function linkDocument(project: Project, kind: DocKind, id: string, docId: string, ref: { title: string; added?: string | null }): Project {
  const field = DOC_LISTS[kind];
  if (!field) throw new Error(`Unbekannte Art: ${kind}`);
  const list = (project[field] ?? []) as unknown as { id: string; documents?: Record<string, { title: string; added?: string | null }> }[];
  if (!list.some((x) => x.id === id)) return project;
  const next = list.map((x) => (x.id === id ? { ...x, documents: { ...(x.documents ?? {}), [docId]: { title: ref.title, added: ref.added ?? todayIso() } } } : x));
  return { ...project, [field]: next } as Project;
}
