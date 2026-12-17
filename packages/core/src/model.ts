// Helpers on the data model (ported from the Rust core's model.rs).
import { JOINT, JOINT_NAME, type AccountKind, type DebtKind, type Entry, type Interval, type Person, type Project } from "./types";

export { JOINT, JOINT_NAME };

/** Periods per year (one-off counts like monthly where a period is needed). */
export function periodsPerYear(i: Interval): number {
  switch (i) {
    case "once":
    case "monthly":
      return 12;
    case "weekly":
      return 52;
    case "biweekly":
      return 26;
    case "bimonthly":
      return 6;
    case "quarterly":
      return 4;
    case "halfyearly":
      return 2;
    case "yearly":
      return 1;
  }
}

/** Factor that converts one payment into an average monthly amount (one-off: 1). */
export const monthlyFactor = (i: Interval): number => (i === "once" ? 1 : periodsPerYear(i) / 12);

export const INTERVAL_LABEL: Record<Interval, string> = {
  once: "einmalig",
  weekly: "wöchentlich",
  biweekly: "2-wöchentlich",
  monthly: "monatlich",
  bimonthly: "2-monatlich",
  quarterly: "quartalsweise",
  halfyearly: "halbjährlich",
  yearly: "jährlich",
};

export const DEBT_KIND_LABEL: Record<DebtKind, string> = {
  loan: "Kredit",
  once: "Einmalzahlung",
  later: "Später bezahlen",
  installments: "Ratenzahlung",
};

export const ACCOUNT_KIND_LABEL: Record<AccountKind, string> = {
  giro: "Girokonto",
  credit: "Kreditkarte",
  paypal: "PayPal",
  savings: "Tagesgeld",
  depot: "Depot",
  cash: "Bargeld",
};

export const isLiquid = (k: AccountKind) => k !== "savings" && k !== "depot";

export const personOf = (p: Project, owner: string): Person | undefined => p.persons.find((x) => x.id === owner);
export const ownerName = (p: Project, owner: string): string => personOf(p, owner)?.name ?? JOINT_NAME;
/** Person id, or JOINT (also for unknown ids). */
export const ownerKey = (p: Project, owner: string): string => personOf(p, owner)?.id ?? JOINT;
export const isMainAccount = (p: Project, id: string): boolean => id === JOINT || personOf(p, id) !== undefined;

function furtherAccount(p: Project, id: string) {
  return p.accounts.find((a) => a.id === id && !a.archived && !isMainAccount(p, id));
}

/** Owner key of an account: the id of a main account, the owner of a further one. */
export function accountOwner(p: Project, id: string): string {
  if (isMainAccount(p, id)) return id;
  const a = p.accounts.find((x) => x.id === id);
  return a ? ownerKey(p, a.owner ?? "") : JOINT;
}

/** Account the payments of an entry are booked on (own account if valid, else the owner's main one). */
export function accountOf(p: Project, owner: string, account: string | null | undefined): string {
  if (account && (isMainAccount(p, account) || furtherAccount(p, account))) return account;
  return ownerKey(p, owner);
}

export const accountKind = (p: Project, id: string): AccountKind => p.accounts.find((a) => a.id === id)?.kind ?? "giro";

/** A returned direct debit points to its return booking: `returned:<returnBookingId>`. */
export const RETURNED_PREFIX = "returned:";
/** The return booking (Rücklastschrift) points to the returned debit: `return:<originalBookingId>`. */
export const RETURN_PREFIX = "return:";

/**
 * Part of a returned direct debit (the debit or its return booking). Both are handled (not
 * open, nothing to assign) but pay no planned payment; the returned debit keeps the payments
 * it covered before in `also`, only so the pairing can be undone.
 */
export const isReturnPair = (matched: string | null | undefined): boolean => !!matched && (matched.startsWith(RETURNED_PREFIX) || matched.startsWith(RETURN_PREFIX));

/** Planned payments a booking covers (`matched` unless "none", plus `also`; none for a returned debit). */
export function covers(b: { matched?: string | null; also?: string[] }): string[] {
  if (isReturnPair(b.matched)) return [];
  return [...(b.matched && b.matched !== "none" ? [b.matched] : []), ...(b.also ?? [])];
}

export type { Entry };
