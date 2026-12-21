// FinTS on the server (opt-in per connection): the native app set the connection up (TAN
// method, accounts) and hands it over with "Auf Server-Abruf umstellen". The server then logs
// in about hourly during the day with the stored login – user id, customer id and PIN,
// encrypted with BANK_KEY_SECRET and bound to the connection – and writes the bookings into
// the plan, skipping what is already there (same day and amount, from any source: device
// FinTS, Enable Banking, statement files).
//
// TAN: banks ask for one every 90–180 days. Decoupled (pushTAN, approval in the banking app):
// the owner gets a push and the server waits a few minutes for the approval. Otherwise the
// connection stops (needs_tan) until it is set up again in the app.
//
// The FinTS product id is the operator's own registration (FINTS_PRODUCT_ID) – never in the
// public code or image. Client logic: packages/client/src/bank/fints.ts (same as on the device).
import { randomBytes } from "node:crypto";
import { addDays, fixed, round, STATEMENT_PREFIX, type IsoDate } from "@finanzbear/core";
import { close, connect, fetchStatements, sendTan, type FintsSaved, type FintsStep } from "@finanzbear/client/bank/fints";
import type { ParsedStatement } from "@finanzbear/client/import/statement";
import type { Hono } from "hono";
import { z } from "zod";
import { authUser } from "./auth";
import { accountEntity, byok, fnv, openKey, sealKey, serverOp } from "./bank";
import { now } from "./db";
import { badRequest, forbidden, notFound } from "./error";
import { body, route } from "./http";
import { userLang } from "./i18n";
import { msg } from "./messages";
import { requireMember } from "./plans";
import { sendToUser } from "./push";
import { applyRules } from "./rules";
import type { State } from "./state";
import { applyOps, type Op } from "./sync";
import { localToday } from "./time";
import { VERSION } from "./version";

/** Automatic fetches: about hourly (plus a few minutes so they don't all hit the bank at once), 6–23 h. */
const AUTO_EVERY = 55 * 60;
const AUTO_JITTER = 10 * 60;
const DAY_FROM = 6;
const DAY_TO = 23;
/** Manual "Jetzt abrufen". */
const MANUAL_EVERY = 5 * 60;
/** Waiting for a decoupled approval (pushTAN): every few seconds, a few minutes in all. */
export const timing = { pollMs: 5000, waitMs: 5 * 60_000 };

export const fintsOn = (s: State) => byok(s) && !!s.config.fintsProductId;

interface Secret {
  userId: string;
  customerId: string | null;
  pin: string;
}
interface Link {
  iban: string | null;
  accountNumber: string;
  name: string;
  planAccount: string | null;
}
interface Row {
  id: string;
  plan_id: string;
  user_id: string;
  bank_name: string;
  blz: string;
  url: string;
  secret_enc: string;
  saved_enc: string;
  links: string;
  last_sync: number | null;
  last_day: string | null;
  last_error: string | null;
  needs_tan: number;
}

// Bound to the connection and its owner: a row copied elsewhere does not decrypt.
const aad = (r: { id: string; user_id: string }) => `fints:${r.id}:${r.user_id}`;
const linksOf = (r: Row): Link[] => {
  try {
    return JSON.parse(r.links) as Link[];
  } catch {
    return [];
  }
};
const out = (r: Row, me: string) => ({
  id: r.id,
  bankName: r.bank_name,
  blz: r.blz,
  links: linksOf(r),
  lastSync: r.last_sync,
  lastError: r.last_error,
  needsTan: r.needs_tan !== 0,
  mine: r.user_id === me,
});

const running = new Set<string>();

function record(s: State, id: string, error: string | null, needsTan = false, day: string | null = null) {
  s.db.run(
    "UPDATE fints_links SET last_sync = ?, last_error = ?, needs_tan = ?, last_day = COALESCE(?, last_day) WHERE id = ?",
    now(),
    error,
    needsTan ? 1 : 0,
    day,
    id,
  );
}

/** Writes new bookings of one statement; known ones (same account, day and amount) are skipped. */
export function storeStatement(s: State, planId: string, userId: string, account: string, st: ParsedStatement, today: IsoDate): number {
  const known = new Map<string, number>();
  const ids = new Set<string>();
  for (const r of s.db.all<{ id: string; data: string; deleted: number }>("SELECT id, data, deleted FROM entities WHERE plan_id = ? AND kind = 'booking'", planId)) {
    ids.add(r.id);
    if (r.deleted) continue;
    try {
      const d = JSON.parse(r.data) as { account?: string; date?: string; amount?: number };
      if (d.account === account && typeof d.date === "string" && typeof d.amount === "number") {
        const k = `${d.date}|${fixed(d.amount, 2)}`;
        known.set(k, (known.get(k) ?? 0) + 1);
      }
    } catch {
      // unreadable: ignored
    }
  }
  const seen = new Map<string, number>();
  const ops: Op[] = [];
  const dates: string[] = [];
  for (const t of st.txs) {
    if (t.date > today) continue;
    dates.push(t.date);
    const k = `${t.date}|${fixed(t.amount, 2)}`;
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    if (n <= (known.get(k) ?? 0)) continue;
    const id = `fints:${account}:${fnv(`${k}|${t.payee}|${t.purpose}|${n}`)}`;
    // Also deleted by a user: stays deleted.
    if (ids.has(id)) continue;
    ops.push(serverOp("booking", id, { account, date: t.date, amount: round(t.amount * 100) / 100, payee: t.payee.slice(0, 80), purpose: t.purpose.slice(0, 160), source: "bank" }));
  }
  const added = new Set(ops.map((o) => o.id));
  const acc: Record<string, unknown> = {};
  const current = accountEntity(s, planId, account) ?? {};
  const bal = st.balance;
  if (bal && bal.date <= today && (typeof current.balanceDate !== "string" || bal.date >= current.balanceDate)) {
    acc.balance = round(bal.amount * 100) / 100;
    acc.balanceDate = bal.date;
  }
  if (dates.length) acc[`${STATEMENT_PREFIX}${dates.sort()[0]}`] = today;
  if (Object.keys(acc).length) ops.push(serverOp("account", account, acc));
  for (let i = 0; i < ops.length; i += 400) {
    const res = applyOps(s, planId, userId, ops.slice(i, i + 400));
    if (res.rejected.length) console.warn(`FinTS: ${res.rejected.length} Änderung(en) abgelehnt, z. B. ${res.rejected[0].reason}`);
  }
  if (added.size) {
    try {
      applyRules(s, planId, userId, added, today);
    } catch (e) {
      console.warn(`Zuordnungsregeln fehlgeschlagen: ${(e as Error).message}`);
    }
  }
  return added.size;
}

class NeedsTan extends Error {}

/** Carries a step past a TAN: waits for a decoupled approval (with a push), else gives up. */
async function settle(s: State, r: Row, session: string, step: FintsStep, pushed: { done: boolean }): Promise<FintsStep> {
  // Stored as last_error and pushed: in the owner's language.
  const lang = userLang(s, r.user_id);
  let st = step;
  const until = Date.now() + timing.waitMs;
  while (st.state === "tan") {
    if (!st.decoupled) throw new NeedsTan(msg(lang, "fints.tanNeeded"));
    if (!pushed.done) {
      pushed.done = true;
      await sendToUser(s, r.user_id, { title: msg(lang, "fints.approval.title", { bank: r.bank_name }), body: msg(lang, "fints.approval.body"), tag: `fints-${r.id}`, url: "/" }).catch(
        () => 0,
      );
    }
    if (Date.now() > until) throw new NeedsTan(msg(lang, "fints.approvalLate"));
    await new Promise((res) => setTimeout(res, timing.pollMs));
    st = await sendTan(session, st.reference, null);
  }
  if (st.state === "chooseTan") throw new NeedsTan(msg(lang, "fints.chooseTan"));
  return st;
}

/** One fetch of all linked accounts of a connection; returns new bookings or throws. */
async function run(s: State, r: Row): Promise<number> {
  const secret = JSON.parse(openKey(s, aad(r), r.secret_enc)) as Secret;
  let saved = JSON.parse(openKey(s, aad(r), r.saved_enc)) as FintsSaved;
  const session = `srv-${randomBytes(9).toString("base64url")}`;
  const pushed = { done: false };
  const [today] = localToday(s.config.timezone);
  const unexpected = () => msg(userLang(s, r.user_id), "fints.unexpected");
  try {
    let st = await connect(session, {
      productId: s.config.fintsProductId,
      productVersion: VERSION.split(".").slice(0, 2).join("."),
      url: r.url,
      blz: r.blz,
      userId: secret.userId,
      customerId: secret.customerId,
      pin: secret.pin,
      saved,
    });
    st = await settle(s, r, session, st, pushed);
    if (st.state !== "ready") throw new Error(st.state === "error" ? st.message : unexpected());
    saved = st.saved;
    const from = r.last_day ? addDays(r.last_day as IsoDate, -10) : addDays(today, -90);
    let added = 0;
    for (const l of linksOf(r)) {
      if (!l.planAccount) continue;
      let f = await fetchStatements(session, l.iban ?? l.accountNumber, from);
      f = await settle(s, r, session, f, pushed);
      if (f.state !== "statements") throw new Error(f.state === "error" ? `${l.name}: ${f.message}` : unexpected());
      saved = f.saved;
      for (const stm of f.statements) added += storeStatement(s, r.plan_id, r.user_id, l.planAccount, stm, today);
    }
    s.db.run("UPDATE fints_links SET saved_enc = ? WHERE id = ?", sealKey(s, aad(r), JSON.stringify(saved)), r.id);
    record(s, r.id, null, false, today);
    return added;
  } finally {
    close(session);
  }
}

/** Fetch with bookkeeping (error, needs TAN, push once when it stops). Never throws. */
export async function syncFints(s: State, r: Row): Promise<string | null> {
  if (running.has(r.id)) return null;
  running.add(r.id);
  try {
    const n = await run(s, r);
    console.info(`FinTS ${r.bank_name} (${r.plan_id}): ${n} neue Buchung(en)`);
    return null;
  } catch (e) {
    const text = (e as Error).message;
    const tan = e instanceof NeedsTan;
    record(s, r.id, text, tan);
    console.warn(`FinTS ${r.bank_name} (${r.plan_id}): ${text}`);
    if (tan && r.needs_tan === 0) {
      await sendToUser(s, r.user_id, { title: msg(userLang(s, r.user_id), "fints.stopped.title", { bank: r.bank_name }), body: text, tag: `fints-${r.id}`, url: "/" }).catch(() => 0);
    }
    return text;
  } finally {
    running.delete(r.id);
  }
}

const SELECT = "SELECT id, plan_id, user_id, bank_name, blz, url, secret_enc, saved_enc, links, last_sync, last_day, last_error, needs_tan FROM fints_links ";

/** Background job: every connection about hourly between 6 and 23 h (server time zone). */
export function startFintsScheduler(s: State): () => void {
  if (!fintsOn(s)) {
    console.info("FinTS auf dem Server aus (FINTS_PRODUCT_ID oder BANK_KEY_SECRET nicht gesetzt)");
    return () => {};
  }
  let busy = false;
  const tick = async () => {
    if (busy) return;
    const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: s.config.timezone, hour: "2-digit", hourCycle: "h23" }).format(new Date()));
    if (hour < DAY_FROM || hour >= DAY_TO) return;
    busy = true;
    try {
      const due = s.db.all<Row>(`${SELECT}WHERE needs_tan = 0 AND (last_sync IS NULL OR last_sync < ?)`, now() - AUTO_EVERY - Math.floor(Math.random() * AUTO_JITTER));
      for (const r of due) await syncFints(s, r);
    } catch (e) {
      console.error(`FinTS: ${(e as Error).message}`);
    } finally {
      busy = false;
    }
  };
  void tick();
  const timer = setInterval(tick, 10 * 60_000);
  return () => clearInterval(timer);
}

// ---------- endpoints ----------

const LinkIn = z.object({ iban: z.string().nullish(), accountNumber: z.string().max(40), name: z.string().max(120), planAccount: z.string().max(64).nullish() });
const Upload = z.object({
  bankName: z.string().min(1).max(120),
  blz: z.string(),
  url: z.string().max(300),
  userId: z.string().min(1).max(120),
  customerId: z.string().max(120).nullish(),
  /** Omitted when only the accounts change (the stored PIN stays). */
  pin: z.string().max(120).nullish(),
  saved: z.unknown(),
  links: z.array(LinkIn).max(30),
});

export function registerFints(api: Hono, s: State) {
  route(api, "get", "/plans/:id/fints", { summary: "FinTS-Verbindungen, die der Server abruft" }, (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    return c.json(s.db.all<Row>(`${SELECT}WHERE plan_id = ? ORDER BY bank_name`, planId).map((r) => out(r, a.user.id)));
  });

  // Hands a FinTS connection to the server (or updates it). The first fetch starts right away.
  route(api, "put", "/plans/:id/fints/:fid", { summary: "FinTS-Verbindung an den Server übergeben", body: Upload }, async (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    const id = c.req.param("fid")!;
    requireMember(s, planId, a.user.id);
    if (!fintsOn(s)) throw notFound();
    if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) throw badRequest("fints.idInvalid");
    const req = await body(c, Upload);
    if (!/^\d{8}$/.test(req.blz) || !req.url.startsWith("https://")) throw badRequest("fints.blzUrl");
    const old = s.db.get<Row>(`${SELECT}WHERE id = ?`, id);
    if (old && (old.plan_id !== planId || old.user_id !== a.user.id)) throw forbidden();
    const key = { id, user_id: a.user.id };
    let secret: Secret;
    if (req.pin) secret = { userId: req.userId, customerId: req.customerId ?? null, pin: req.pin };
    else if (old) secret = { ...(JSON.parse(openKey(s, aad(old), old.secret_enc)) as Secret), userId: req.userId, customerId: req.customerId ?? null };
    else throw badRequest("fints.pinMissing");
    const t = now();
    s.db.run(
      `INSERT INTO fints_links (id, plan_id, user_id, bank_name, blz, url, secret_enc, saved_enc, links, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET bank_name = excluded.bank_name, blz = excluded.blz, url = excluded.url, secret_enc = excluded.secret_enc,
         saved_enc = excluded.saved_enc, links = excluded.links, needs_tan = 0, last_error = NULL, updated_at = excluded.updated_at`,
      id,
      planId,
      a.user.id,
      req.bankName,
      req.blz,
      req.url,
      sealKey(s, aad(key), JSON.stringify(secret)),
      sealKey(s, aad(key), JSON.stringify(req.saved ?? null)),
      JSON.stringify(req.links.map((l) => ({ iban: l.iban ?? null, accountNumber: l.accountNumber, name: l.name, planAccount: l.planAccount ?? null }))),
      t,
      t,
    );
    const row = s.db.get<Row>(`${SELECT}WHERE id = ?`, id)!;
    void syncFints(s, row);
    return c.json(out(row, a.user.id));
  });

  route(api, "post", "/plans/:id/fints/:fid/sync", { summary: "FinTS-Verbindung jetzt abrufen" }, async (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    const r = s.db.get<Row>(`${SELECT}WHERE id = ? AND plan_id = ?`, c.req.param("fid")!, planId);
    if (!r) throw notFound();
    if (!fintsOn(s)) throw notFound();
    if (r.last_sync != null && now() - r.last_sync < MANUAL_EVERY) return c.json({ started: false, ...out(r, a.user.id) });
    // Runs on (a decoupled approval may take minutes); the app reloads the list.
    void syncFints(s, r);
    return c.json({ started: true, ...out(r, a.user.id) });
  });

  // Back to the device or removed: the stored login is deleted with it.
  route(api, "delete", "/plans/:id/fints/:fid", { summary: "FinTS-Verbindung vom Server entfernen" }, (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    const r = s.db.get<{ id: string }>("DELETE FROM fints_links WHERE id = ? AND plan_id = ? RETURNING id", c.req.param("fid")!, planId);
    if (!r) throw notFound();
    return c.json({ ok: true });
  });
}
