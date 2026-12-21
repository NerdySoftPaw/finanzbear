// Read-only access without a session: Home Assistant sensors (bearer token) and a
// private calendar feed (token in the URL). Tokens are per user and plan, stored
// hashed, and can be revoked at any time.
import {
  accountKind,
  accountLedger,
  accounts,
  addDays,
  contractStatus,
  compute,
  covers,
  displayName,
  expected,
  firstOfMonth,
  fixed,
  isLiquid,
  JOINT,
  matchId,
  monthHealth,
  ownerKey,
  projection,
  round,
  sum,
  moneyIn,
  type IsoDate,
  type Lang,
  type Project,
} from "@finanzbear/core";
import type { Hono } from "hono";
import { z } from "zod";
import { authUser, hashToken, newToken } from "./auth";
import { now } from "./db";
import { badRequest, unauthorized } from "./error";
import { body, route } from "./http";
import { userLang } from "./i18n";
import { msg } from "./messages";
import { requireMember } from "./plans";
import { loadProject } from "./push";
import type { State } from "./state";
import { localToday } from "./time";

const KINDS = ["ha", "ical"];

/** (plan, user, person) of a valid token of this kind. */
function resolveToken(s: State, token: string, kind: string): { planId: string; userId: string; person: string | null } {
  const hash = hashToken(token.trim());
  const row = s.db.get<{ plan_id: string; user_id: string }>("SELECT plan_id, user_id FROM api_tokens WHERE token_hash = ? AND kind = ?", hash, kind);
  if (!row) throw unauthorized();
  s.db.run("UPDATE api_tokens SET last_used = ? WHERE token_hash = ?", now(), hash);
  const person = s.db.get<{ person_id: string | null }>("SELECT person_id FROM plan_members WHERE plan_id = ? AND user_id = ?", row.plan_id, row.user_id)?.person_id ?? null;
  return { planId: row.plan_id, userId: row.user_id, person };
}

/** Figures for Home Assistant sensors. */
export function haSummary(project: Project, planName: string, today: IsoDate) {
  const month = today.slice(0, 7);
  const s = compute({ ...project, referenceMonth: month }, today);
  const ledger = accountLedger(project, today, today, today);
  const balances: Record<string, number> = {};
  for (const a of ledger.accounts) if (a.balance != null) balances[a.name] = a.balance;
  const liquid = sum(ledger.accounts.filter((a) => isLiquid(accountKind(project, a.id)) && a.balance != null).map((a) => a.balance!));
  const booked = new Set(project.bookings.flatMap((b) => covers(b)));
  let next = null as ReturnType<typeof expected>[number] | null;
  for (const e of expected(project, today, addDays(today, 45))) if (e.kind !== "income" && e.date >= today && !booked.has(matchId(e)) && (!next || e.date < next.date)) next = e;
  const pr = projection(project, today, 1);
  const prev = addDays(firstOfMonth(today), -1);
  const h = monthHealth(project, Number(prev.slice(0, 4)), Number(prev.slice(5, 7)), today);
  return {
    plan: planName,
    month,
    rest: s.balance,
    persons: Object.fromEntries(s.persons.map((p) => [p.name, p.rest])),
    transfers: Object.fromEntries(s.persons.map((p) => [p.name, p.transferDue])),
    balances,
    balanceTotal: round(liquid * 100) / 100,
    nextPayment: next ? { name: next.name, date: next.date, amount: next.amount, account: next.account } : null,
    debtRemaining: pr.months[0]?.debtRemaining ?? null,
    debtFreeOn: pr.debtFreeOn,
    healthRatio: round(h.ratio * 100),
    openItems: h.open.length + h.missing.length + h.deviations.length,
  };
}

function eur(v: number): string {
  const s = fixed(Math.abs(v), 2);
  const [int, frac = "00"] = s.split(".");
  let grouped = "";
  for (let i = 0; i < int.length; i++) {
    if (i > 0 && (int.length - i) % 3 === 0) grouped += ".";
    grouped += int[i];
  }
  return `${grouped},${frac} €`;
}

const icsEscape = (s: string) => s.replaceAll("\\", "\\\\").replaceAll(";", "\;").replaceAll(",", "\\,").replaceAll("\n", "\\n");
const compact = (d: IsoDate) => d.replaceAll("-", "");

/** Calendar of the next 12 months: planned payments (the person's and the joint ones) and notice deadlines. */
export function calendar(project: Project, person: string | null, today: IsoDate, at = new Date(), lang: Lang = "de"): string {
  const money = (v: number) => (lang === "de" ? eur(v) : moneyIn(Math.abs(v), lang));
  const mine = (owner: string) => person == null || owner === person || owner === JOINT;
  const events: [string, IsoDate, string, string][] = [];
  const accs = accounts(project);
  for (const e of expected(project, addDays(today, -30), addDays(today, 365)).filter((e) => mine(e.owner))) {
    const sign = e.kind === "income" ? "+" : "−";
    const acc = accs.find(([a]) => a.id === e.account);
    events.push([matchId(e), e.date, `${e.name} ${sign}${money(e.amount)}`, acc ? displayName(acc[0], acc[1]) : ""]);
  }
  const withContract = [...project.costs, ...project.incomes, ...project.debts] as { id: string; name: string; owner: string; contract?: Parameters<typeof contractStatus>[0] | null }[];
  for (const x of withContract) {
    if (!x.contract || !mine(ownerKey(project, x.owner))) continue;
    const by = contractStatus(x.contract, today, 0).noticeBy;
    if (by) events.push([`notice:${x.id}:${by}`, by, msg(lang, "cal.notice", { name: x.name }), msg(lang, "cal.noticeDesc")]);
  }
  const stamp = at.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  let out = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//finanzbear//DE\r\nCALSCALE:GREGORIAN\r\nX-WR-CALNAME:finanzbear\r\n";
  for (const [uid, date, summary, desc] of events)
    out += `BEGIN:VEVENT\r\nUID:${icsEscape(uid)}@finanzbear.de\r\nDTSTAMP:${stamp}\r\nDTSTART;VALUE=DATE:${compact(date)}\r\nDTEND;VALUE=DATE:${compact(addDays(date, 1))}\r\nSUMMARY:${icsEscape(summary)}\r\nDESCRIPTION:${icsEscape(desc)}\r\nTRANSP:TRANSPARENT\r\nEND:VEVENT\r\n`;
  return out + "END:VCALENDAR\r\n";
}

const CreateToken = z.object({ kind: z.string() });

export function registerPublic(api: Hono, s: State) {
  route(api, "get", "/plans/:id/tokens", { summary: "Meine Zugriffs-Tokens dieses Plans" }, (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    const rows = s.db.all<{ id: string; kind: string; created_at: number; last_used: number | null }>(
      "SELECT substr(token_hash, 1, 12) AS id, kind, created_at, last_used FROM api_tokens WHERE plan_id = ? AND user_id = ? ORDER BY created_at",
      planId,
      a.user.id,
    );
    return c.json(rows.map((r) => ({ id: r.id, kind: r.kind, createdAt: r.created_at, lastUsed: r.last_used })));
  });

  // The token is shown once. A new calendar link replaces the old one.
  route(api, "post", "/plans/:id/tokens", { summary: "Token anlegen (ha | ical)", body: CreateToken }, async (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    const { kind } = await body(c, CreateToken);
    if (!KINDS.includes(kind)) throw badRequest("err.unknownKind");
    if (kind === "ical") s.db.run("DELETE FROM api_tokens WHERE plan_id = ? AND user_id = ? AND kind = 'ical'", planId, a.user.id);
    const token = newToken();
    s.db.run("INSERT INTO api_tokens (token_hash, plan_id, user_id, kind, created_at) VALUES (?, ?, ?, ?, ?)", hashToken(token), planId, a.user.id, kind, now());
    return c.json({ token });
  });

  route(api, "delete", "/plans/:id/tokens/:tokenId", { summary: "Token widerrufen" }, (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    const id = c.req.param("tokenId")!;
    if (Buffer.byteLength(id) < 8) throw badRequest("err.invalid");
    s.db.run("DELETE FROM api_tokens WHERE plan_id = ? AND user_id = ? AND token_hash LIKE ?", planId, a.user.id, `${id}%`);
    return c.json({});
  });

  route(api, "get", "/public/ha", { summary: "Home-Assistant-Sensoren (Bearer-Token)" }, (c) => {
    const h = c.req.header("authorization");
    if (!h?.startsWith("Bearer ")) throw unauthorized();
    const { planId } = resolveToken(s, h.slice(7), "ha");
    const [today] = localToday(s.config.timezone);
    const name = s.db.get<{ name: string }>("SELECT name FROM plans WHERE id = ?", planId)!.name;
    return c.json(haSummary(loadProject(s, planId, today), name, today));
  });

  route(api, "get", "/public/calendar/:token", { summary: "Kalender-Feed (.ics)" }, (c) => {
    let token = c.req.param("token")!;
    while (token.endsWith(".ics")) token = token.slice(0, -4);
    const { planId, userId, person } = resolveToken(s, token, "ical");
    const [today] = localToday(s.config.timezone);
    return c.body(calendar(loadProject(s, planId, today), person, today, new Date(), userLang(s, userId)), 200, { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, max-age=900" });
  });
}
