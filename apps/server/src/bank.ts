// Bank access via Enable Banking (PSD2 aggregator; restricted mode = own accounts only).
// Bring your own key: every user stores their own Enable Banking application (app id +
// private key, encrypted with BANK_KEY_SECRET); a connection is always fetched with the
// key of the user who connected it.
//
// The user authorises at the bank; the server keeps only the session id – never bank
// credentials – and fetches balance and booked transactions a few times a day. They
// are written into the plan like any client change: `booking` entities (source "bank")
// and the account's known balance plus the covered period.
import { createCipheriv, createDecipheriv, createPrivateKey, randomBytes } from "node:crypto";
import { addDays, fixed, round, STATEMENT_PREFIX, type IsoDate, type Kind } from "@finanzbear/core";
import type { Context, Hono } from "hono";
import { SignJWT } from "jose";
import { z } from "zod";
import { authUser, uuidv4 } from "./auth";
import { now } from "./db";
import { AppError, badRequest, errorText, internal, notFound } from "./error";
import { body, query, route } from "./http";
import { reqLang, userLang } from "./i18n";
import { text, type Text } from "./messages";
import { requireMember } from "./plans";
import { applyRules } from "./rules";
import type { State } from "./state";
import { applyOps, type Op } from "./sync";
import { localDate, localToday } from "./time";

type J = Record<string, unknown>;

/** Unattended fetches: PSD2 allows four a day per account; we stay below. */
const AUTO_EVERY = 8 * 3600;
/** Fetches asked for by the user (bank sees them as "user present"). */
const MANUAL_EVERY = 10 * 60;
/** Days fetched on the first sync. */
const FIRST_DAYS = 89;
/** Overlap with the previous sync (late bookings with an older booking date). */
const OVERLAP_DAYS = 7;
const AUTH_TTL = 30 * 60;

/** The server can store users' keys (BANK_KEY_SECRET set). */
export const byok = (s: State) => !!s.config.bankKeySecret;

/** A user's own Enable Banking application. */
export interface EbKey {
  appId: string;
  pem: string;
}

const ENC_V = "v1";
const master = (s: State) => Buffer.from(s.config.bankKeySecret, "base64");

/** AES-256-GCM, bound to the user (AAD), so a row copied to another user does not decrypt. */
export function sealKey(s: State, userId: string, pem: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", master(s), iv);
  c.setAAD(Buffer.from(userId));
  const ct = Buffer.concat([c.update(pem, "utf8"), c.final()]);
  return `${ENC_V}:${Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64")}`;
}

export function openKey(s: State, userId: string, sealed: string): string {
  const [v, b64] = sealed.split(":", 2);
  if (v !== ENC_V || !b64) throw new Error("unbekanntes Format");
  const raw = Buffer.from(b64, "base64");
  const d = createDecipheriv("aes-256-gcm", master(s), raw.subarray(0, 12));
  d.setAAD(Buffer.from(userId));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
}

const NO_KEY = text("bank.noKey");

/** The user's key, or null (not stored, or BANK_KEY_SECRET missing/changed). */
export function keyOf(s: State, userId: string): EbKey | null {
  if (!byok(s)) return null;
  const r = s.db.get<{ app_id: string; key_enc: string }>("SELECT app_id, key_enc FROM bank_keys WHERE user_id = ?", userId);
  if (!r) return null;
  try {
    return { appId: r.app_id, pem: openKey(s, userId, r.key_enc) };
  } catch (e) {
    console.warn(`Bank-Schlüssel von ${userId} nicht lesbar: ${(e as Error).message}`);
    return null;
  }
}

const needKey = (s: State, userId: string): EbKey => {
  const k = keyOf(s, userId);
  if (!k) throw new AppError(400, NO_KEY);
  return k;
};

/** Normalises a pasted key (literal \n from env-style input, CRLF). */
const normPem = (pem: string) => pem.replaceAll("\\n", "\n").replaceAll("\r\n", "\n").trim() + "\n";

async function jwt(k: EbKey): Promise<string> {
  let key;
  try {
    key = createPrivateKey(k.pem);
  } catch (e) {
    throw internal(`Enable Banking Schlüssel: ${(e as Error).message}`);
  }
  const iat = now();
  return new SignJWT({ iss: "enablebanking.com", aud: "api.enablebanking.com", iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "RS256", typ: "JWT", kid: k.appId })
    .sign(key);
}

/** Who is in front of the screen (PSD2: requests with these headers are user-initiated). */
interface Psu {
  ip?: string;
  agent?: string;
}
const psuOf = (c: Context): Psu => ({
  ip: c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0].trim(),
  agent: c.req.header("user-agent"),
});

/** The bank no longer accepts the session (expired or revoked), or another error. */
class EbError extends Error {
  constructor(
    readonly text: Text,
    readonly expired: boolean,
  ) {
    super(text("de"));
  }
}

async function call(s: State, k: EbKey, method: string, path: string, payload: unknown, psu: Psu): Promise<J> {
  let token: string;
  try {
    token = await jwt(k);
  } catch (e) {
    throw new EbError((l) => errorText(e, l), false);
  }
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (psu.ip) headers["psu-ip-address"] = psu.ip;
  if (psu.agent) headers["psu-user-agent"] = psu.agent;
  if (payload !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await s.fetch(`${s.config.enablebankingUrl}${path}`, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload) });
  } catch (e) {
    throw new EbError(text("bank.unreachable", { error: (e as Error).message }), false);
  }
  const v = (await res.json().catch(() => null)) as J | null;
  if (res.ok) return v ?? {};
  const detail = ([v?.message, v?.error, v?.detail].find((x) => typeof x === "string") as string | undefined) ?? "";
  console.warn(`Enable Banking ${path}: ${res.status} ${detail}`);
  const lower = detail.toLowerCase();
  const expired = [401, 403, 404, 410, 422].includes(res.status) && (lower.includes("session") || lower.includes("expired") || lower.includes("consent"));
  throw new EbError(detail ? text("bank.api", { message: detail }) : text("bank.apiStatus", { status: res.status }), expired);
}

const ebToApp = (e: unknown) => (e instanceof EbError ? new AppError(400, e.text) : e);

interface Link {
  plan_id: string;
  account: string;
  user_id: string;
  account_uid: string;
  aspsp_name: string;
  aspsp_country: string;
  iban: string;
  valid_until: number;
  synced_from: string | null;
  last_sync: number | null;
  last_error: string | null;
}

const SELECT_LINKS = "SELECT plan_id, account, user_id, account_uid, aspsp_name, aspsp_country, iban, valid_until, synced_from, last_sync, last_error FROM bank_links ";
const links = (s: State, planId: string) => s.db.all<Link>(`${SELECT_LINKS}WHERE plan_id = ? ORDER BY account`, planId);
const linkOut = (l: Link) => ({
  account: l.account,
  aspspName: l.aspsp_name,
  aspspCountry: l.aspsp_country,
  iban: l.iban,
  validUntil: l.valid_until,
  syncedFrom: l.synced_from,
  lastSync: l.last_sync,
  lastError: l.last_error,
});

export const normIban = (s: string) =>
  Array.from(s)
    .filter((c) => !/\s/u.test(c))
    .join("")
    .toUpperCase();

export function urlencode(s: string): string {
  return Array.from(Buffer.from(s))
    .map((b) => (b < 128 && /[A-Za-z0-9\-_.~]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, "0")}`))
    .join("");
}

// ---------- parsing ----------

/** `str::parse::<f64>` (Rust's float grammar; no empty strings, no hex). */
function parseF64(s: string): number | null {
  const t = s.trim();
  if (/^[+-]?(inf|infinity)$/i.test(t)) return t.startsWith("-") ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(t)) return NaN;
  return /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t) ? Number(t) : null;
}
const amount = (v: unknown): number | null => (typeof v === "number" ? v : typeof v === "string" ? parseF64(v) : null);

const isValidDate = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/** FNV-1a (32 bit) over the UTF-8 bytes, hex. */
export function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (const b of Buffer.from(s)) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export interface BankTx {
  key: string;
  date: IsoDate;
  amount: number;
  payee: string;
  purpose: string;
  /** IBAN of the other side. */
  counterIban: string;
}

const get = (v: unknown, k: string): unknown => (v && typeof v === "object" && !Array.isArray(v) ? (v as J)[k] : undefined);

function accountIdOfParty(p: unknown): string {
  const iban = get(p, "iban");
  const other = get(get(p, "other"), "identification");
  const id = typeof iban === "string" ? iban : typeof other === "string" ? other : null;
  return id == null ? "" : normIban(id);
}
const accountIdOf = (a: unknown) => accountIdOfParty(get(a, "account_id"));

/** Booked transactions of an Enable Banking response (pending ones are skipped). */
export function parseTransactions(list: unknown[]): BankTx[] {
  const seen = new Map<string, number>();
  const out: BankTx[] = [];
  for (const t of list) {
    const status = get(t, "status");
    if (typeof status === "string" && status !== "BOOK") continue;
    let date: string | null = null;
    for (const k of ["booking_date", "value_date", "transaction_date"]) {
      const v = get(t, k);
      if (typeof v !== "string") continue;
      const head = Buffer.from(v).subarray(0, 10).toString();
      if (Buffer.byteLength(v) >= 10 && Buffer.byteLength(head) === 10 && isValidDate(head)) {
        date = head;
        break;
      }
    }
    if (!date) continue;
    let a = amount(get(get(t, "transaction_amount"), "amount"));
    if (a == null) continue;
    const debit = get(t, "credit_debit_indicator") === "DBIT";
    if (debit && a > 0) a = -a;
    const party = get(get(t, debit ? "creditor" : "debtor"), "name");
    const counterIban = accountIdOfParty(get(t, debit ? "creditor_account" : "debtor_account"));
    const payee = (typeof party === "string" ? party : "").trim();
    const ri = get(t, "remittance_information");
    const rawPurpose = Array.isArray(ri) ? ri.filter((l): l is string => typeof l === "string").join(" ") : typeof ri === "string" ? ri : "";
    const purpose = rawPurpose.split(/\s+/u).filter(Boolean).join(" ");
    const er = get(t, "entry_reference");
    const ti = get(t, "transaction_id");
    const ref = typeof er === "string" ? er : typeof ti === "string" ? ti : null;
    let key: string;
    if (ref != null && ref.trim() !== "") key = fnv(ref);
    else {
      const base = `${date}|${fixed(a, 2)}|${payee}|${purpose}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      key = fnv(`${base}|${n - 1}`);
    }
    out.push({
      key,
      date,
      amount: round(a * 100) / 100,
      payee: Array.from(payee).slice(0, 80).join(""),
      purpose: Array.from(purpose).slice(0, 160).join(""),
      counterIban,
    });
  }
  return out;
}

/** Current booked balance: interim booked, closing booked, expected, then anything. */
export function pickBalance(list: unknown[]): number | null {
  let b: unknown;
  for (const ty of ["ITBD", "CLBD", "XPCD", "ITAV", "CLAV", "OPBD"]) {
    b = list.find((x) => get(x, "balance_type") === ty);
    if (b) break;
  }
  b ??= list[0];
  return b === undefined ? null : amount(get(get(b, "balance_amount"), "amount"));
}

let counter = 0;
const ts = () => {
  const n = counter++ % 10_000;
  return `${String(Date.now()).padStart(13, "0")}-${String(n).padStart(4, "0")}-server`;
};

/** An op written by the server itself (bank fetch, assignment rules). */
export const serverOp = (kind: Kind, id: string, set: Record<string, unknown>): Op => ({ opId: uuidv4(), kind, id, ts: ts(), set, delete: false });

export function accountEntity(s: State, planId: string, account: string): J | null {
  const r = s.db.get<{ data: string }>("SELECT data FROM entities WHERE plan_id = ? AND kind = 'account' AND id = ? AND deleted = 0", planId, account);
  try {
    return r ? (JSON.parse(r.data) as J) : null;
  } catch {
    return null;
  }
}

const isIban = (s: string) => Buffer.byteLength(s) >= 15 && Buffer.byteLength(s) <= 34 && /^[A-Z]{2}[0-9]{2}/.test(s);

/** Which consented bank account belongs to the finanzbear account (IBAN, identifiers, kind, else the first). */
function chooseAccount(accounts: unknown[], planAccount: J): unknown {
  const wanted = typeof planAccount.iban === "string" ? normIban(planAccount.iban) : "";
  const ids = Array.isArray(planAccount.identifiers) ? planAccount.identifiers.filter((x): x is string => typeof x === "string").map(normIban) : [];
  const kind = typeof planAccount.kind === "string" ? planAccount.kind : "giro";
  return (
    accounts.find((a) => wanted !== "" && accountIdOf(a) === wanted) ??
    accounts.find((a) => ids.includes(accountIdOf(a))) ??
    (kind === "credit" ? accounts.find((a) => get(a, "cash_account_type") === "CARD") : kind === "giro" ? accounts.find((a) => get(a, "cash_account_type") === "CACC") : undefined) ??
    accounts[0]
  );
}

// ---------- fetching ----------

function record(s: State, link: Link, error: string | null, syncedFrom: string | null) {
  s.db.run("UPDATE bank_links SET last_sync = ?, last_error = ?, synced_from = COALESCE(synced_from, ?) WHERE plan_id = ? AND account = ?", now(), error, syncedFrom, link.plan_id, link.account);
}

/** Writes new/changed bookings, the balance and the covered period; returns the number of new or changed bookings. */
async function store(s: State, link: Link, txs: BankTx[], balance: number | null, first: IsoDate, today: IsoDate): Promise<number> {
  const prefix = `bank:${link.account}:`;
  const known = new Map(
    s.db
      .all<{ id: string; data: string; deleted: number }>("SELECT id, data, deleted FROM entities WHERE plan_id = ? AND kind = 'booking' AND id LIKE ?", link.plan_id, `${prefix}%`)
      .map((r) => {
        let d: unknown = null;
        try {
          d = JSON.parse(r.data);
        } catch {
          // unreadable: treated as changed
        }
        return [r.id, [d, r.deleted !== 0] as const];
      }),
  );
  const ops: Op[] = [];
  for (const t of txs) {
    const id = `${prefix}${t.key}`;
    const k = known.get(id);
    // Deleted by a user: stays deleted.
    if (k?.[1]) continue;
    // Unchanged (bookings fetched before the counter IBAN was kept get it once).
    if (k && get(k[0], "date") === t.date && amount(get(k[0], "amount")) === t.amount && (t.counterIban === "" || get(k[0], "counterIban") === t.counterIban)) continue;
    const set: J = { account: link.account, date: t.date, amount: t.amount, payee: t.payee, purpose: t.purpose, source: "bank" };
    if (t.counterIban) set.counterIban = t.counterIban;
    ops.push(serverOp("booking", id, set));
  }
  const changed = ops.length;
  const fetched = new Set(ops.map((o) => o.id));
  const acc: J = {};
  if (balance != null) {
    acc.balance = round(balance * 100) / 100;
    acc.balanceDate = today;
  }
  acc[`${STATEMENT_PREFIX}${first}`] = today;
  const current = accountEntity(s, link.plan_id, link.account) ?? {};
  if (isIban(link.iban)) {
    if (typeof current.iban !== "string" || current.iban === "") acc.iban = link.iban;
  } else if (link.iban) {
    // PayPal/cards: the bank's account id identifies transfers to this account.
    const ids = Array.isArray(current.identifiers) ? [...current.identifiers] : [];
    if (!ids.some((v) => typeof v === "string" && normIban(v) === link.iban)) {
      ids.push(link.iban);
      acc.identifiers = ids;
    }
  }
  if (typeof current.bank !== "string" || current.bank === "") acc.bank = link.aspsp_name;
  ops.push(serverOp("account", link.account, acc));
  for (let i = 0; i < ops.length; i += 400) {
    const res = applyOps(s, link.plan_id, link.user_id, ops.slice(i, i + 400));
    if (res.rejected.length) console.warn(`Bankabruf: ${res.rejected.length} Änderung(en) abgelehnt, z. B. ${res.rejected[0].reason}`);
  }
  // Assignment rules for the bookings just stored (a failure never fails the fetch).
  if (fetched.size) {
    try {
      const n = applyRules(s, link.plan_id, link.user_id, fetched, today);
      if (n) console.info(`Zuordnungsregeln: ${n} Buchung(en) zugeordnet`);
    } catch (e) {
      console.warn(`Zuordnungsregeln fehlgeschlagen: ${(e as Error).message}`);
    }
  }
  return changed;
}

async function fetchAndStore(s: State, k: EbKey, link: Link, psu: Psu): Promise<[number, IsoDate]> {
  const [today] = localToday(s.config.timezone);
  const first = link.synced_from && isValidDate(link.synced_from) ? link.synced_from : null;
  const last = link.last_sync != null ? localDate(s.config.timezone, link.last_sync) : null;
  const from = first && last ? addDays(last, -OVERLAP_DAYS) : addDays(today, -FIRST_DAYS);
  const uid = link.account_uid;
  const balances = await call(s, k, "GET", `/accounts/${uid}/balances`, undefined, psu);
  const balance = pickBalance(Array.isArray(balances.balances) ? balances.balances : []);
  const raw: unknown[] = [];
  let cont: string | null = null;
  for (let i = 0; i < 50; i++) {
    let path = `/accounts/${uid}/transactions?date_from=${from}`;
    if (cont) path += `&continuation_key=${urlencode(cont)}`;
    const page = await call(s, k, "GET", path, undefined, psu);
    if (Array.isArray(page.transactions)) raw.push(...page.transactions);
    cont = typeof page.continuation_key === "string" && page.continuation_key !== "" ? page.continuation_key : null;
    if (!cont) break;
  }
  let n: number;
  try {
    n = await store(s, link, parseTransactions(raw), balance, first ?? from, today);
  } catch (e) {
    throw new EbError((l) => errorText(e, l), false);
  }
  return [n, first ?? from];
}

/** Fetches balance and transactions of one account and writes them into the plan. */
async function syncLink(s: State, link: Link, psu: Psu): Promise<number> {
  const k = keyOf(s, link.user_id);
  // The stored error is shown to everyone in the plan: in the language of the connection's owner.
  const owner = userLang(s, link.user_id);
  if (!k) {
    record(s, link, NO_KEY(owner), null);
    throw new AppError(400, NO_KEY);
  }
  try {
    const [n, from] = await fetchAndStore(s, k, link, psu);
    record(s, link, null, from);
    return n;
  } catch (e) {
    const why: Text = e instanceof EbError ? (e.expired ? text("bank.expired") : e.text) : (l) => errorText(e, l);
    record(s, link, why(owner), null);
    throw new AppError(400, why);
  }
}

/** Background job: fetches every connected account about three times a day. */
export function startBankScheduler(s: State): () => void {
  if (!byok(s)) {
    console.info("Bankabruf aus (BANK_KEY_SECRET nicht gesetzt)");
    return () => {};
  }
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const due = s.db.all<Link>(`${SELECT_LINKS}WHERE valid_until > ? AND (last_sync IS NULL OR last_sync < ?)`, now(), now() - AUTO_EVERY);
      for (const link of due) {
        try {
          const n = await syncLink(s, link, {});
          console.info(`Bankabruf ${link.plan_id}/${link.account}: ${n} neue Buchung(en)`);
        } catch (e) {
          console.warn(`Bankabruf ${link.plan_id}/${link.account}: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      console.error(`Bankabruf: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(tick, 30 * 60_000);
  return () => clearInterval(timer);
}

// ---------- endpoints ----------

const Aspsps = z.object({ country: z.string().optional() });
const BankKey = z.object({ appId: z.string().max(64), key: z.string().max(16_384) });
const Connect = z.object({
  account: z.string(),
  aspsp: z.object({ name: z.string(), country: z.string() }),
  /** Native app: after the bank, back to finanzbear://bank instead of the web app. */
  app: z.boolean().optional(),
});

/** States of connections started in the native app carry this prefix (no extra column needed). */
const APP_STATE = "app-";
export const APP_BANK_CALLBACK = "finanzbear://bank";

function back(c: Context, result: string, detail: string) {
  const app = (c.req.query("state") ?? "").startsWith(APP_STATE);
  let url = `${app ? APP_BANK_CALLBACK : "/"}?bank=${result}`;
  if (detail) url += `&detail=${urlencode(Array.from(detail).slice(0, 160).join(""))}`;
  return c.redirect(url, 303);
}

/** The bank sends the user back here; the single-use state identifies plan, account and user. */
async function finish(s: State, c: Context, who: { userId?: string }): Promise<void> {
  const q = c.req.query();
  const row = s.db.get<{ plan_id: string; account: string; user_id: string; aspsp_name: string; aspsp_country: string; created_at: number }>(
    "DELETE FROM bank_auth WHERE state = ? RETURNING plan_id, account, user_id, aspsp_name, aspsp_country, created_at",
    q.state ?? "",
  );
  if (!row || now() - row.created_at > AUTH_TTL) throw badRequest("bank.authExpired");
  who.userId = row.user_id;
  if (q.error !== undefined) throw q.error_description ?? q.error;
  if (q.code === undefined) throw badRequest("bank.noCode");
  const psu = psuOf(c);
  const k = keyOf(s, row.user_id);
  if (!k) throw new AppError(400, NO_KEY);
  const sess = await call(s, k, "POST", "/sessions", { code: q.code }, psu);
  if (typeof sess.session_id !== "string") throw badRequest("bank.noSession");
  const planAccount = accountEntity(s, row.plan_id, row.account) ?? {};
  const accounts = Array.isArray(sess.accounts) ? sess.accounts : [];
  const chosen = chooseAccount(accounts, planAccount);
  if (chosen === undefined) throw badRequest("bank.noAccount");
  const uid = get(chosen, "uid");
  if (typeof uid !== "string") throw badRequest("bank.accountNoId");
  const vu = get(get(sess, "access"), "valid_until");
  const parsed = typeof vu === "string" ? Date.parse(vu) : NaN;
  const validUntil = Number.isNaN(parsed) ? now() + 90 * 86400 : Math.floor(parsed / 1000);
  // IBAN, or for PayPal/cards without one the bank's other account id.
  const iban = accountIdOf(chosen);
  // A new consent for the same account keeps the fetched period.
  s.db.run(
    `INSERT INTO bank_links (plan_id, account, user_id, session_id, account_uid, aspsp_name, aspsp_country, iban, valid_until, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (plan_id, account) DO UPDATE SET user_id = excluded.user_id, session_id = excluded.session_id,
       account_uid = excluded.account_uid, aspsp_name = excluded.aspsp_name, aspsp_country = excluded.aspsp_country,
       iban = excluded.iban, valid_until = excluded.valid_until, last_error = NULL`,
    row.plan_id,
    row.account,
    row.user_id,
    sess.session_id,
    uid,
    row.aspsp_name,
    row.aspsp_country,
    iban,
    validUntil,
    now(),
  );
  const link = s.db.get<Link>(`${SELECT_LINKS}WHERE plan_id = ? AND account = ?`, row.plan_id, row.account)!;
  try {
    await syncLink(s, link, psu);
  } catch (e) {
    console.warn(`erster Bankabruf ${row.plan_id}/${row.account}: ${(e as Error).message}`);
  }
}

export function registerBank(api: Hono, s: State) {
  // enabled: this user can connect banks (own key stored); byok: the server can store keys.
  route(api, "get", "/bank/config", { summary: "Ob der Bankabruf eingerichtet ist" }, (c) => {
    const a = authUser(s, c);
    return c.json({
      enabled: !!keyOf(s, a.user.id),
      byok: byok(s),
      redirectUrl: `${s.config.publicUrl}/api/bank/callback`,
      // FinTS connections can be handed to the server (own product registration of the operator).
      fints: byok(s) && !!s.config.fintsProductId,
    });
  });

  route(api, "get", "/me/bank-key", { summary: "Eigener Enable-Banking-Schlüssel (ohne den Schlüssel selbst)" }, (c) => {
    const a = authUser(s, c);
    if (!byok(s)) throw notFound();
    const r = s.db.get<{ app_id: string; updated_at: number }>("SELECT app_id, updated_at FROM bank_keys WHERE user_id = ?", a.user.id);
    return c.json({
      configured: !!r,
      readable: r ? !!keyOf(s, a.user.id) : false,
      appId: r?.app_id ?? null,
      updatedAt: r?.updated_at ?? null,
      redirectUrl: `${s.config.publicUrl}/api/bank/callback`,
    });
  });

  route(api, "put", "/me/bank-key", { summary: "Eigenen Enable-Banking-Schlüssel speichern (wird geprüft)", body: BankKey }, async (c) => {
    const a = authUser(s, c);
    if (!byok(s)) throw notFound();
    const req = await body(c, BankKey);
    const appId = req.appId.trim();
    if (!/^[A-Za-z0-9-]{8,64}$/.test(appId)) throw badRequest("bank.appId");
    const pem = normPem(req.key);
    try {
      const key = createPrivateKey(pem);
      if (key.asymmetricKeyType !== "rsa") throw badRequest("bank.notRsa");
    } catch (e) {
      throw new AppError(400, (l) => text("bank.keyUnreadable", { error: errorText(e, l) })(l));
    }
    // One real call, so a wrong app id or a key of another application shows up now.
    await call(s, { appId, pem }, "GET", "/aspsps?country=DE&psu_type=personal&service=AIS", undefined, {}).catch((e) =>
      Promise.reject(e instanceof EbError ? new AppError(400, (l) => text("bank.keyRejected", { error: e.text(l) })(l)) : new AppError(400, (e as Error).message)),
    );
    const t = now();
    s.db.run(
      `INSERT INTO bank_keys (user_id, app_id, key_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET app_id = excluded.app_id, key_enc = excluded.key_enc, updated_at = excluded.updated_at`,
      a.user.id,
      appId,
      sealKey(s, a.user.id, pem),
      t,
      t,
    );
    return c.json({ ok: true, appId });
  });

  // Connections made with this key stop fetching (sessions belong to the application).
  route(api, "delete", "/me/bank-key", { summary: "Eigenen Enable-Banking-Schlüssel löschen" }, (c) => {
    const a = authUser(s, c);
    if (!byok(s)) throw notFound();
    s.db.run("DELETE FROM bank_keys WHERE user_id = ?", a.user.id);
    return c.json({ ok: true });
  });

  route(api, "get", "/bank/aspsps", { summary: "Banken eines Landes", query: Aspsps }, async (c) => {
    const a = authUser(s, c);
    const k = needKey(s, a.user.id);
    const country = (query(c, Aspsps).country ?? "DE").toUpperCase();
    if (!/^[A-Za-z]{2}$/.test(country)) throw badRequest("bank.country");
    const v = await call(s, k, "GET", `/aspsps?country=${country}&psu_type=personal&service=AIS`, undefined, {}).catch((e) => Promise.reject(ebToApp(e)));
    const list = Array.isArray(v.aspsps) ? (v.aspsps as J[]) : [];
    return c.json(list.map((a) => ({ name: a.name ?? null, country: a.country ?? null, logo: a.logo ?? null })));
  });

  route(api, "get", "/plans/:id/bank", { summary: "Verbundene Konten" }, (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    return c.json(links(s, planId).map(linkOut));
  });

  route(api, "post", "/plans/:id/bank/connect", { summary: "Bank verbinden → URL der Freigabeseite", body: Connect }, async (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    const k = needKey(s, a.user.id);
    const req = await body(c, Connect);
    if (!req.account || Buffer.byteLength(req.account) > 64 || !req.aspsp.name || Buffer.byteLength(req.aspsp.country) !== 2) throw badRequest("bank.incomplete");
    const st = (req.app ? APP_STATE : "") + randomBytes(24).toString("base64url");
    const t = now();
    s.db.run("DELETE FROM bank_auth WHERE created_at < ?", t - AUTH_TTL);
    s.db.run("INSERT INTO bank_auth (state, plan_id, account, user_id, aspsp_name, aspsp_country, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", st, planId, req.account, a.user.id, req.aspsp.name, req.aspsp.country, t);
    // Longest consent the bank allows (usually 180 days).
    const banks = await call(s, k, "GET", `/aspsps?country=${req.aspsp.country}`, undefined, {}).catch(() => null);
    const bank = Array.isArray(banks?.aspsps) ? (banks!.aspsps as J[]).find((x) => x.name === req.aspsp.name) : undefined;
    const maxRaw = bank?.maximum_consent_validity;
    const maxSecs = Math.min(Math.max(typeof maxRaw === "number" && Number.isInteger(maxRaw) ? maxRaw : 90 * 86400, 86400), 180 * 86400);
    const validUntil = new Date((now() + maxSecs - 600) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const v = await call(
      s,
      k,
      "POST",
      "/auth",
      {
        access: { valid_until: validUntil },
        aspsp: { name: req.aspsp.name, country: req.aspsp.country },
        state: st,
        redirect_url: `${s.config.publicUrl}/api/bank/callback`,
        psu_type: "personal",
        language: reqLang(s, c, a.user.id),
      },
      psuOf(c),
    ).catch((e) => Promise.reject(ebToApp(e)));
    if (typeof v.url !== "string") throw internal("Enable Banking: keine URL");
    return c.json({ url: v.url });
  });

  // No session needed: the single-use state identifies the user.
  route(api, "get", "/bank/callback", { summary: "Rückkehr von der Bank" }, async (c) => {
    // The detail is shown by the app: in the connecting user's language (else the browser's).
    const who: { userId?: string } = {};
    try {
      await finish(s, c, who);
      return back(c, "ok", "");
    } catch (e) {
      const lang = reqLang(s, c, who.userId);
      return back(c, "error", e instanceof EbError ? e.text(lang) : errorText(e, lang));
    }
  });

  route(api, "post", "/plans/:id/bank/sync", { summary: "Alle Konten des Plans jetzt abrufen" }, async (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    const psu = psuOf(c);
    for (const link of links(s, planId)) {
      if ((link.last_sync != null && now() - link.last_sync < MANUAL_EVERY) || link.valid_until < now()) continue;
      try {
        await syncLink(s, link, psu);
      } catch (e) {
        console.warn(`Bankabruf ${planId}/${link.account}: ${(e as Error).message}`);
      }
    }
    return c.json(links(s, planId).map(linkOut));
  });

  // Ends the consent at the bank. Fetched bookings stay.
  route(api, "delete", "/plans/:id/bank/:account", { summary: "Bankverbindung trennen" }, async (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    const row = s.db.get<{ session_id: string; user_id: string }>(
      "DELETE FROM bank_links WHERE plan_id = ? AND account = ? RETURNING session_id, user_id",
      planId,
      c.req.param("account")!,
    );
    if (!row) throw notFound();
    // Other accounts may share the session (same bank login); ended with the connecting user's key.
    const k = keyOf(s, row.user_id);
    if (!s.db.get("SELECT 1 FROM bank_links WHERE session_id = ?", row.session_id) && k) {
      await call(s, k, "DELETE", `/sessions/${row.session_id}`, undefined, {}).catch((e) => console.warn(`Bank-Sitzung beenden: ${(e as Error).message}`));
    }
    return c.json({ ok: true });
  });
}
