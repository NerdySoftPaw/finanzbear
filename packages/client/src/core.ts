// The shared TypeScript core (packages/core): identical numbers and XLSX files in
// browser, PWA, desktop and server – and available offline.
//
// Inputs are validated like before (unknown/invalid values throw, missing fields get
// their defaults), outputs are plain JSON-compatible objects.
import * as core from "@finanzbear/core";
import type { Entity, EntityFields, EntityKind } from "./sync/types";
import type { AccountLedger, Liquidity, Actuals, Debt, Forecast, Insights, Expected, ExtraEffect, PayoffResult, PayoffStrategy, Project, Projection, Summary, Booking, Rule, MonthHealth, RefinanceInput, RefinanceResult, ScheduledExtra, Drift, MonthReport, EmergencyFund, Subscription, NetWorthPoint, OpenBooking } from "./types";
import { todayIso } from "./util";

/** Kept for callers from the WASM era: the TS core needs no initialisation. */
export const coreReady: Promise<void> = Promise.resolve();

const parse = (p: Project): Project => core.parseProject(p);
const out = (p: Project): Project => core.projectToJson(p) as unknown as Project;
const booking = (b: Booking): Booking => core.parseStruct<Booking>("Booking", b);
const rule = (r: Rule): Rule => core.parseStruct<Rule>("Rule", r);

export async function compute(project: Project): Promise<Summary> {
  return core.compute(parse(project), todayIso());
}

export async function exportXlsx(project: Project): Promise<Uint8Array> {
  // Loaded on demand: the writer is only needed for the download.
  const { exportXlsx } = await import("@finanzbear/core/xlsx");
  return exportXlsx(parse(project), todayIso());
}

/** Entities → Project (deleted/invalid entities are skipped). */
export function assemble(entities: Entity[], year: number, referenceMonth: string): Project {
  return out(core.assemble(entities as core.Entity[], year, referenceMonth));
}

/** Project → flat entity fields. */
export function explode(project: Project): { kind: EntityKind; id: string; data: EntityFields }[] {
  return core.explode(parse(project)) as { kind: EntityKind; id: string; data: EntityFields }[];
}

/** Effect of an extra repayment. */
export function simulateExtra(debt: Debt, date: string, amount: number): ExtraEffect {
  return core.simulateExtra(core.parseStruct<Debt>("Debt", debt), date, amount, todayIso());
}

/** Debt payoff with `extra` €/month and a strategy. */
export function payoff(project: Project, extra: number, strategy: PayoffStrategy): PayoffResult {
  return core.payoff(parse(project), extra, strategy, todayIso());
}

/** Payments the plan expects within from..to. */
export function expectedPayments(project: Project, from: string, to: string): Expected[] {
  return core.expected(parse(project), from, to);
}

/** Accounts with balances and executed bookings within from..to. */
export function accountLedger(project: Project, from: string, to: string): AccountLedger {
  return core.accountLedger(parse(project), from, to, todayIso());
}

/** What is really on the accounts today (no plan) and the last bookings. */
export function liquidity(project: Project, recent = 5): Liquidity {
  return core.liquidity(parse(project), todayIso(), recent);
}

function month(m: string): [number, number] {
  const ym = core.parseMonth(m);
  if (!ym) throw new Error("Ungültiger Monat");
  return ym;
}

/** Actual spending per category vs. plan for "YYYY-MM". */
export function monthActuals(project: Project, m: string): Actuals {
  return core.actuals(parse(project), ...month(m), todayIso());
}

/** Expected balance per account (with a known balance) over the next days. */
export function balanceForecast(project: Project, days = 60): Forecast[] {
  return core.balanceForecast(parse(project), todayIso(), days);
}

/** Month-by-month forecast (rest, balances, debt, savings). */
export function projection(project: Project, months: number): Projection {
  return core.projection(parse(project), todayIso(), months);
}

/** Budget pace, unusual bookings and savings at the recent pace. */
export function insights(project: Project): Insights {
  return core.insights(parse(project), todayIso());
}

/** Project with the assignment rules applied, or null when nothing was assigned. */
export function applyRules(project: Project, today: string = todayIso()): Project | null {
  const p = core.applyRules(parse(project), today);
  return p ? out(p) : null;
}

/** Rule for "künftig immer so zuordnen" (by IBAN, else payee), or null. */
export function suggestRule(b: Booking, target: string, id: string, createdBy: string): Rule | null {
  return core.suggestRule(booking(b), target, id, createdBy);
}

/** Whether the rule describes the booking. */
export function ruleFits(r: Rule, b: Booking): boolean {
  return core.ruleFits(rule(r), booking(b));
}

/** How many bookings each rule describes (assigned or not) – shows whether a rule works. */
export function ruleHits(project: Project): Record<string, number> {
  const bookings = project.bookings.map(booking);
  return Object.fromEntries(
    project.rules.map((r) => {
      const x = rule(r);
      return [r.id, bookings.filter((b) => core.ruleFits(x, b)).length];
    }),
  );
}

/** Plan health of a month "YYYY-MM". */
export function monthHealth(project: Project, m: string): MonthHealth {
  return core.monthHealth(parse(project), ...month(m), todayIso());
}

/** Rescheduling comparison and the new loan. */
export function refinance(project: Project, input: RefinanceInput): RefinanceResult {
  const r = core.refinance(parse(project), input, todayIso());
  return { ...r, newDebt: core.serializeStruct("Debt", r.newDebt as never) as unknown as Debt };
}

/** Extra repayments a payoff strategy makes (to record in a scenario). */
export function payoffSchedule(project: Project, extra: number, strategy: PayoffStrategy): ScheduledExtra[] {
  return core.payoffSchedule(parse(project), extra, strategy, todayIso());
}

/** Open planned payments that add up to the booking (collective debit). */
export function suggestSplit(project: Project, b: Booking): Expected[] {
  return core.suggestSplit(parse(project), booking(b));
}

/** Regular entries booked differently from the plan for months. */
export function drifts(project: Project): Drift[] {
  return core.drifts(parse(project), todayIso());
}

/** Monthly report of "YYYY-MM". */
export function monthReport(project: Project, m: string): MonthReport {
  return core.monthReport(parse(project), ...month(m), todayIso());
}

/** Applies one (not stored) rule to the given bookings, whatever their age. */
export function applyRuleTo(project: Project, r: Rule, ids: string[]): { project: Project; assigned: number } {
  const [p, assigned] = core.applyRuleTo(parse(project), rule(r), new Set(ids));
  return { project: out(p), assigned };
}

/** Emergency fund target ("Notgroschen") and progress. */
export function emergencyFund(project: Project): EmergencyFund {
  return core.emergencyFund(parse(project), todayIso());
}

/** Subscriptions with yearly cost and status. */
export function subscriptions(project: Project): Subscription[] {
  return core.subscriptions(parse(project), todayIso());
}

/** Net worth per month (past from the ledger, future from the forecast). */
export function netWorth(project: Project, back = 12, ahead = 12): NetWorthPoint[] {
  return core.netWorth(parse(project), todayIso(), back, ahead);
}

/** Larger purchases without a receipt. */
export function missingReceipts(project: Project, min = 100): OpenBooking[] {
  return core.missingReceipts(parse(project), todayIso(), min);
}

/** Normalised payee exactly as assignment rules compare it. */
export const rulePayeeKey = (payee: string, purpose: string): string => core.payeeKey(payee, purpose);
