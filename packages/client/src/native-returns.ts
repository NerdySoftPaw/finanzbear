// Returned direct debits for the native apps (JSON in, JSON out; engine module "returns").
//   FB.call("returns.detect", '[project, "2026-11-24"]') → project or null
//   FB.call("returns.pair", '[project, bookingId]')     → badge info or null
//   FB.call("returns.undo", '[project, bookingId]')     → project ("Zuordnung rückgängig")
import { detectReturns, returnPair, undoReturn } from "./import/returns";
import type { Project } from "./types";

/** Pairs new return bookings with their debits (also part of `plan.autoAssign`); null = nothing new. */
export function detect(project: Project, today: string): Project | null {
  return detectReturns(project, today);
}

export interface ReturnBadge {
  /** "returned": this debit was returned; "return": this booking returned a debit. */
  role: "returned" | "return";
  /** Id of the other booking (null if it was deleted). */
  partner: string | null;
  /** Planned payments open again (`<kind>:<entity>:<due>`) and their names. */
  payments: string[];
  names: string[];
  amount: number;
  /** Short text for the booking row / sheet. */
  text: string;
}

/** Badge info ("Rücklastschrift") of a booking, null when it is no part of a pairing. */
export function pair(project: Project, bookingId: string): ReturnBadge | null {
  const p = returnPair(project, bookingId);
  if (!p) return null;
  const partner = (p.role === "returned" ? p.ret?.id : p.original?.id) ?? null;
  const what = p.names.length ? p.names.join(", ") : "Zahlung";
  const text = p.role === "returned" ? `Zurückgebucht – ${what} ist wieder offen` : `Rücklastschrift: ${what} wieder offen – Zahlung nachholen`;
  return { role: p.role, partner, payments: p.payments, names: p.names, amount: p.amount, text };
}

/** Undoes the pairing of the booking (either one): the debit pays its payments again. */
export function undo(project: Project, bookingId: string): Project {
  return undoReturn(project, bookingId);
}
