// Bank statement import (runs only on this device – statements never go to the server).
// Detects encoding, delimiter, header row and columns of common German bank exports.

export interface Transaction {
  date: string; // YYYY-MM-DD
  amount: number; // negative = outgoing
  payee: string;
  purpose: string;
}

export interface Mapping {
  date: number;
  amount: number;
  /** Payee column(s): with two (DKB) the one matching the direction is used. */
  payee: number[];
  purpose: number;
  /** Optional S/H (Soll/Haben) indicator column (Volksbank). */
  sign: number;
  /** Optional separate debit/credit columns. */
  debit: number;
  credit: number;
}

export interface Parsed {
  header: string[];
  rows: string[][];
  mapping: Mapping;
  /** Human-readable guess of the source, e.g. "DKB" – only informative. */
  source: string;
}

/** Bytes → text: UTF-8 if valid, otherwise Windows-1252 (Sparkasse, Volksbank). */
export function decode(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** RFC 4180-ish CSV parsing with a given delimiter (quotes, escaped quotes, newlines in quotes). */
export function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows.map((r) => r.map((x) => x.trim()));
}

function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).slice(0, 40).join("\n");
  const score = (d: string) => sample.split("\n").filter((l) => l.split(d).length >= 4).length;
  return [";", ",", "\t"].sort((a, b) => score(b) - score(a))[0];
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/\s+/g, " ")
    .trim();

const DATE_KEYS = ["buchungstag", "buchungsdatum", "booking date", "datum", "date", "started date", "completed date", "buchung", "valutadatum", "wertstellung"];
const AMOUNT_KEYS = ["betrag (€)", "betrag (eur)", "betrag", "umsatz in eur", "umsatz", "amount (eur)", "amount", "brutto"];
const PAYEE_KEYS = [
  "beguenstigter/zahlungspflichtiger",
  "name zahlungsbeteiligter",
  "auftraggeber/empfaenger",
  "auftraggeber/zahlungsempfaenger",
  "zahlungsempfaenger*in",
  "zahlungspflichtige*r",
  "zahlungsempfaenger",
  "empfaenger",
  "partner name",
  "payee",
  "name",
  "description",
];
const PURPOSE_KEYS = ["verwendungszweck", "payment reference", "reference", "buchungstext", "vorgang", "beschreibung", "typ", "type"];

function findCol(header: string[], keys: string[], exclude: number[] = []): number {
  const h = header.map(norm);
  for (const k of keys) {
    const exact = h.findIndex((x, i) => x === k && !exclude.includes(i));
    if (exact >= 0) return exact;
  }
  for (const k of keys) {
    const part = h.findIndex((x, i) => x.includes(k) && !x.includes("saldo") && !exclude.includes(i));
    if (part >= 0) return part;
  }
  return -1;
}

function guessSource(header: string[]): string {
  const h = header.map(norm).join("|");
  if (h.includes("beguenstigter/zahlungspflichtiger")) return "Sparkasse";
  if (h.includes("name zahlungsbeteiligter") || h.includes("auftraggeber/zahlungsempfaenger")) return "Volksbank";
  if (h.includes("zahlungsempfaenger*in")) return "DKB";
  if (h.includes("auftraggeber/empfaenger")) return "ING";
  if (h.includes("umsatz in eur")) return "Comdirect";
  if (h.includes("partner name") || h.includes("payee")) return "N26";
  if (h.includes("started date")) return "Revolut";
  if (h.includes("brutto") && h.includes("netto")) return "PayPal";
  if (h.includes("transaktionstyp")) return "C24";
  return "Unbekannt";
}

/** Finds the header row (first row with a date and an amount column) and maps the columns. */
export function analyze(text: string): Parsed | null {
  const rows = parseCsv(text, detectDelimiter(text));
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const header = rows[i];
    if (header.length < 3) continue;
    const date = findCol(header, DATE_KEYS);
    let amount = findCol(header, AMOUNT_KEYS);
    const debit = findCol(header, ["soll", "belastung", "ausgang"]);
    const credit = findCol(header, ["haben", "gutschrift", "eingang"]);
    if (date < 0 || (amount < 0 && (debit < 0 || credit < 0))) continue;
    const payees: number[] = [];
    const recipient = findCol(header, ["zahlungsempfaenger*in"]);
    const payer = findCol(header, ["zahlungspflichtige*r"]);
    if (recipient >= 0 && payer >= 0) payees.push(recipient, payer);
    else {
      const p = findCol(header, PAYEE_KEYS, [date, amount]);
      if (p >= 0) payees.push(p);
    }
    const purpose = findCol(header, PURPOSE_KEYS, [date, amount, ...payees]);
    // Volksbank (old format): an unnamed column after the amount holds S/H.
    const sign = header.findIndex((x, j) => (norm(x) === "" || norm(x) === "soll/haben") && j > amount && amount >= 0);
    return {
      header,
      rows: rows.slice(i + 1).filter((r) => r.length >= header.length - 1),
      mapping: { date, amount, payee: payees, purpose, sign, debit: amount < 0 ? debit : -1, credit: amount < 0 ? credit : -1 },
      source: guessSource(header),
    };
  }
  return null;
}

/** "17.10.2026", "17.10.26", "2026-10-17", "2026-10-17 12:00:00" → "2026-10-17". */
export function parseDate(s: string): string | null {
  const t = s.trim();
  let m = t.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); // US exports
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return null;
}

/** German and English number formats, with currency symbols. */
export function parseNumber(s: string): number | null {
  let t = s.replace(/[€\s]|EUR/g, "").replace(/−/g, "-");
  if (!t) return null;
  if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else t = t.replace(/,/g, "");
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function transactions(p: Parsed): Transaction[] {
  const m = p.mapping;
  const out: Transaction[] = [];
  for (const r of p.rows) {
    const date = parseDate(r[m.date] ?? "");
    let amount = m.amount >= 0 ? parseNumber(r[m.amount] ?? "") : null;
    if (amount === null && m.debit >= 0 && m.credit >= 0) {
      const d = parseNumber(r[m.debit] ?? "") ?? 0;
      const c = parseNumber(r[m.credit] ?? "") ?? 0;
      amount = c - Math.abs(d);
    }
    if (!date || amount === null) continue;
    if (m.sign >= 0 && /^s$/i.test(r[m.sign] ?? "")) amount = -Math.abs(amount);
    // DKB: recipient for outgoing, payer for incoming payments.
    const payeeCol = m.payee.length === 2 ? (amount < 0 ? m.payee[0] : m.payee[1]) : m.payee[0];
    out.push({ date, amount, payee: (r[payeeCol] ?? "").trim(), purpose: (r[m.purpose] ?? "").trim() });
  }
  return out;
}
