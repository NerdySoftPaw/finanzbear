// Account statements without questions: CAMT.053/052 (XML), MT940 (.sta) and CSV files are
// read, assigned to their account by IBAN, stored as bookings (no duplicates – also across
// formats and the bank sync), the closing balance becomes the account balance, then rules,
// transfers and sure matches run (like after a bank sync). Used by the automatic import
// (statements folder, "open in", Shortcuts) and later by FinTS.
import { accounts as accountList, displayName } from "@finanzbear/core";
import { XMLParser } from "fast-xml-parser";
import { Mt940Parser, type Statement as LibStatement } from "lib-fints";
import { emptyAccount, normIban } from "./bookings";
import { autoAssignChain } from "./chain";
import { analyze, transactions, type Transaction } from "./csv";
import type { Account, Booking, BookingSource, Project } from "../types";

/** "eb": fetched on the device via Enable Banking (BYOK, local mode). */
export type StatementFormat = "camt" | "mt940" | "csv" | "eb";

export interface ParsedStatement {
  format: StatementFormat;
  /** IBAN of the account (MT940 with BLZ/account number: derived German IBAN), if known. */
  iban: string | null;
  /** MT940 without IBAN: "BLZ/Kontonummer". */
  accountRef: string | null;
  txs: Transaction[];
  /** Closing balance of the statement. */
  balance: { amount: number; date: string } | null;
}

export interface ImportResult {
  /** Account id, or null if no account of the plan fits. */
  account: string | null;
  accountName: string | null;
  format: StatementFormat;
  added: number;
  /** Already known (same day and amount on this account). */
  skipped: number;
  balanceSet: boolean;
}

// ---------- parsing ----------

const pad = (n: number) => String(n).padStart(2, "0");
/** Local calendar day of a parser date (lib-fints builds dates in local time). */
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const arr = <T>(x: T | T[] | undefined | null): T[] => (x == null ? [] : Array.isArray(x) ? x : [x]);
const text = (x: unknown): string => (x == null ? "" : typeof x === "object" ? text((x as Record<string, unknown>)["#text"]) : String(x)).trim();
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** German IBAN from BLZ and account number (check digits per ISO 13616). */
export function germanIban(blz: string, account: string): string | null {
  if (!/^\d{8}$/.test(blz) || !/^\d{1,10}$/.test(account)) return null;
  const bban = blz + account.padStart(10, "0");
  // "DE" = 13 14, then "00"; mod 97 on the digits in chunks.
  const digits = `${bban}131400`;
  let rest = 0;
  for (const ch of digits) rest = (rest * 10 + Number(ch)) % 97;
  return `DE${pad(98 - rest)}${bban}`;
}

function parseCamt(xml: string): ParsedStatement[] {
  const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, parseTagValue: false, trimValues: true }).parse(xml);
  const root = doc?.Document ?? doc;
  const stmts = [...arr(root?.BkToCstmrStmt?.Stmt), ...arr(root?.BkToCstmrAcctRpt?.Rpt)];
  return stmts.map((st) => {
    const iban = text(st?.Acct?.Id?.IBAN);
    const signed = (amt: unknown, ind: unknown) => {
      const v = Number(text(amt).replace(",", "."));
      return text(ind) === "DBIT" ? -v : v;
    };
    const txs: Transaction[] = [];
    for (const n of arr(st?.Ntry)) {
      if (text(n?.Sts?.Cd ?? n?.Sts) === "PDNG") continue; // not booked yet
      const amount = signed(n?.Amt, n?.CdtDbtInd);
      const date = text(n?.BookgDt?.Dt ?? n?.BookgDt?.DtTm ?? n?.ValDt?.Dt).slice(0, 10);
      const tx = arr(n?.NtryDtls?.TxDtls)[0] ?? {};
      const parties = tx?.RltdPties ?? {};
      const other = amount < 0 ? (parties.Cdtr ?? parties.UltmtCdtr) : (parties.Dbtr ?? parties.UltmtDbtr);
      const payee = text(other?.Pty?.Nm ?? other?.Nm);
      const purpose = clean([...arr(tx?.RmtInf?.Ustrd).map(text), text(n?.AddtlNtryInf)].filter(Boolean).join(" "));
      if (!date || Number.isNaN(amount)) continue;
      txs.push({ date, amount: Math.round(amount * 100) / 100, payee: clean(payee), purpose });
    }
    const bals = arr(st?.Bal);
    const closing = bals.find((b) => ["CLBD", "CLAV"].includes(text(b?.Tp?.CdOrPrtry?.Cd))) ?? null;
    return {
      format: "camt" as const,
      iban: iban ? normIban(iban) : null,
      accountRef: null,
      txs,
      balance: closing ? { amount: Math.round(signed(closing.Amt, closing.CdtDbtInd) * 100) / 100, date: text(closing?.Dt?.Dt ?? closing?.Dt?.DtTm).slice(0, 10) } : null,
    };
  });
}

/** A statement as lib-fints parses it (MT940, or CAMT fetched via FinTS) → ours. */
export function fromLibStatement(st: LibStatement, format: StatementFormat = "mt940", iban: string | null = null): ParsedStatement {
  const ref = (st.account ?? "").trim();
  const [blz, nr] = ref.split("/");
  const own = /^[A-Z]{2}\d{2}/.test(ref.replace(/\s/g, "")) ? normIban(ref) : blz && nr ? germanIban(blz.trim(), nr.trim()) : null;
  return {
    format,
    iban: iban ? normIban(iban) : own,
    accountRef: ref || null,
    txs: st.transactions.map((t) => ({
      date: day(t.entryDate ?? t.valueDate),
      amount: Math.round(t.amount * 100) / 100,
      payee: clean(t.remoteName ?? ""),
      purpose: clean(t.purpose ?? t.bookingText ?? ""),
    })),
    balance: st.closingBalance ? { amount: Math.round(st.closingBalance.value * 100) / 100, date: day(st.closingBalance.date) } : null,
  };
}

function parseMt940(input: string): ParsedStatement[] {
  return new Mt940Parser(input).parse().map((st) => fromLibStatement(st));
}

/** Recognises the format of a statement file and reads it; [] if it's none of them. */
export function parseStatementFile(content: string): ParsedStatement[] {
  const s = content.replace(/^\uFEFF/, "");
  const head = s.slice(0, 2000);
  if (/<\?xml|<Document[\s>]/.test(head) && /BkToCstmr(Stmt|AcctRpt)/.test(s)) {
    try {
      return parseCamt(s).filter((x) => x.txs.length > 0 || x.balance);
    } catch {
      return [];
    }
  }
  if (/(^|\n):20:/.test(head) && /:61:|:62[FM]:/.test(s)) {
    try {
      return parseMt940(s).filter((x) => x.txs.length > 0 || x.balance);
    } catch {
      return [];
    }
  }
  const csv = analyze(s);
  if (!csv) return [];
  const m = s.match(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/);
  return [{ format: "csv", iban: m ? normIban(m[0]) : null, accountRef: null, txs: transactions(csv), balance: null }];
}

// ---------- applying ----------

/** FNV-1a, 32 bit, as hex. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Account of the plan with this IBAN (main accounts and further ones). */
export function accountForIban(p: Project, iban: string | null): string | null {
  if (!iban) return null;
  const n = normIban(iban);
  const hit = p.accounts.find((a) => !a.archived && (normIban(a.iban ?? "") === n || (a.identifiers ?? []).some((x) => normIban(x) === n)));
  return hit?.id ?? null;
}

/**
 * Stores the statement on `account`. A transaction counts as known when the account already
 * has as many bookings with the same day and amount (from any source) – so CSV, CAMT, MT940
 * and the bank sync never duplicate each other. The closing balance is taken over when it is
 * newer than the known one. Then rules, transfers and sure matches run. Source "bank":
 * nobody confirms these bookings, exactly like the bank sync (sure matches only).
 */
export function applyStatement(p: Project, account: string, st: ParsedStatement, today: string, source: BookingSource = "bank"): { project: Project; added: number; skipped: number; balanceSet: boolean } {
  const key = (date: string, amount: number) => `${date}|${amount.toFixed(2)}`;
  const known = new Map<string, number>();
  for (const b of p.bookings) if (b.account === account) known.set(key(b.date, b.amount), (known.get(key(b.date, b.amount)) ?? 0) + 1);
  const seen = new Map<string, number>();
  const add: Booking[] = [];
  let skipped = 0;
  for (const t of st.txs) {
    if (t.date > today) continue;
    const k = key(t.date, t.amount);
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    if (n <= (known.get(k) ?? 0)) {
      skipped++;
      continue;
    }
    add.push({
      id: `${st.format}:${account}:${hash(`${k}|${t.payee}|${t.purpose}|${n}`)}`,
      account,
      date: t.date,
      amount: t.amount,
      payee: t.payee.slice(0, 80),
      purpose: t.purpose.slice(0, 160),
      source,
      matched: null,
      note: "",
    });
  }
  const acc: Account = p.accounts.find((a) => a.id === account) ?? emptyAccount(account);
  let next: Account = acc;
  const dates = st.txs.map((t) => t.date).filter((d) => d <= today).sort();
  if (dates.length) {
    const [from, to] = [dates[0], dates[dates.length - 1]];
    const prev = next.statements[from];
    next = { ...next, statements: { ...next.statements, [from]: prev && prev > to ? prev : to } };
  }
  const bal = st.balance;
  const balanceSet = !!bal && bal.date <= today && (!acc.balanceDate || bal.date >= acc.balanceDate);
  if (balanceSet) next = { ...next, balance: bal!.amount, balanceDate: bal!.date };
  let project: Project = {
    ...p,
    bookings: [...p.bookings, ...add],
    accounts: [...p.accounts.filter((a) => a.id !== account), next],
  };
  if (add.length) project = autoAssignChain(project, today) ?? project;
  return { project, added: add.length, skipped, balanceSet };
}

/**
 * Imports one file: each statement in it goes to the account with its IBAN (`fallback`
 * for CSV files without one, e.g. the account chosen by the user). Statements without a
 * fitting account are reported with `account: null` and change nothing.
 */
export function importStatementFile(p: Project, content: string, today: string, fallback: string | null = null): { project: Project; results: ImportResult[] } {
  const parsed = parseStatementFile(content);
  let project = p;
  const results: ImportResult[] = [];
  for (const st of parsed) {
    const account = accountForIban(project, st.iban) ?? (st.iban ? null : fallback);
    if (!account) {
      results.push({ account: null, accountName: st.iban ?? st.accountRef, format: st.format, added: 0, skipped: 0, balanceSet: false });
      continue;
    }
    const r = applyStatement(project, account, st, today);
    project = r.project;
    const listed = accountList(project).find(([x]) => x.id === account);
    results.push({ account, accountName: listed ? displayName(listed[0], listed[1]) : null, format: st.format, added: r.added, skipped: r.skipped, balanceSet: r.balanceSet });
  }
  return { project, results };
}

/** One line for the user (same wording as the native app). */
export function statementSummary(results: ImportResult[]): string {
  if (results.length === 0) return "Kein Kontoauszug erkannt (CAMT, MT940 oder CSV).";
  return results
    .map((r) =>
      r.account === null
        ? `Konto ${r.accountName ?? "ohne IBAN"} ist im Plan nicht hinterlegt – IBAN beim Konto eintragen`
        : `${r.accountName ?? "Konto"}: ${r.added === 1 ? "1 neue Buchung" : `${r.added} neue Buchungen`}${r.balanceSet ? ", Kontostand aktualisiert" : ""}`,
    )
    .join(" · ");
}
