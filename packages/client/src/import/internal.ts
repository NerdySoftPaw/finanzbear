// Transfers between own accounts (mirrors packages/core/src/accounts.ts is_internal).
import type { Booking, Project } from "../types";

const normId = (s: string) => s.replace(/\s/g, "").toUpperCase();

/** IBANs and further identifiers of the plan's own accounts. */
export function ownIds(p: Project): Set<string> {
  const out = new Set<string>();
  for (const a of p.accounts) {
    const iban = normId(a.iban ?? "");
    if (iban.length >= 15) out.add(iban);
    for (const i of a.identifiers ?? []) if (normId(i).length >= 4) out.add(normId(i));
  }
  return out;
}

/** Category "Umbuchung", assigned as transfer, the other side is an own account, or the
 * text matches the recognition texts of another own account. */
export function isInternal(p: Project, b: Booking, own = ownIds(p)): boolean {
  if (b.category === "Umbuchung" || b.matched?.startsWith("transfer:")) return true;
  if (b.counterIban && own.has(normId(b.counterIban))) return true;
  const text = `${b.payee} ${b.purpose}`.toLowerCase();
  return p.accounts.some(
    (a) => a.id !== b.account && !a.archived && (a.internalPatterns ?? []).some((x) => x.trim().length >= 3 && text.includes(x.trim().toLowerCase())),
  );
}

/** Ids of the internal bookings (all of them, or of `ids` only). */
export function internalIds(p: Project, ids?: string[] | null): string[] {
  const own = ownIds(p);
  const only = ids ? new Set(ids) : null;
  return p.bookings.filter((b) => (!only || only.has(b.id)) && isInternal(p, b, own)).map((b) => b.id);
}

/** Outgoing bookings of the month that have no category yet (own transfers left out). */
export function uncategorized(p: Project, month: string): Booking[] {
  const own = ownIds(p);
  return p.bookings.filter(
    (b) => b.date.startsWith(month) && b.amount < 0 && !b.category && (!b.matched || b.matched === "none") && !isInternal(p, b, own),
  );
}
