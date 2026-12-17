// The automatic assignment of bank bookings, in one order for web and native apps (always
// on the real data): what comes from the bank is assigned as far as it is certain.
import { applyRules } from "../core";
import type { Project } from "../types";
import { autoMatch } from "./autoMatch";
import { detectReturns } from "./returns";
import { detectTransfers } from "./transfers";

/**
 * 1. Assignment rules (the server applies them on bank fetches too; here they cover CSV
 *    imports and bookings that arrived while the rules changed) – a debit has to be
 *    assigned before its return can be paired with it.
 * 2. Returned debits: the return booking is taken before transfers/autoMatch could read
 *    it as a transfer or an income, and the payment the debit had paid is open again …
 * 3. … so the rules run once more for a new debit of that payment (retry by the creditor).
 * 4. Transfers to the joint account, 5. sure matches with the plan's payments.
 * Returns the changed project, or null if nothing was assigned.
 */
export function autoAssignChain(project: Project, today: string): Project | null {
  const ruled = applyRules(project, today);
  let p = ruled ?? project;
  const returned = detectReturns(p, today);
  if (returned) p = applyRules(returned, today) ?? returned;
  const withTransfers = detectTransfers(p, today);
  if (withTransfers) p = withTransfers;
  p = autoMatch(p, today) ?? p;
  return p === project ? null : p;
}
