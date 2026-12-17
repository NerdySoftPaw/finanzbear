// Actual spending per category from the real bookings, next to the plan.
import { INTERNAL, isInternal, NO_MATCH, ownIds } from "./accounts";
import { compute } from "./compute";
import { ymOf, type IsoDate } from "./date";
import { withDebits } from "./fuel";
import { isReturnPair } from "./model";
import { cmpStr, dedup, round2 } from "./num";
import { monthBounds } from "./schedule";
import type { Actuals, Booking, CategoryActual, Project } from "./types";

export { INTERNAL };
export const DEBTS = "Kredite & Raten";
export const SAVINGS = "Sparen";

const asciiLower = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
export const eqIgnoreAsciiCase = (a: string, b: string) => asciiLower(a) === asciiLower(b);

/** Category of an outgoing booking; null = moved between own accounts. */
export function categoryOf(p: Project, own: Set<string>, b: Booking): string | null {
  // A returned debit and its return booking cancel out: no spending.
  if (isReturnPair(b.matched)) return null;
  const matched = b.matched && b.matched !== NO_MATCH ? b.matched : null;
  if (isInternal(p, own, b)) return null;
  if ((b.category ?? "").trim() !== "") return (b.category ?? "").trim();
  if (!matched) return "";
  const i = matched.indexOf(":");
  const kind = i < 0 ? matched : matched.slice(0, i);
  const rest = i < 0 ? "" : matched.slice(i + 1);
  const j = rest.lastIndexOf(":");
  const entity = j < 0 ? rest : rest.slice(0, j);
  if (kind === "cost") return withDebits(p).costs.find((e) => e.id === entity)?.category.trim() ?? "";
  if (kind === "debt") return DEBTS;
  if (kind === "saving") return SAVINGS;
  return "";
}

export function actuals(p: Project, y: number, m: number, today: IsoDate): Actuals {
  const [from, to] = monthBounds(y, m);
  const key = ymOf(y, m);
  const own = ownIds(p);
  const actual = new Map<string, number>();
  let uncategorized = 0;
  let count = 0;
  let internal = 0;
  const accounts: string[] = [];
  for (const b of p.bookings.filter((x) => x.date >= from && x.date <= to)) {
    if (!accounts.includes(b.account)) accounts.push(b.account);
    // A returned debit and its return booking cancel out (neither spending nor transfer).
    if (isReturnPair(b.matched)) continue;
    if (b.amount >= 0) {
      const c = (b.category ?? "").trim();
      if (c !== "" && c !== INTERNAL && !(b.matched ?? "").startsWith("transfer:")) actual.set(c, (actual.get(c) ?? 0) - b.amount);
      continue;
    }
    const c = categoryOf(p, own, b);
    if (c === null) internal += -b.amount;
    else if (c === "") {
      uncategorized += -b.amount;
      count++;
    } else actual.set(c, (actual.get(c) ?? 0) + -b.amount);
  }
  const summary = compute({ ...p, referenceMonth: key }, today);
  const plan = new Map(summary.categories.map((a) => [a.label, a.amount]));
  const saving = summary.savings.reduce((a, s) => a + s.refMonthSaving, -0);
  if (saving > 0) plan.set(SAVINGS, saving);
  const budget = (c: string) => {
    const b = p.budgets.find((x) => eqIgnoreAsciiCase(x.category.trim(), c));
    return b ? round2(b.amount) : null;
  };
  const names = dedup([...plan.keys(), ...actual.keys()].sort(cmpStr));
  const rows: CategoryActual[] = names
    .map((c) => ({
      plan: round2(plan.get(c) ?? 0),
      actual: round2(actual.get(c) ?? 0),
      budget: budget(c),
      category: c === "" ? "Ohne Kategorie" : c,
    }))
    .filter((r) => r.plan > 0 || r.actual > 0);
  rows.sort((a, b) => Math.max(b.actual, b.plan) - Math.max(a.actual, a.plan));
  accounts.sort(cmpStr);
  return { month: key, rows, uncategorized: round2(uncategorized), uncategorizedCount: count, internal: round2(internal), accountsWithData: accounts };
}
