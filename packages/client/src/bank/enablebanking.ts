// Enable Banking straight from the device (local mode, BYOK): the user's own application,
// no finanzbear server. Requests go through the engine's fetch bridge; the native host signs
// them (RS256 JWT with the key from the keychain) for api.enablebanking.com, so the private
// key never reaches JavaScript. Bookings come back as a ParsedStatement for
// statement.applyStatement – the same path as FinTS and statement files.
//
//   aspsps → start (bank page) → [user at the bank, back via redirect] → session(code)
//   fetchAccount(uid, from) → statement            end(sessionId) when disconnecting
//
// Server counterpart (with the user's key on the server): apps/server/src/bank.ts.
import type { ParsedStatement } from "../import/statement";

export const API = "https://api.enablebanking.com";
/** Registered as redirect URL of the user's application; forwards to finanzbear://bank-local. */
export const LOCAL_REDIRECT = "https://finanzbear.de/bank/return";

type J = Record<string, unknown>;
const get = (v: unknown, k: string): unknown => (v && typeof v === "object" && !Array.isArray(v) ? (v as J)[k] : undefined);

export class EbError extends Error {
  constructor(
    message: string,
    readonly expired = false,
  ) {
    super(message);
  }
}

async function call(method: string, path: string, body?: unknown): Promise<J> {
  let res: { ok: boolean; status: number; text: () => Promise<string> };
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    throw new EbError(`Bank nicht erreichbar: ${(e as Error).message}`);
  }
  const raw = await res.text();
  let v: J | null = null;
  try {
    v = raw ? (JSON.parse(raw) as J) : {};
  } catch {
    v = null;
  }
  if (res.ok) return v ?? {};
  const msg = ([get(v, "message"), get(v, "error"), get(v, "detail")].find((x) => typeof x === "string") as string | undefined) ?? "";
  const lower = msg.toLowerCase();
  const expired = [401, 403, 404, 410, 422].includes(res.status) && (lower.includes("session") || lower.includes("expired") || lower.includes("consent"));
  if (expired) throw new EbError("Freigabe der Bank abgelaufen – bitte neu verbinden.", true);
  if (res.status === 401 && !msg) throw new EbError("Enable Banking lehnt den Schlüssel ab (App-ID und Schlüssel prüfen).");
  throw new EbError(msg ? `Bank-Schnittstelle: ${msg}` : `Bank-Schnittstelle: Fehler ${res.status}`);
}

export interface EbBank {
  name: string;
  country: string;
  logo: string | null;
}

/** Banks of a country (personal accounts, account information). Also checks the key. */
export async function aspsps(country: string): Promise<EbBank[]> {
  const c = country.toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) throw new EbError("Land ungültig");
  const v = await call("GET", `/aspsps?country=${c}&psu_type=personal&service=AIS`);
  const list = Array.isArray(v.aspsps) ? (v.aspsps as J[]) : [];
  return list
    .filter((a) => typeof a.name === "string")
    .map((a) => ({ name: a.name as string, country: typeof a.country === "string" ? a.country : c, logo: typeof a.logo === "string" ? a.logo : null }));
}

/** Starts the consent; returns the bank's page. `nowSeconds` for tests. */
export async function start(bank: { name: string; country: string }, state: string, redirectUrl: string = LOCAL_REDIRECT, nowSeconds = Math.floor(Date.now() / 1000)): Promise<{ url: string }> {
  // Longest consent the bank allows (usually 180 days), as on the server.
  const banks = await call("GET", `/aspsps?country=${bank.country}`).catch(() => null);
  const found = Array.isArray(banks?.aspsps) ? (banks!.aspsps as J[]).find((x) => x.name === bank.name) : undefined;
  const maxRaw = found?.maximum_consent_validity;
  const maxSecs = Math.min(Math.max(typeof maxRaw === "number" && Number.isInteger(maxRaw) ? maxRaw : 90 * 86400, 86400), 180 * 86400);
  const validUntil = new Date((nowSeconds + maxSecs - 600) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const v = await call("POST", "/auth", {
    access: { valid_until: validUntil },
    aspsp: { name: bank.name, country: bank.country },
    state,
    redirect_url: redirectUrl,
    psu_type: "personal",
    language: "de",
  });
  if (typeof v.url !== "string") throw new EbError("Enable Banking: keine Adresse der Bank");
  return { url: v.url };
}

export interface EbAccount {
  uid: string;
  /** IBAN, or for PayPal/cards the bank's other account id ("" if none). */
  id: string;
  isIban: boolean;
  name: string;
  /** CACC (current), CARD, SVGS, … */
  type: string;
  currency: string;
}

const norm = (s: string) => s.replace(/\s+/gu, "").toUpperCase();
function partyId(p: unknown): string {
  const iban = get(p, "iban");
  const other = get(get(p, "other"), "identification");
  const id = typeof iban === "string" ? iban : typeof other === "string" ? other : null;
  return id == null ? "" : norm(id);
}

/** Finishes the consent with the code from the redirect. */
export async function session(code: string, nowSeconds = Math.floor(Date.now() / 1000)): Promise<{ sessionId: string; validUntil: number; accounts: EbAccount[] }> {
  const s = await call("POST", "/sessions", { code });
  if (typeof s.session_id !== "string") throw new EbError("Bank-Schnittstelle: keine Sitzung");
  const vu = get(get(s, "access"), "valid_until");
  const parsed = typeof vu === "string" ? Date.parse(vu) : NaN;
  const accounts = (Array.isArray(s.accounts) ? s.accounts : [])
    .filter((a) => typeof get(a, "uid") === "string")
    .map((a) => {
      const id = partyId(get(a, "account_id"));
      const name = [get(a, "name"), get(a, "product"), get(a, "details")].find((x) => typeof x === "string" && x.trim() !== "") as string | undefined;
      return {
        uid: get(a, "uid") as string,
        id,
        isIban: typeof get(get(a, "account_id"), "iban") === "string",
        name: name?.trim() ?? (id || "Konto"),
        type: typeof get(a, "cash_account_type") === "string" ? (get(a, "cash_account_type") as string) : "",
        currency: typeof get(a, "currency") === "string" ? (get(a, "currency") as string) : "EUR",
      };
    });
  if (!accounts.length) throw new EbError("Die Bank hat kein Konto freigegeben.");
  return { sessionId: s.session_id, validUntil: Number.isNaN(parsed) ? nowSeconds + 90 * 86400 : Math.floor(parsed / 1000), accounts };
}

const num = (v: unknown): number | null => {
  if (typeof v === "number") return v;
  if (typeof v !== "string" || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(v.trim())) return null;
  return Number(v);
};
const validDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** Booked transactions (pending ones skipped) – same rules as the server's parseTransactions. */
export function toTransactions(list: unknown[]): ParsedStatement["txs"] {
  const out: ParsedStatement["txs"] = [];
  for (const t of list) {
    const status = get(t, "status");
    if (typeof status === "string" && status !== "BOOK") continue;
    let date: string | null = null;
    for (const k of ["booking_date", "value_date", "transaction_date"]) {
      const v = get(t, k);
      if (typeof v === "string" && validDay(v.slice(0, 10))) {
        date = v.slice(0, 10);
        break;
      }
    }
    let a = num(get(get(t, "transaction_amount"), "amount"));
    if (!date || a == null) continue;
    const debit = get(t, "credit_debit_indicator") === "DBIT";
    if (debit && a > 0) a = -a;
    const party = get(get(t, debit ? "creditor" : "debtor"), "name");
    const ri = get(t, "remittance_information");
    const purpose = (Array.isArray(ri) ? ri.filter((l): l is string => typeof l === "string").join(" ") : typeof ri === "string" ? ri : "").split(/\s+/u).filter(Boolean).join(" ");
    out.push({ date, amount: Math.round(a * 100) / 100, payee: (typeof party === "string" ? party : "").trim().slice(0, 80), purpose: purpose.slice(0, 160) });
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
  return b === undefined ? null : num(get(get(b, "balance_amount"), "amount"));
}

/** Balance and booked transactions since `from` (YYYY-MM-DD) as a statement; `today` dates the balance. */
export async function fetchAccount(uid: string, from: string, today: string, iban: string | null = null): Promise<ParsedStatement> {
  if (!validDay(from) || !validDay(today)) throw new EbError("Datum ungültig");
  const enc = encodeURIComponent(uid);
  const bal = await call("GET", `/accounts/${enc}/balances`);
  const balance = pickBalance(Array.isArray(bal.balances) ? bal.balances : []);
  const raw: unknown[] = [];
  let cont: string | null = null;
  for (let i = 0; i < 50; i++) {
    const page: J = await call("GET", `/accounts/${enc}/transactions?date_from=${from}${cont ? `&continuation_key=${encodeURIComponent(cont)}` : ""}`);
    if (Array.isArray(page.transactions)) raw.push(...page.transactions);
    cont = typeof page.continuation_key === "string" && page.continuation_key !== "" ? page.continuation_key : null;
    if (!cont) break;
  }
  return { format: "eb", iban, accountRef: null, txs: toTransactions(raw), balance: balance == null ? null : { amount: Math.round(balance * 100) / 100, date: today } };
}

/** Ends the consent at the bank (disconnect). */
export async function end(sessionId: string): Promise<boolean> {
  await call("DELETE", `/sessions/${encodeURIComponent(sessionId)}`);
  return true;
}
