// What is really on the accounts today – no plan involved: the last known balance of each
// account plus the real bookings since then. Girokonten form "available now" (plus their
// Dispo, if set); PayPal, credit cards and cash are shown separately (credit cards with the
// remaining limit).
// Savings accounts and depots are not part of it.
import { accounts, displayName, matchedOf, nameOf } from "./accounts";
import type { IsoDate } from "./date";
import { cmpStr, round2 } from "./num";
import type { AccountKind, LiquidAccount, Liquidity, Project } from "./types";

const SEPARATE: AccountKind[] = ["paypal", "credit", "cash"];

export function liquidity(p: Project, today: IsoDate, recentCount = 5): Liquidity {
  const list = accounts(p);
  const giro: LiquidAccount[] = [];
  const other: LiquidAccount[] = [];
  const names = new Map<string, string>();
  for (const [a, owner] of list) {
    const kind = a.kind ?? "giro";
    const name = displayName(a, owner);
    names.set(a.id, name);
    if (kind !== "giro" && !SEPARATE.includes(kind)) continue;
    let balance: number | null = null;
    if (a.balance != null && a.balanceDate) {
      const since = p.bookings.filter((b) => b.account === a.id && b.date > a.balanceDate! && b.date <= today);
      balance = round2(since.reduce((sum, b) => sum + b.amount, a.balance));
    }
    const limit = (kind === "credit" || kind === "giro") && a.creditLimit != null && a.creditLimit > 0 ? a.creditLimit : null;
    const free = limit != null && balance != null ? round2(limit + balance) : null;
    const row: LiquidAccount = { id: a.id, name, ownerName: owner, kind, balance, balanceDate: a.balanceDate ?? null, limit, free };
    (kind === "giro" ? giro : other).push(row);
  }
  const recent = p.bookings
    .filter((b) => names.has(b.account) && b.date <= today)
    .sort((a, b) => cmpStr(b.date, a.date) || cmpStr(b.id, a.id))
    .slice(0, recentCount)
    .map((b) => {
      const m = matchedOf(b);
      const payee = (b.payee ?? "").trim();
      const purpose = (b.purpose ?? "").trim();
      return {
        id: b.id,
        account: b.account,
        accountName: names.get(b.account)!,
        date: b.date,
        amount: round2(b.amount),
        name: (m ? nameOf(p, m) : null) ?? (payee || purpose),
        detail: m ? payee : payee ? purpose : "",
      };
    });
  // Without Dispo an account below zero offers nothing – but doesn't eat the others' money.
  const available = round2(giro.reduce((sum, a) => sum + Math.max(0, a.balance ?? 0), 0));
  const known = giro.filter((a) => a.balance != null);
  const withOverdraft = round2(known.reduce((sum, a) => sum + a.balance! + (a.limit ?? 0), 0));
  return {
    available,
    complete: giro.every((a) => a.balance != null),
    withOverdraft: known.some((a) => a.limit != null) ? withOverdraft : null,
    giro,
    other,
    recent,
  };
}
