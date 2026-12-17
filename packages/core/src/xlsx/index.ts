// XLSX export. Sums and splits are written as Excel formulas (with the computed value
// as cached result), so the file keeps calculating when edited in Excel.
import { compute } from "../compute";
import { day, month, year, type IsoDate } from "../date";
import { withDebits } from "../fuel";
import { weights } from "../ledger";
import { INTERVAL_LABEL, JOINT, JOINT_NAME, monthlyFactor, ownerKey, ownerName } from "../model";
import { cmpStr, fixed, round2, sortedKeys, sum } from "../num";
import { isActiveInMonth } from "../schedule";
import type { DebtSummary, Entry, Interval, Payment, PersonSummary, Project, SavingsSummary, SavingsTx, Summary } from "../types";
import { a1, abs, workbookBytes, Worksheet, type Style } from "./writer";

const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
const MONTHS_LONG = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

const SHEET_OVERVIEW = "Übersicht";
const SHEET_COSTS = "Alle Kosten";
const SHEET_INCOMES = "Alle Einkommen";
const SHEET_DEBTS = "Kredite & Raten";
const SHEET_PLAN = "Monatsplan";
const SHEET_SAVINGS = "Sparkonten";
const SHEET_EXPENSES = "Auslagen";

const OV_HEADER = 4;
const OV_FIRST = 5;

const MONEY = "#,##0.00 €;[Red]-#,##0.00 €";
const ACCENT = "1F4E79";
const F = {
  title: { bold: true, size: 16, color: ACCENT },
  subtitle: { color: "595959" },
  h2: { bold: true, size: 12, color: ACCENT },
  header: { bold: true, fill: "DDEBF7", borderBottom: true },
  bold: { bold: true },
  money: { numFmt: MONEY },
  moneyB: { bold: true, numFmt: MONEY, borderTop: true },
  moneyBNoBorder: { bold: true, numFmt: MONEY },
  pct: { numFmt: "0.0 %" },
  pctB: { bold: true, numFmt: "0.0 %", borderTop: true },
  date: { numFmt: "dd.mm.yyyy" },
  warn: { color: "C00000" },
  muted: { italic: true, color: "808080" },
} satisfies Record<string, Style>;

const pad = (n: number) => String(n).padStart(2, "0");
const dmy = (d: IsoDate) => `${pad(day(d))}.${pad(month(d))}.${year(d)}`;
const quote = (sheet: string) => `'${sheet.replace(/'/g, "''")}'`;
const xrange = (sheet: string, c: number, r1: number, r2: number) => `${quote(sheet)}!${abs(r1, c)}:${abs(Math.max(r2, r1), c)}`;
const excelStr = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** `SUM(G6:G9)` or `0` for an empty range. */
const sumOf = (c: number, first: number, lastExcl: number) => (lastExcl > first ? `SUM(${a1(first, c)}:${a1(lastExcl - 1, c)})` : "0");

const FACTOR_EXPR: Record<Interval, string> = {
  once: "1",
  weekly: "52/12",
  biweekly: "26/12",
  monthly: "1",
  bimonthly: "1/2",
  quarterly: "1/3",
  halfyearly: "1/6",
  yearly: "1/12",
};

// ---------- sheet naming ----------

class Names {
  /** [owner key, owner name, sheet name], persons first, joint last. */
  readonly owners: [string, string, string][] = [];
  constructor(p: Project) {
    const used = new Set([SHEET_OVERVIEW, SHEET_COSTS, SHEET_INCOMES, SHEET_DEBTS, SHEET_PLAN, SHEET_SAVINGS, SHEET_EXPENSES, JOINT_NAME].map((s) => s.toLowerCase()));
    for (const person of p.persons) {
      let b = Array.from(person.name)
        .filter((c) => !"[]:*?/\\".includes(c))
        .join("")
        .trim();
      while (b.startsWith("'")) b = b.slice(1);
      while (b.endsWith("'")) b = b.slice(0, -1);
      b = Array.from(b).slice(0, 28).join("");
      const base = b === "" ? "Person" : b;
      let name = base;
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
      used.add(name.toLowerCase());
      this.owners.push([person.id, person.name, name]);
    }
    this.owners.push([JOINT, JOINT_NAME, JOINT_NAME]);
  }
  rank(key: string): number {
    const i = this.owners.findIndex(([k]) => k === key);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  }
}

// ---------- data sheets ----------

/** Data rows of a table: 0-based first..lastExcl. */
interface Table {
  first: number;
  lastExcl: number;
}
const range = (t: Table, sheet: string, c: number) => xrange(sheet, c, t.first, Math.max(Math.max(t.lastExcl - 1, 0), t.first));

// Columns of "Alle Kosten" / "Alle Einkommen".
const EC = { OWNER: 0, CATEGORY: 2, MONTHLY: 9 };

function entriesSheet(name: string, p: Project, s: Summary, entries: Entry[], names: Names): [Worksheet, Table] {
  const ws = new Worksheet(name);
  ws.headers(0, 0, ["Zuordnung", "Bezeichnung", "Kategorie", "Betrag", "Intervall", "Faktor / Monat", "Start", "Ende", `Aktiv ${s.refMonth}/${s.refYear}`, "Monatlich", "Notiz"], F.header);
  const sorted = entries
    .map((e) => ({ e, rank: names.rank(ownerKey(p, e.owner)), lower: e.name.toLowerCase() }))
    .sort((a, b) => a.rank - b.rank || cmpStr(a.lower, b.lower))
    .map((x) => x.e);
  let r = 1;
  for (const e of sorted) {
    const active = isActiveInMonth(e, s.refYear, s.refMonth);
    ws.string(r, 0, ownerName(p, e.owner));
    ws.string(r, 1, e.name);
    ws.string(r, 2, e.category ?? "");
    ws.number(r, 3, e.amount, F.money);
    ws.string(r, 4, INTERVAL_LABEL[e.interval]);
    ws.formula(r, 5, `=${FACTOR_EXPR[e.interval]}`, monthlyFactor(e.interval), { numFmt: "0.0000" });
    ws.date(r, 6, e.startDate, F.date);
    ws.date(r, 7, e.endDate, F.date);
    ws.number(r, 8, active ? 1 : 0);
    ws.formula(r, EC.MONTHLY, `=${a1(r, 3)}*${a1(r, 5)}*${a1(r, 8)}`, s.entryMonthly[e.id] ?? 0, F.money);
    ws.string(r, 10, e.note ?? "");
    r++;
  }
  const table = { first: 1, lastExcl: r };
  ws.string(r, 0, "Summe", F.bold);
  const total = sum(entries.filter((e) => e.id in s.entryMonthly).map((e) => s.entryMonthly[e.id]));
  ws.formula(r, EC.MONTHLY, `=${sumOf(EC.MONTHLY, 1, r)}`, round2(total), F.moneyB);
  if (r > 1) ws.autofilter = [0, 0, r - 1, 10];
  ws.freeze = [1, 2];
  ws.setWidths([16, 28, 16, 12, 14, 13, 12, 12, 12, 13, 30]);
  return [ws, table];
}

// Columns of the "Kredite & Raten" table.
const DC = { OWNER: 0, PROVIDER: 2, REF: 9, REMAINING: 11, OPEN_PAYABLE: 12, OPEN_COUNT: 13 };

function paymentStatus(x: Payment, today: IsoDate): string {
  const base = x.paid ? "bezahlt" : x.date < today ? "überfällig" : "offen";
  return x.extra ? `${base} · Sondertilgung` : x.shifted ? `${base} · verschoben` : base;
}

function debtsSheet(p: Project, s: Summary, names: Names, today: IsoDate): [Worksheet, Table] {
  const ws = new Worksheet(SHEET_DEBTS);
  ws.string(0, 0, "Kredite & Raten", F.title);
  ws.string(
    1,
    0,
    `Rate im Stichmonat = Zahlungen, die im ${MONTHS_LONG[s.refMonth - 1]} ${s.refYear} fällig sind. Restschuld = noch offene Tilgung (ohne künftige Zinsen).`,
    F.subtitle,
  );
  const hdr = 3;
  ws.headers(
    hdr,
    0,
    ["Zuordnung", "Bezeichnung", "Anbieter", "Art", "Kaufdatum", "Betrag / Kreditsumme", "Zins % p.a.", "Rate", "Intervall", "Rate im Stichmonat", "Bereits gezahlt", "Restschuld", "Offen inkl. Zinsen", "Offene Raten", "Nächste Fälligkeit", "Enddatum", "Zinsen gesamt", "Notiz"],
    F.header,
  );
  const pairs = p.debts.slice(0, s.debts.length).map((d, i) => [d, s.debts[i]] as const);
  let r = hdr + 1;
  const subtotalRows: number[] = [];
  for (const [key, ownerNm] of names.owners) {
    const group = pairs.filter(([, ds]) => ds.owner === key);
    if (!group.length) continue;
    const first = r;
    for (const [d, ds] of group) {
      const plan = ds.plan;
      ws.string(r, 0, ownerNm);
      ws.string(r, 1, d.name);
      ws.string(r, 2, ds.provider);
      ws.string(r, 3, ds.kindLabel);
      ws.date(r, 4, d.purchaseDate, F.date);
      ws.number(r, 5, d.amount, F.money);
      if (d.kind === "loan") ws.number(r, 6, d.interestRate);
      const rate = plan.payments[0]?.amount ?? 0;
      ws.number(r, 7, d.rate > 0 ? d.rate : rate, F.money);
      ws.string(r, 8, d.kind === "once" || d.kind === "later" ? "einmalig" : INTERVAL_LABEL[d.interval]);
      ws.number(r, DC.REF, ds.refMonthPayment, F.money);
      ws.number(r, 10, plan.paidAmount, F.money);
      ws.number(r, DC.REMAINING, plan.remaining, F.money);
      ws.number(r, DC.OPEN_PAYABLE, plan.remainingPayable, F.money);
      ws.number(r, DC.OPEN_COUNT, plan.openCount);
      ws.date(r, 14, plan.nextDue, F.date);
      ws.date(r, 15, plan.endDate, F.date);
      ws.number(r, 16, plan.totalInterest, F.money);
      const note = d.note ?? "";
      ws.string(r, 17, plan.warning != null ? (note === "" ? plan.warning : `${note} – ${plan.warning}`) : note);
      r++;
    }
    ws.string(r, 0, `Summe ${ownerNm}`, F.bold);
    const tot = (pick: (d: DebtSummary) => number) => round2(sum(group.map(([, ds]) => pick(ds))));
    ws.formula(r, DC.REF, `=${sumOf(DC.REF, first, r)}`, tot((d) => d.refMonthPayment), F.moneyB);
    ws.formula(r, 10, `=${sumOf(10, first, r)}`, tot((d) => d.plan.paidAmount), F.moneyB);
    ws.formula(r, DC.REMAINING, `=${sumOf(DC.REMAINING, first, r)}`, tot((d) => d.plan.remaining), F.moneyB);
    ws.formula(r, DC.OPEN_PAYABLE, `=${sumOf(DC.OPEN_PAYABLE, first, r)}`, tot((d) => d.plan.remainingPayable), F.moneyB);
    ws.formula(r, 16, `=${sumOf(16, first, r)}`, tot((d) => d.plan.totalInterest), F.moneyB);
    subtotalRows.push(r);
    r += 2;
  }
  const table = { first: hdr + 1, lastExcl: Math.max(r, hdr + 2) - 1 };
  if (!s.debts.length) {
    ws.string(r, 0, "Keine Kredite oder Raten eingetragen.", F.muted);
    r += 2;
  } else {
    ws.string(r, 0, "Gesamt", F.bold);
    const cols: [number, (d: DebtSummary) => number][] = [
      [DC.REF, (d) => d.refMonthPayment],
      [10, (d) => d.plan.paidAmount],
      [DC.REMAINING, (d) => d.plan.remaining],
      [DC.OPEN_PAYABLE, (d) => d.plan.remainingPayable],
      [16, (d) => d.plan.totalInterest],
    ];
    for (const [c, pick] of cols) ws.formula(r, c, `=${subtotalRows.map((sr) => a1(sr, c)).join("+")}`, round2(sum(s.debts.map(pick))), F.moneyB);
    r += 3;
  }

  if (s.debts.length) {
    ws.string(r, 0, "Zahlungspläne", F.h2);
    r += 2;
  }
  for (const [d, ds] of pairs) {
    ws.string(r, 0, `${d.name} – ${ds.provider}, ${ds.kindLabel} (${ds.ownerName})`, F.bold);
    r++;
    ws.headers(r, 0, ["Nr.", "Fällig (geplant)", "Fällig", "Betrag", "Zins", "Tilgung", "Restschuld danach", "Status", "Notiz"], F.header);
    r++;
    for (const pay of ds.plan.payments) {
      ws.number(r, 0, pay.index);
      ws.date(r, 1, pay.originalDate, F.date);
      ws.date(r, 2, pay.date, F.date);
      ws.number(r, 3, pay.amount, F.money);
      ws.number(r, 4, pay.interest, F.money);
      ws.number(r, 5, pay.principal, F.money);
      ws.number(r, 6, pay.balanceAfter, F.money);
      const st = paymentStatus(pay, today);
      ws.string(r, 7, st, st.startsWith("überfällig") ? F.warn : undefined);
      ws.string(r, 8, pay.note ?? "");
      r++;
    }
    r++;
  }
  ws.freeze = [hdr + 1, 2];
  ws.setWidths([18, 26, 14, 16, 12, 14, 11, 12, 14, 14, 14, 13, 14, 11, 14, 12, 13, 30]);
  return [ws, table];
}

// Columns of the "Sparkonten" table.
const SC = { OWNER: 0, NOW: 2, REF: 7, YEAR_END: 8 };

function savingsSheet(p: Project, s: Summary, names: Names, today: IsoDate): [Worksheet, Table] {
  const ws = new Worksheet(SHEET_SAVINGS);
  ws.string(0, 0, "Sparkonten", F.title);
  ws.string(
    1,
    0,
    `Stand heute (${dmy(today)}) = letzter eingetragener Stand + Sparrate + Ein-/Auszahlungen danach + Zinsen (monatlich gutgeschrieben). „Sparen im Stichmonat“ zählt wie eine Ausgabe (${MONTHS_LONG[s.refMonth - 1]} ${s.refYear}).`,
    F.subtitle,
  );
  const hdr = 3;
  ws.headers(
    hdr,
    0,
    ["Zuordnung", "Konto", "Stand heute", "Stand eingetragen am", "Stand eingetragen", "Sparrate", "Intervall", "Sparen im Stichmonat", `Stand Ende ${s.planYear}`, "Sparziel", "Fortschritt", "Zieldatum", "Ziel erreicht am (voraussichtlich)", "Nötig pro Monat", "Zins p. a.", "Notiz"],
    F.header,
  );
  const rows = p.savings
    .slice(0, s.savings.length)
    .map((acc, i) => [acc, s.savings[i]] as const)
    .map((x, i) => ({ x, i, rank: names.rank(x[1].owner) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.x);
  let r = hdr + 1;
  for (const [acc, ss] of rows) {
    ws.string(r, 0, ss.ownerName);
    ws.string(r, 1, acc.name);
    ws.number(r, SC.NOW, ss.balanceNow, F.money);
    ws.date(r, 3, acc.balanceDate, F.date);
    ws.number(r, 4, acc.balance, F.money);
    if (acc.rate > 0) {
      ws.number(r, 5, acc.rate, F.money);
      ws.string(r, 6, INTERVAL_LABEL[acc.interval]);
    }
    ws.number(r, SC.REF, ss.refMonthSaving, F.money);
    ws.number(r, SC.YEAR_END, ss.balanceYearEnd, F.money);
    const g = ss.goal;
    if (g) {
      ws.number(r, 9, g.target, F.money);
      ws.formula(r, 10, `=MIN(1,${a1(r, SC.NOW)}/${a1(r, 9)})`, g.progress, F.pct);
      ws.date(r, 11, g.goalDate, F.date);
      if (g.reachedOn) ws.date(r, 12, g.reachedOn, F.date);
      else ws.string(r, 12, "mit dieser Rate nie", F.warn);
      if (g.neededPerMonth != null) ws.number(r, 13, g.neededPerMonth, { ...(g.onTrack === false ? F.warn : F.money), numFmt: "#,##0.00 €" });
    }
    if ((acc.interestRate ?? 0) > 0) ws.number(r, 14, acc.interestRate! / 100, F.pct);
    ws.string(r, 15, acc.note ?? "");
    r++;
  }
  const table = { first: hdr + 1, lastExcl: Math.max(r, hdr + 2) };
  if (!rows.length) {
    ws.string(r, 0, "Keine Sparkonten eingetragen.", F.muted);
    r++;
  }
  ws.string(r, 0, "Summe", F.bold);
  for (const [c, v] of [
    [SC.NOW, sum(s.savings.map((x) => x.balanceNow))],
    [SC.REF, s.totalSavings],
    [SC.YEAR_END, sum(s.savings.map((x) => x.balanceYearEnd))],
  ])
    ws.formula(r, c, `=${sumOf(c, hdr + 1, hdr + 1 + rows.length)}`, round2(v), F.moneyB);
  r += 3;

  const txs: [string, string, SavingsTx][] = p.savings.flatMap((acc) => sortedKeys(acc.transactions).map((k) => [ownerName(p, acc.owner), acc.name, acc.transactions![k]] as [string, string, SavingsTx]));
  if (txs.length) {
    txs.sort((a, b) => cmpStr(b[2].date, a[2].date));
    ws.string(r, 0, "Ein- und Auszahlungen", F.h2);
    r++;
    ws.headers(r, 0, ["Zuordnung", "Konto", "Datum", "Betrag", "Notiz"], F.header);
    r++;
    for (const [owner, name, t] of txs) {
      ws.string(r, 0, owner);
      ws.string(r, 1, name);
      ws.date(r, 2, t.date, F.date);
      ws.number(r, 3, t.amount, F.money);
      ws.string(r, 4, t.note ?? "");
      r++;
    }
  }
  ws.freeze = [hdr + 1, 2];
  ws.setWidths([16, 24, 14, 14, 14, 12, 13, 16, 16, 12, 11, 12, 18, 14, 30]);
  return [ws, table];
}

// ---------- overview ----------

interface Refs {
  costs: Table;
  incomes: Table;
  debts: Table;
  savings: Table;
}

const sumifs = (sheet: string, t: Table, sumCol: number, critCol: number, crit: string) => `SUMIFS(${range(t, sheet, sumCol)},${range(t, sheet, critCol)},${crit})`;

function overviewSheet(p: Project, s: Summary, refs: Refs, today: IsoDate): Worksheet {
  const ws = new Worksheet(SHEET_OVERVIEW);
  const monthName = `${MONTHS_LONG[s.refMonth - 1]} ${s.refYear}`;
  ws.string(0, 0, "Kostenplaner – Übersicht", F.title);
  ws.string(1, 0, `Stichmonat: ${monthName} · erstellt am ${dmy(today)}`, F.subtitle);
  ws.string(
    2,
    0,
    "Regelmäßige Kosten/Einkommen als Monatsdurchschnitt, einmalige im Monat ihres Datums, Kredite & Raten mit der im Stichmonat fälligen Zahlung. Gemeinsame Kosten werden nach Einkommen aufgeteilt.",
    F.subtitle,
  );
  const n = p.persons.length;
  const sumRow = OV_FIRST + n;
  const jointH = sumRow + 2;
  const [jcRow, jdRow, jsRow, jiRow, netRow] = [jointH + 1, jointH + 2, jointH + 3, jointH + 4, jointH + 5];
  const jname = excelStr(JOINT_NAME);

  ws.headers(
    OV_HEADER,
    0,
    ["Person", "Einkommen", "Anteil", "Aufs Gemeinschaftskonto", "Eigene Kosten", "Eigene Raten & Kredite", "Eigenes Sparen", "Rest (− = fehlt)", "Restschulden", "Sparguthaben", "Vortrag Vormonate", "Zu überweisen", "Überwiesen", "Differenz"],
    F.header,
  );
  const incSum = `SUM(${abs(OV_FIRST, 1)}:${abs(Math.max(sumRow, OV_FIRST + 1) - 1, 1)})`;
  s.persons.forEach((ps, i) => {
    const r = OV_FIRST + i;
    const nameRef = a1(r, 0);
    ws.string(r, 0, ps.name, F.bold);
    ws.formula(r, 1, `=${sumifs(SHEET_INCOMES, refs.incomes, EC.MONTHLY, EC.OWNER, nameRef)}`, ps.income, F.money);
    ws.formula(r, 2, `=IF(${incSum}>0,${a1(r, 1)}/${incSum},1/${Math.max(n, 1)})`, ps.share, F.pct);
    ws.formula(r, 3, `=${a1(r, 2)}*${abs(netRow, 1)}`, ps.transfer, F.money);
    ws.formula(r, 4, `=${sumifs(SHEET_COSTS, refs.costs, EC.MONTHLY, EC.OWNER, nameRef)}`, ps.ownCosts, F.money);
    ws.formula(r, 5, `=${sumifs(SHEET_DEBTS, refs.debts, DC.REF, DC.OWNER, nameRef)}`, ps.ownDebt, F.money);
    ws.formula(r, 6, `=${sumifs(SHEET_SAVINGS, refs.savings, SC.REF, SC.OWNER, nameRef)}`, ps.ownSavings, F.money);
    ws.formula(r, 7, `=${a1(r, 1)}-${a1(r, 11)}-${a1(r, 4)}-${a1(r, 5)}-${a1(r, 6)}`, ps.rest, F.moneyBNoBorder);
    ws.number(r, 10, ps.carryOver, F.money);
    ws.formula(r, 11, `=${a1(r, 3)}+${a1(r, 10)}`, ps.transferDue, F.money);
    if (ps.transferDone) {
      ws.number(r, 12, ps.transferDone.amount, F.money);
      ws.formula(r, 13, `=${a1(r, 11)}-${a1(r, 12)}`, ps.transferDone.difference, F.money);
    }
    ws.formula(r, 8, `=${sumifs(SHEET_DEBTS, refs.debts, DC.REMAINING, DC.OWNER, nameRef)}`, ps.debtRemaining, F.money);
    ws.formula(r, 9, `=${sumifs(SHEET_SAVINGS, refs.savings, SC.NOW, SC.OWNER, nameRef)}`, ps.savingsBalance, F.money);
  });
  ws.string(sumRow, 0, "Summe Personen", F.bold);
  const tot = (pick: (x: PersonSummary) => number) => round2(sum(s.persons.map(pick)));
  const sumCol = (c: number, v: number, st: Style = F.moneyB) => ws.formula(sumRow, c, `=${sumOf(c, OV_FIRST, sumRow)}`, v, st);
  sumCol(1, tot((x) => x.income));
  sumCol(2, n > 0 ? 1 : 0, F.pctB);
  sumCol(3, tot((x) => x.transfer));
  sumCol(4, tot((x) => x.ownCosts));
  sumCol(5, tot((x) => x.ownDebt));
  sumCol(6, tot((x) => x.ownSavings));
  sumCol(7, tot((x) => x.rest));
  sumCol(8, tot((x) => x.debtRemaining));
  sumCol(9, tot((x) => x.savingsBalance));
  sumCol(10, tot((x) => x.carryOver));
  sumCol(11, tot((x) => x.transferDue));

  // Joint account
  ws.string(jointH, 0, "Gemeinschaftskonto (pro Monat)", F.h2);
  ws.string(jcRow, 0, "Gemeinsame Kosten");
  ws.formula(jcRow, 1, `=${sumifs(SHEET_COSTS, refs.costs, EC.MONTHLY, EC.OWNER, jname)}`, s.joint.costs, F.money);
  ws.string(jdRow, 0, "Gemeinsame Raten & Kredite");
  ws.formula(jdRow, 1, `=${sumifs(SHEET_DEBTS, refs.debts, DC.REF, DC.OWNER, jname)}`, s.joint.debt, F.money);
  ws.string(jsRow, 0, "Gemeinsames Sparen");
  ws.formula(jsRow, 1, `=${sumifs(SHEET_SAVINGS, refs.savings, SC.REF, SC.OWNER, jname)}`, s.joint.savings, F.money);
  ws.string(jiRow, 0, "− Gemeinsames Einkommen");
  ws.formula(jiRow, 1, `=${sumifs(SHEET_INCOMES, refs.incomes, EC.MONTHLY, EC.OWNER, jname)}`, s.joint.income, F.money);
  ws.string(netRow, 0, "Benötigt von den Personen", F.bold);
  ws.formula(netRow, 1, `=${a1(jcRow, 1)}+${a1(jdRow, 1)}+${a1(jsRow, 1)}-${a1(jiRow, 1)}`, s.joint.net, F.moneyB);
  ws.string(netRow + 1, 0, "Restschulden gemeinsam");
  ws.formula(netRow + 1, 1, `=${sumifs(SHEET_DEBTS, refs.debts, DC.REMAINING, DC.OWNER, jname)}`, s.joint.debtRemaining, F.money);
  ws.string(netRow + 2, 0, "Sparguthaben gemeinsam");
  ws.formula(netRow + 2, 1, `=${sumifs(SHEET_SAVINGS, refs.savings, SC.NOW, SC.OWNER, jname)}`, s.joint.savingsBalance, F.money);

  // Household
  let r = netRow + 4;
  ws.string(r, 0, "Haushalt gesamt (pro Monat)", F.h2);
  const [hi, hc, hd, hs, hb] = [r + 1, r + 2, r + 3, r + 4, r + 5];
  ws.string(hi, 0, "Einkommen gesamt");
  ws.formula(hi, 1, `=SUM(${range(refs.incomes, SHEET_INCOMES, EC.MONTHLY)})`, s.totalIncome, F.money);
  ws.string(hc, 0, "Kosten gesamt");
  ws.formula(hc, 1, `=SUM(${range(refs.costs, SHEET_COSTS, EC.MONTHLY)})`, s.totalCosts, F.money);
  ws.string(hd, 0, "Raten & Kredite gesamt");
  // Restrict to rows with an owner name (excludes the "Summe …" rows).
  const namesCrit = (c: number) => [...p.persons.map((x) => x.name), JOINT_NAME].map((nm) => sumifs(SHEET_DEBTS, refs.debts, c, DC.OWNER, excelStr(nm))).join("+");
  ws.formula(hd, 1, `=${namesCrit(DC.REF)}`, s.totalDebt, F.money);
  ws.string(hs, 0, "Sparen gesamt");
  ws.formula(hs, 1, `=SUM(${range(refs.savings, SHEET_SAVINGS, SC.REF)})`, s.totalSavings, F.money);
  ws.string(hb, 0, "Saldo (− = fehlt)", F.bold);
  ws.formula(hb, 1, `=${a1(hi, 1)}-${a1(hc, 1)}-${a1(hd, 1)}-${a1(hs, 1)}`, s.balance, F.moneyB);
  r = hb + 2;

  // Categories
  ws.string(r, 0, "Kosten nach Kategorie (pro Monat)", F.h2);
  r++;
  for (const cat of s.categories) {
    ws.string(r, 0, cat.label);
    const fstr =
      cat.label === "Kredite & Raten"
        ? `=${a1(hd, 1)}`
        : cat.label === "Sonstiges"
          ? `=${sumifs(SHEET_COSTS, refs.costs, EC.MONTHLY, EC.CATEGORY, '"Sonstiges"')}+${sumifs(SHEET_COSTS, refs.costs, EC.MONTHLY, EC.CATEGORY, '""')}`
          : `=${sumifs(SHEET_COSTS, refs.costs, EC.MONTHLY, EC.CATEGORY, excelStr(cat.label))}`;
    ws.formula(r, 1, fstr, cat.amount, F.money);
    r++;
  }
  r++;

  // Budgets
  if (s.budgets.length) {
    ws.string(r, 0, "Budgets (pro Monat)", F.h2);
    r++;
    ws.headers(r, 0, ["Kategorie", "Budget", "Ausgegeben", "Rest (− = überschritten)", "Anteil"], F.header);
    r++;
    for (const b of s.budgets) {
      ws.string(r, 0, b.category);
      ws.number(r, 1, b.budget, F.money);
      ws.formula(r, 2, `=${sumifs(SHEET_COSTS, refs.costs, EC.MONTHLY, EC.CATEGORY, a1(r, 0))}`, b.spent, F.money);
      ws.formula(r, 3, `=${a1(r, 1)}-${a1(r, 2)}`, b.remaining, F.money);
      ws.formula(r, 4, `=IF(${a1(r, 1)}>0,${a1(r, 2)}/${a1(r, 1)},0)`, b.ratio, F.pct);
      r++;
    }
    r++;
  }

  // Debts by owner / provider
  ws.string(r, 0, "Restschulden nach Zuordnung", F.h2);
  ws.string(r, 3, "Restschulden nach Anbieter", F.h2);
  const start = r + 1;
  s.debtByOwner.forEach((a, i) => {
    const rr = start + i;
    ws.string(rr, 0, a.label);
    ws.formula(rr, 1, `=${sumifs(SHEET_DEBTS, refs.debts, DC.REMAINING, DC.OWNER, a1(rr, 0))}`, a.amount, F.money);
  });
  s.debtByProvider.forEach((a, i) => {
    const rr = start + i;
    ws.string(rr, 3, a.label);
    ws.formula(rr, 4, `=${sumifs(SHEET_DEBTS, refs.debts, DC.REMAINING, DC.PROVIDER, a1(rr, 3))}`, a.amount, F.money);
  });
  if (!s.debtByProvider.length) ws.string(start, 3, "keine", F.muted);
  r = start + Math.max(s.debtByOwner.length, s.debtByProvider.length) + 1;

  if (s.warnings.length) {
    ws.string(r, 0, "Hinweise", F.h2);
    s.warnings.forEach((w, i) => ws.string(r + 1 + i, 0, `⚠ ${w}`, F.warn));
  }
  ws.freeze = [OV_HEADER + 1, 1];
  ws.setWidths([32, 15, 10, 22, 15, 21, 15, 17, 15, 15, 17, 15, 13, 12]);
  ws.tabColor = ACCENT;
  return ws;
}

// ---------- owner sheets (persons + Gemeinsam) ----------

function entrySection(ws: Worksheet, at: { r: number }, title: string, entries: Entry[], s: Summary): [number, number] {
  ws.string(at.r, 0, title, F.h2);
  at.r++;
  ws.headers(at.r, 0, ["Bezeichnung", "Kategorie", "Betrag", "Intervall", "Start", "Ende", "Monatlich", "Notiz"], F.header);
  at.r++;
  const first = at.r;
  let total = 0;
  for (const e of entries) {
    const m = s.entryMonthly[e.id] ?? 0;
    total += m;
    const r = at.r;
    ws.string(r, 0, e.name);
    ws.string(r, 1, e.category ?? "");
    ws.number(r, 2, e.amount, F.money);
    ws.string(r, 3, INTERVAL_LABEL[e.interval]);
    ws.date(r, 4, e.startDate, F.date);
    ws.date(r, 5, e.endDate, F.date);
    if (isActiveInMonth(e, s.refYear, s.refMonth)) {
      ws.formula(r, 6, `=${a1(r, 2)}*${FACTOR_EXPR[e.interval]}`, m, F.money);
      ws.string(r, 7, e.note ?? "");
    } else {
      ws.number(r, 6, 0, F.money);
      ws.string(r, 7, e.interval === "once" ? "anderer Monat" : "im Stichmonat nicht aktiv", F.muted);
    }
    at.r++;
  }
  if (!entries.length) {
    ws.string(at.r, 0, "keine Einträge", F.muted);
    at.r++;
  }
  ws.string(at.r, 0, "Summe", F.bold);
  const t = round2(total);
  ws.formula(at.r, 6, `=${sumOf(6, first, at.r)}`, t, F.moneyB);
  const sumRow = at.r;
  at.r += 2;
  return [sumRow, t];
}

function debtSection(ws: Worksheet, at: { r: number }, debts: DebtSummary[]): [number, number, number] {
  ws.string(at.r, 0, "Kredite & Raten", F.h2);
  at.r++;
  ws.headers(at.r, 0, ["Bezeichnung", "Anbieter", "Art", "Rate im Stichmonat", "Restschuld", "Offen inkl. Zinsen", "Offene Raten", "Nächste Fälligkeit", "Enddatum"], F.header);
  at.r++;
  const first = at.r;
  for (const d of debts) {
    const r = at.r;
    ws.string(r, 0, d.name);
    ws.string(r, 1, d.provider);
    ws.string(r, 2, d.kindLabel);
    ws.number(r, 3, d.refMonthPayment, F.money);
    ws.number(r, 4, d.plan.remaining, F.money);
    ws.number(r, 5, d.plan.remainingPayable, F.money);
    ws.number(r, 6, d.plan.openCount);
    ws.date(r, 7, d.plan.nextDue, F.date);
    ws.date(r, 8, d.plan.endDate, F.date);
    at.r++;
  }
  if (!debts.length) {
    ws.string(at.r, 0, "keine Einträge", F.muted);
    at.r++;
  }
  ws.string(at.r, 0, "Summe", F.bold);
  const due = round2(sum(debts.map((d) => d.refMonthPayment)));
  const left = round2(sum(debts.map((d) => d.plan.remaining)));
  const leftPayable = round2(sum(debts.map((d) => d.plan.remainingPayable)));
  ws.formula(at.r, 3, `=${sumOf(3, first, at.r)}`, due, F.moneyB);
  ws.formula(at.r, 4, `=${sumOf(4, first, at.r)}`, left, F.moneyB);
  ws.formula(at.r, 5, `=${sumOf(5, first, at.r)}`, leftPayable, F.moneyB);
  const sumRow = at.r;
  at.r += 2;
  return [sumRow, due, left];
}

function savingsSection(ws: Worksheet, at: { r: number }, accounts: SavingsSummary[]): [number, number, number] {
  ws.string(at.r, 0, "Sparkonten", F.h2);
  at.r++;
  ws.headers(at.r, 0, ["Konto", "Stand heute", "Sparen im Stichmonat", "Sparziel", "Fortschritt", "Ziel erreicht am (voraussichtlich)"], F.header);
  at.r++;
  const first = at.r;
  for (const a of accounts) {
    const r = at.r;
    ws.string(r, 0, a.name);
    ws.number(r, 1, a.balanceNow, F.money);
    ws.number(r, 2, a.refMonthSaving, F.money);
    const g = a.goal;
    if (g) {
      ws.number(r, 3, g.target, F.money);
      ws.formula(r, 4, `=MIN(1,${a1(r, 1)}/${a1(r, 3)})`, g.progress, F.pct);
      if (g.reachedOn) ws.date(r, 5, g.reachedOn, F.date);
      else ws.string(r, 5, "mit dieser Rate nie", F.warn);
    }
    at.r++;
  }
  if (!accounts.length) {
    ws.string(at.r, 0, "keine Einträge", F.muted);
    at.r++;
  }
  ws.string(at.r, 0, "Summe", F.bold);
  const now = round2(sum(accounts.map((a) => a.balanceNow)));
  const saving = round2(sum(accounts.map((a) => a.refMonthSaving)));
  ws.formula(at.r, 1, `=${sumOf(1, first, at.r)}`, now, F.moneyB);
  ws.formula(at.r, 2, `=${sumOf(2, first, at.r)}`, saving, F.moneyB);
  const sumRow = at.r;
  at.r += 2;
  return [sumRow, saving, now];
}

function ownerSheet(p: Project, s: Summary, key: string, ownerNm: string, sheetName: string): Worksheet {
  const ws = new Worksheet(sheetName);
  ws.string(0, 0, `${ownerNm} – ${MONTHS_LONG[s.refMonth - 1]} ${s.refYear}`, F.title);
  const isJoint = key === JOINT;
  ws.string(
    1,
    0,
    isJoint
      ? "Alles, was über das Gemeinschaftskonto läuft, und wie es auf die Personen aufgeteilt wird."
      : "Eigene Einkommen, Kosten, Kredite & Raten, Sparkonten und der Anteil am Gemeinschaftskonto.",
    F.subtitle,
  );
  const at = { r: 3 };
  const own = (e: Entry) => ownerKey(p, e.owner) === key;
  const [incRow, inc] = entrySection(ws, at, "Einkommen", p.incomes.filter(own), s);
  const [costRow, cost] = entrySection(ws, at, "Kosten", p.costs.filter(own), s);
  const [debtRow, due, left] = debtSection(ws, at, s.debts.filter((d) => d.owner === key));
  const [savRow, saving, saved] = savingsSection(ws, at, s.savings.filter((a) => a.owner === key));
  let r = at.r;
  ws.string(r, 0, "Ergebnis (pro Monat)", F.h2);
  r++;
  const ov = (row: number, c: number) => `=${quote(SHEET_OVERVIEW)}!${abs(row, c)}`;
  if (isJoint) {
    const lines: [string, string, number][] = [
      ["Gemeinsame Kosten", `=${a1(costRow, 6)}`, cost],
      ["Gemeinsame Raten & Kredite", `=${a1(debtRow, 3)}`, due],
      ["Gemeinsames Sparen", `=${a1(savRow, 2)}`, saving],
      ["− Gemeinsames Einkommen", `=${a1(incRow, 6)}`, inc],
    ];
    const top = r;
    for (const [label, fs, v] of lines) {
      ws.string(r, 0, label);
      ws.formula(r, 1, fs, v, F.money);
      r++;
    }
    ws.string(r, 0, "Benötigt von den Personen", F.bold);
    ws.formula(r, 1, `=${a1(top, 1)}+${a1(top + 1, 1)}+${a1(top + 2, 1)}-${a1(top + 3, 1)}`, s.joint.net, F.moneyB);
    r += 2;
    ws.string(r, 0, "Aufteilung nach Einkommen", F.h2);
    r++;
    ws.headers(r, 0, ["Person", "Anteil", "Überweisung / Monat"], F.header);
    r++;
    const first = r;
    s.persons.forEach((ps, i) => {
      ws.string(r, 0, ps.name);
      ws.formula(r, 1, ov(OV_FIRST + i, 2), ps.share, F.pct);
      ws.formula(r, 2, ov(OV_FIRST + i, 3), ps.transfer, F.money);
      r++;
    });
    ws.string(r, 0, "Summe", F.bold);
    ws.formula(r, 1, `=${sumOf(1, first, r)}`, s.persons.length ? 1 : 0, F.pctB);
    ws.formula(r, 2, `=${sumOf(2, first, r)}`, round2(sum(s.persons.map((x) => x.transfer))), F.moneyB);
    r += 2;
    ws.string(r, 0, "Restschulden gemeinsam");
    ws.formula(r, 1, `=${a1(debtRow, 4)}`, left, F.money);
    ws.string(r + 1, 0, "Sparguthaben gemeinsam");
    ws.formula(r + 1, 1, `=${a1(savRow, 1)}`, saved, F.money);
  } else {
    const i = Math.max(
      s.persons.findIndex((x) => x.id === key),
      0,
    );
    const ps = s.persons[i];
    const o = OV_FIRST + i;
    const top = r;
    const lines: [string, string, number, Style][] = [
      ["Einkommen", `=${a1(incRow, 6)}`, inc, F.money],
      ["Anteil am Gemeinschaftskonto", ov(o, 2), ps.share, F.pct],
      ["− Überweisung aufs Gemeinschaftskonto", ov(o, 3), ps.transfer, F.money],
      ["− Vortrag aus Vormonaten", ov(o, 10), ps.carryOver, F.money],
      ["− Eigene Kosten", `=${a1(costRow, 6)}`, cost, F.money],
      ["− Eigene Raten & Kredite", `=${a1(debtRow, 3)}`, due, F.money],
      ["− Eigenes Sparen", `=${a1(savRow, 2)}`, saving, F.money],
    ];
    for (const [label, fs, v, st] of lines) {
      ws.string(r, 0, label);
      ws.formula(r, 1, fs, v, st);
      r++;
    }
    ws.string(r, 0, "Rest (− = fehlt)", F.bold);
    ws.formula(r, 1, `=${a1(top, 1)}-${a1(top + 2, 1)}-${a1(top + 3, 1)}-${a1(top + 4, 1)}-${a1(top + 5, 1)}-${a1(top + 6, 1)}`, ps.rest, F.moneyB);
    if (ps.rest < 0) ws.string(r, 2, `Es fehlen ${fixed(-ps.rest, 2)} € pro Monat`.replaceAll(".", ","), F.warn);
    r += 2;
    ws.string(r, 0, "Restschulden");
    ws.formula(r, 1, `=${a1(debtRow, 4)}`, left, F.money);
    ws.string(r + 1, 0, "Sparguthaben");
    ws.formula(r + 1, 1, `=${a1(savRow, 1)}`, saved, F.money);
  }
  ws.setWidths([34, 16, 14, 16, 13, 16, 14, 18, 14]);
  return ws;
}

// ---------- Monatsplan ----------

function planSheet(s: Summary, names: Names): Worksheet {
  const ws = new Worksheet(SHEET_PLAN);
  ws.string(0, 0, `Monatsplan ${s.planYear}`, F.title);
  ws.string(1, 0, "Tatsächliche Buchungen pro Monat laut Startdatum und Intervall (verschobene Raten im neuen Monat). Ausgaben = Kosten + Raten + Sparen.", F.subtitle);
  const hdr = 3;
  const cols = ["Zuordnung", "Art", "Bezeichnung", ...MONTHS, "Summe"];
  ws.headers(hdr, 0, cols, F.header);
  const kindLabel = (k: string) => (k === "income" ? "Einkommen" : k === "cost" ? "Kosten" : k === "saving" ? "Sparen" : "Rate");
  let r = hdr + 1;
  for (const row of s.planRows) {
    ws.string(r, 0, row.ownerName);
    ws.string(r, 1, kindLabel(row.kind));
    ws.string(r, 2, row.label);
    row.months.forEach((v, m) => {
      if (v !== 0) ws.number(r, 3 + m, v, F.money);
    });
    ws.formula(r, 15, `=SUM(${a1(r, 3)}:${a1(r, 14)})`, row.total, F.moneyBNoBorder);
    r++;
  }
  const t = { first: hdr + 1, lastExcl: Math.max(r, hdr + 2) };
  if (!s.planRows.length) r++;
  r++;
  ws.string(r, 0, "Summen pro Monat", F.h2);
  r++;
  ws.headers(r, 0, cols, F.header);
  r++;
  const critSum = (c: number, owner: string | null, kind: string) =>
    `SUMIFS(${range(t, SHEET_PLAN, c)},${range(t, SHEET_PLAN, 1)},${excelStr(kind)}${owner != null ? `,${range(t, SHEET_PLAN, 0)},${excelStr(owner)}` : ""})`;
  const value = (m: number, owner: string | null, kinds: string[]) =>
    round2(sum(s.planRows.filter((row) => (owner == null || row.ownerName === owner) && kinds.includes(row.kind)).map((row) => row.months[m])));
  const groups: [string, string | null][] = [...names.owners.map(([, nm]) => [nm, nm] as [string, string | null]), ["Haushalt", null]];
  const OUT = ["cost", "debt", "saving"];
  for (const [label, owner] of groups) {
    const [ri, re, rs] = [r, r + 1, r + 2];
    ws.string(ri, 0, label);
    ws.string(ri, 1, "Einnahmen");
    ws.string(re, 0, label);
    ws.string(re, 1, "Ausgaben");
    ws.string(rs, 0, label, F.bold);
    ws.string(rs, 1, "Saldo", F.bold);
    for (let m = 0; m < 12; m++) {
      const c = 3 + m;
      const vi = value(m, owner, ["income"]);
      const ve = value(m, owner, OUT);
      ws.formula(ri, c, `=${critSum(c, owner, "Einkommen")}`, vi, F.money);
      ws.formula(re, c, `=${critSum(c, owner, "Kosten")}+${critSum(c, owner, "Rate")}+${critSum(c, owner, "Sparen")}`, ve, F.money);
      ws.formula(rs, c, `=${a1(ri, c)}-${a1(re, c)}`, round2(vi - ve), F.moneyB);
    }
    for (const rr of [ri, re, rs]) {
      const v = sum(
        Array.from({ length: 12 }, (_, m) =>
          rr === ri ? value(m, owner, ["income"]) : rr === re ? value(m, owner, OUT) : value(m, owner, ["income"]) - value(m, owner, OUT),
        ),
      );
      ws.formula(rr, 15, `=SUM(${a1(rr, 3)}:${a1(rr, 14)})`, round2(v), F.moneyB);
    }
    r += 4;
  }
  ws.freeze = [hdr + 1, 3];
  ws.setWidths([16, 11, 30, ...Array(12).fill(11), 13]);
  return ws;
}

function expensesSheet(p: Project, s: Summary): Worksheet {
  const ws = new Worksheet(SHEET_EXPENSES);
  ws.string(0, 0, "Auslagen", F.title);
  ws.string(1, 0, "Wer hat was für wen bezahlt – offene Auslagen ergeben den Saldo unten.", F.subtitle);
  const hdr = 3;
  ws.headers(hdr, 0, ["Datum", "Wofür", "Bezahlt von", "Betrag", "Aufteilung", "Status", ...p.persons.map((x) => `Anteil ${x.name}`)], F.header);
  const list = [...p.expenses].sort((a, b) => cmpStr(b.date, a.date));
  let r = hdr + 1;
  for (const e of list) {
    ws.date(r, 0, e.date, F.date);
    ws.string(r, 1, e.description);
    ws.string(r, 2, ownerName(p, e.paidBy));
    ws.number(r, 3, e.amount, F.money);
    ws.string(r, 4, e.split === "income" ? "nach Einkommen" : e.split === "equal" ? "zu gleichen Teilen" : "individuell");
    if (e.settledOn) ws.string(r, 5, `ausgeglichen am ${dmy(e.settledOn)}`, F.muted);
    else ws.string(r, 5, "offen");
    weights(p, e).forEach(([, w], i) => ws.number(r, 6 + i, round2(w * e.amount), F.money));
    r++;
  }
  r += 2;
  ws.string(r, 0, "Offener Saldo", F.h2);
  r++;
  ws.headers(r, 0, ["Person", "Bezahlt", "Anteil", "Saldo"], F.header);
  r++;
  for (const b of s.ledger.balances) {
    ws.string(r, 0, b.name);
    ws.number(r, 1, b.paid, F.money);
    ws.number(r, 2, b.share, F.money);
    ws.formula(r, 3, `=${a1(r, 1)}-${a1(r, 2)}`, b.net, F.moneyB);
    r++;
  }
  r++;
  if (!s.ledger.transfers.length) ws.string(r, 0, "Alles ausgeglichen.", F.muted);
  for (const t of s.ledger.transfers) {
    ws.string(r, 0, `${t.fromName} → ${t.toName}`);
    ws.number(r, 1, t.amount, F.moneyB);
    r++;
  }
  ws.widths.set(0, 14);
  ws.widths.set(1, 28);
  ws.widths.set(4, 18);
  ws.widths.set(5, 24);
  return ws;
}

/** All worksheets of the export, in order. */
export function buildSheets(project: Project, today: IsoDate): Worksheet[] {
  const p = withDebits(project);
  const s = compute(p, today);
  const names = new Names(p);
  const [costsWs, costsT] = entriesSheet(SHEET_COSTS, p, s, p.costs, names);
  const [incomesWs, incomesT] = entriesSheet(SHEET_INCOMES, p, s, p.incomes, names);
  const [debtsWs, debtsT] = debtsSheet(p, s, names, today);
  const [savingsWs, savingsT] = savingsSheet(p, s, names, today);
  const refs = { costs: costsT, incomes: incomesT, debts: debtsT, savings: savingsT };
  const out = [overviewSheet(p, s, refs, today)];
  const joint = names.owners[names.owners.length - 1];
  out.push(ownerSheet(p, s, ...joint));
  for (const o of names.owners.slice(0, -1)) out.push(ownerSheet(p, s, ...o));
  out.push(costsWs, incomesWs, debtsWs, savingsWs);
  if (p.expenses.length) out.push(expensesSheet(p, s));
  out.push(planSheet(s, names));
  return out;
}

/** The plan as Excel file (.xlsx bytes). */
export const exportXlsx = (p: Project, today: IsoDate): Uint8Array => workbookBytes(buildSheets(p, today));
