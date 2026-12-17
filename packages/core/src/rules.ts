// Assignment rules ("Zuordnungsregeln"): bookings of a payee always belong to a plan
// entry. Applied on the server after a bank fetch and in the app.
import { addDays, diffDays, type IsoDate } from "./date";
import { covers } from "./model";
import { cmpStr, round2 } from "./num";
import { expected, matchId } from "./reconcile";
import { NOTHING, parseTarget } from "./sync";
import type { BankMatch, Booking, Expected, Project, Rule } from "./types";

export { NOTHING, parseTarget };
const MAX_AGE_DAYS = 60;
const WINDOW_DAYS = 20;
const FORMS = ["gmbh", "ag", "kg", "se", "e.v.", "ug", "co.", "co", "mbh", "europe", "s.a.r.l.", "sarl"];

const words = (s: string) => s.split(/\s+/u).filter((w) => w !== "");
const utf8Len = (s: string) => new TextEncoder().encode(s).length;

/** Payee without ids, numbers and legal forms. */
export function payeeKey(payee: string, purpose: string): string {
  const base = payee.trim() === "" ? purpose : payee;
  const kept = words(base.toLowerCase()).filter((w) => !FORMS.includes(w) && w !== "ltd");
  const cleaned = [...kept.join(" ")].map((c) => (/[0-9]/.test(c) ? " " : /\p{Alphabetic}/u.test(c) || c === "&" || c === "+" || c === " " ? c : " ")).join("");
  return [...words(cleaned).join(" ")].slice(0, 40).join("");
}

const normIban = (s: string) => s.replace(/\s/gu, "").toUpperCase();
const normText = (s: string) => words(s.toLowerCase()).join(" ");

/** Whether the booking is one the rule describes. */
export function ruleFits(rule: Rule, b: Booking): boolean {
  const t = parseTarget(rule.target);
  if (!t) return false;
  const [kind] = t;
  if (kind !== NOTHING && (kind === "income") !== b.amount > 0) return false;
  if ((rule.account ?? "") !== "" && rule.account !== b.account) return false;
  const iban = normIban(rule.iban ?? "");
  const payee = payeeKey(rule.payee ?? "", "");
  const byIban = iban !== "" && normIban(b.counterIban ?? "") === iban;
  const byPayee = payee !== "" && payeeKey(b.payee ?? "", b.purpose ?? "").includes(payee);
  if (!(byIban || byPayee)) return false;
  const purpose = normText(rule.purpose ?? "");
  return purpose === "" || normText(`${b.purpose} ${b.payee}`).includes(purpose);
}

export interface RuleMatch {
  rule: string;
  booking: string;
  matchId: string;
  kind: string;
  entity: string;
  due: IsoDate;
}

function usedIds(p: Project): Set<string> {
  return new Set([...p.bookings.flatMap((b) => covers(b)), ...p.matches.map((m) => m.id)]);
}

export function findMatches(p: Project, today: IsoDate): RuleMatch[] {
  const since = addDays(today, -MAX_AGE_DAYS);
  return find(p, (b) => b.date >= since);
}

export function findMatchesIn(p: Project, ids: Set<string>): RuleMatch[] {
  return find(p, (b) => ids.has(b.id));
}

function find(p: Project, include: (b: Booking) => boolean): RuleMatch[] {
  if (p.rules.length === 0) return [];
  const used = usedIds(p);
  const open = p.bookings
    .filter((b) => b.matched == null && (b.source ?? "manual") !== "manual" && include(b))
    .sort((a, b) => cmpStr(a.date, b.date) || cmpStr(a.id, b.id));
  const out: RuleMatch[] = [];
  for (const b of open) {
    for (const rule of p.rules.filter((r) => ruleFits(r, b))) {
      const t = parseTarget(rule.target);
      if (!t) continue;
      const [kind, entity] = t;
      if (kind === NOTHING) {
        out.push({ rule: rule.id, booking: b.id, matchId: NOTHING, kind: NOTHING, entity: "", due: b.date });
        break;
      }
      const window = expected(p, addDays(b.date, -WINDOW_DAYS), addDays(b.date, WINDOW_DAYS));
      let best: Expected | null = null;
      let bestKey: [number, IsoDate] | null = null;
      for (const e of window) {
        if (e.kind !== kind || e.entity !== entity || used.has(matchId(e))) continue;
        if (Math.abs(Math.abs(b.amount) - e.amount) > Math.max(rule.tolerance ?? 0.3, 0) * e.amount + 0.005) continue;
        const key: [number, IsoDate] = [Math.abs(diffDays(e.date, b.date)), e.date];
        if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) [best, bestKey] = [e, key];
      }
      if (best) {
        const id = matchId(best);
        used.add(id);
        out.push({ rule: rule.id, booking: b.id, matchId: id, kind: best.kind, entity: best.entity, due: best.due });
        break;
      }
    }
  }
  return out;
}

/** The project with the rule assignments applied, or null when nothing was assigned. */
export function apply(p: Project, today: IsoDate): Project | null {
  return applyFound(p, findMatches(p, today));
}

export function applyFound(project: Project, found: RuleMatch[]): Project | null {
  if (found.length === 0) return null;
  const p: Project = { ...project, bookings: project.bookings.map((b) => ({ ...b })), matches: [...project.matches], debts: project.debts.map((d) => ({ ...d, overrides: { ...d.overrides } })) };
  for (const m of found) {
    const b = p.bookings.find((x) => x.id === m.booking);
    if (!b) continue;
    b.matched = m.matchId;
    if (m.kind === NOTHING) continue;
    const record: BankMatch = { id: m.matchId, txDate: b.date, amount: round2(b.amount), payee: b.payee ?? "", purpose: b.purpose ?? "", auto: true };
    p.matches = p.matches.filter((x) => x.id !== record.id);
    p.matches.push(record);
    if (m.kind === "debt") {
      const d = p.debts.find((x) => x.id === m.entity);
      if (d) {
        const o = d.overrides[m.due] ?? { newDate: null, paid: null, note: "" };
        d.overrides = Object.fromEntries(Object.entries({ ...d.overrides, [m.due]: { ...o, paid: true } }).sort((a, b) => cmpStr(a[0], b[0])));
      }
    }
  }
  return p;
}

/** Bulk assignment: one (unsaved) rule applied to the given bookings, whatever their age. */
export function applyRuleTo(project: Project, rule: Rule, ids: Set<string>): [Project, number] {
  const found = findMatchesIn({ ...project, rules: [rule] }, ids);
  const p = applyFound(project, found);
  return p ? [p, found.length] : [project, 0];
}

/** A rule suggested for a booking assigned by hand: by IBAN, else by payee. */
export function suggest(b: Booking, target: string, id: string, createdBy: string): Rule | null {
  if (!parseTarget(target)) return null;
  const iban = normIban(b.counterIban ?? "");
  const payee = payeeKey(b.payee ?? "", b.purpose ?? "");
  if (utf8Len(iban) < 15 && utf8Len(payee) < 3) return null;
  const byIban = utf8Len(iban) >= 15;
  return { id, target, account: b.account, payee: byIban ? "" : payee, iban: byIban ? iban : "", purpose: "", tolerance: 0.3, createdBy };
}
