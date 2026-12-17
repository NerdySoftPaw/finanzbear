// "Nach Empfänger zuordnen": open bank bookings grouped by payee and direction.
import { rulePayeeKey } from "../core";
import type { Project } from "../types";
import { isInternal, ownIds } from "./internal";

export interface PayeeGroup {
  /** Normalised payee (as assignment rules compare it). */
  key: string;
  label: string;
  ids: string[];
  total: number;
  accounts: string[];
  incoming: boolean;
}

/** Open, non-internal bank bookings since `since`, grouped by payee and direction –
 * biggest groups first. */
export function payeeGroups(project: Project, since: string): PayeeGroup[] {
  const own = ownIds(project);
  const map = new Map<string, PayeeGroup>();
  for (const b of project.bookings) {
    if (b.source === "manual" || b.matched || b.date < since || isInternal(project, b, own)) continue;
    const key = rulePayeeKey(b.payee, b.purpose);
    if (!key) continue;
    const k = `${key}|${b.amount > 0 ? "in" : "out"}`;
    const g = map.get(k) ?? { key, label: (b.payee || b.purpose).slice(0, 60), ids: [], total: 0, accounts: [], incoming: b.amount > 0 };
    g.ids.push(b.id);
    g.total += b.amount;
    if (!g.accounts.includes(b.account)) g.accounts.push(b.account);
    map.set(k, g);
  }
  return [...map.values()].sort((a, b) => b.ids.length - a.ids.length || Math.abs(b.total) - Math.abs(a.total));
}
