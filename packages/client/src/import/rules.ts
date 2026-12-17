// Assignment rules ("Zuordnungsregeln") on the web side. Matching itself happens in
// the core (packages/core/src/rules.ts) – on the server after a bank fetch and here
// via WASM – so both assign the same way.
import { applyRules, suggestRule } from "../core";
import type { Booking, Project, Rule } from "../types";
import { newId } from "../util";

/** Rule target "gehört zu nichts im Plan" (own transfers, top-ups …). */
export const NOTHING = "none";

/** `cost:<id>:<due>` → `cost:<id>`, "none" → "none" (null for transfers and fuel debits). */
export function targetOf(matched: string | null | undefined): string | null {
  if (matched === NOTHING) return NOTHING;
  const m = /^(cost|income|debt):([^:]+):[^:]+$/.exec(matched ?? "");
  return m ? `${m[1]}:${m[2]}` : null;
}

const sameRule = (a: Rule, b: Rule) => a.target === b.target && a.account === b.account && a.payee === b.payee && a.iban === b.iban && a.purpose === b.purpose;

/** Rule for "künftig immer so zuordnen" of a booking assigned by hand. */
export function ruleFor(b: Booking, createdBy = ""): Rule | null {
  const target = targetOf(b.matched);
  if (!target) return null;
  return suggestRule(b, target, newId(), createdBy);
}

/** Whether an equal rule exists already (then the checkbox is not offered). */
export function hasRule(project: Project, rule: Rule | null): boolean {
  return !!rule && (project.rules ?? []).some((r) => sameRule(r, rule));
}

/** Adds the rules (without duplicates) and applies all rules to open bookings. */
export function addRules(project: Project, rules: Rule[]): Project {
  const add = rules.filter((r, i) => !hasRule(project, r) && rules.findIndex((x) => sameRule(x, r)) === i);
  if (add.length === 0) return project;
  const next = { ...project, rules: [...(project.rules ?? []), ...add] };
  return applyRules(next) ?? next;
}

/** Name of the rule's plan entry. */
export function targetName(project: Project, target: string): string {
  if (target === NOTHING) return "gehört zu nichts im Plan";
  const [kind, id] = target.split(":");
  const list = kind === "cost" ? project.costs : kind === "income" ? project.incomes : kind === "debt" ? project.debts : [];
  return list.find((e) => e.id === id)?.name ?? "(gelöschter Eintrag)";
}
