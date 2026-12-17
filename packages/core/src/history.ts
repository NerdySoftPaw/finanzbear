// Monthly snapshots ("Monatsstände") of a plan's key figures.
import { sum } from "./num";
import type { Snapshot, Summary } from "./types";

/** Key figures of a summary computed for `month`. */
export const snapshotFromSummary = (month: string, s: Summary): Snapshot => ({
  month,
  income: s.totalIncome,
  costs: s.totalCosts,
  debt: s.totalDebt,
  savings: s.totalSavings,
  balance: s.balance,
  savingsBalance: sum(s.savingsByOwner.map((a) => a.amount)),
  debtRemaining: sum(s.debtByOwner.map((a) => a.amount)),
  categories: s.categories,
  persons: s.persons.map((p) => ({ name: p.name, income: p.income, transfer: p.transferDue, rest: p.rest })),
});
