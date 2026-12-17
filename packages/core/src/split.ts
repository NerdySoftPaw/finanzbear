// Collective debits ("Sammelabbuchung"): one booking pays several planned payments.
import { addDays, diffDays } from "./date";
import { covers } from "./model";
import { cmpStr, round } from "./num";
import { expected, matchId } from "./reconcile";
import type { Booking, Expected, Project } from "./types";

const MAX_CANDIDATES = 16;
const cents = (x: number) => round(Math.abs(x) * 100);
const popcount = (n: number) => {
  let c = 0;
  for (; n; n &= n - 1) c++;
  return c;
};

/** Open planned payments that add up exactly to the booking (≥ 2; fewest, then nearest). */
export function suggestSplit(p: Project, booking: Booking): Expected[] {
  const used = new Set<string>([...p.bookings.filter((b) => b.id !== booking.id).flatMap((b) => covers(b)), ...p.matches.map((m) => m.id)]);
  const incoming = booking.amount > 0;
  const dist = (e: Expected) => Math.abs(diffDays(e.date, booking.date));
  const cands = expected(p, addDays(booking.date, -35), addDays(booking.date, 10))
    .filter((e) => (e.kind === "income") === incoming && !used.has(matchId(e)) && e.amount > 0)
    .sort((a, b) => Number(a.account !== booking.account) - Number(b.account !== booking.account) || dist(a) - dist(b))
    .slice(0, MAX_CANDIDATES);
  const target = cents(booking.amount);
  const n = cands.length;
  let best: [number, number, number] | null = null;
  for (let mask = 1; mask < 1 << n; mask++) {
    const count = popcount(mask);
    if (count < 2 || (best && count > best[0])) continue;
    let sum = 0;
    let d = 0;
    for (let i = 0; i < n; i++)
      if (mask & (1 << i)) {
        sum += cents(cands[i].amount);
        d += dist(cands[i]);
      }
    if (Math.abs(sum - target) <= 1 && (!best || count < best[0] || (count === best[0] && d < best[1]))) best = [count, d, mask];
  }
  if (!best) return [];
  const mask = best[2];
  return cands.filter((_, i) => mask & (1 << i)).sort((a, b) => cmpStr(a.date, b.date));
}
