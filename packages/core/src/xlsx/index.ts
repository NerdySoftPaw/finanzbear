// XLSX export. Sums and splits are written as Excel formulas (with the computed value
// as cached result), so the file keeps calculating when edited in Excel.
import { compute } from "../compute";
import { day, month, year, type IsoDate } from "../date";
import { withDebits } from "../fuel";
import { weights } from "../ledger";
import { getLang, setLang, type Lang } from "../i18n";
import { JOINT, monthlyFactor, ownerKey, personOf } from "../model";
import { cmpStr, round2, sortedKeys, sum } from "../num";
import { isActiveInMonth } from "../schedule";
import type { DebtKind, DebtSummary, Entry, Interval, Payment, PersonSummary, Project, SavingsSummary, SavingsTx, Summary } from "../types";
import { texts, type Texts } from "./messages";
import { a1, abs, workbookBytes, Worksheet, type Style } from "./writer";

/** Texts compute writes into the summary (always German there). */
const DE = texts("de");

/** Language-dependent parts of one export. */
interface Ctx {
  T: Texts;
  date: Style;
  dmy: (d: IsoDate) => string;
  /** Debt kind per summary (compute only keeps the German label). */
  kinds: Map<DebtSummary, DebtKind>;
}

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
  warn: { color: "C00000" },
  muted: { italic: true, color: "808080" },
} satisfies Record<string, Style>;

const pad = (n: number) => String(n).padStart(2, "0");
const dmyWith = (sep: string) => (d: IsoDate) => `${pad(day(d))}${sep}${pad(month(d))}${sep}${year(d)}`;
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
  constructor(
    p: Project,
    private readonly T: Texts,
  ) {
    const used = new Set([...Object.values(T.sheet), T.joint].map((s) => s.toLowerCase()));
    for (const person of p.persons) {
      let b = Array.from(person.name)
        .filter((c) => !"[]:*?/\\".includes(c))
        .join("")
        .trim();
      while (b.startsWith("'")) b = b.slice(1);
      while (b.endsWith("'")) b = b.slice(0, -1);
      b = Array.from(b).slice(0, 28).join("");
      const base = b === "" ? T.person : b;
      let name = base;
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
      used.add(name.toLowerCase());
      this.owners.push([person.id, person.name, name]);
    }
    this.owners.push([JOINT, T.joint, T.joint]);
  }
  /** Display name of an owner key (person name, else the joint name). */
  name(key: string): string {
    return this.owners.find(([k]) => k === key)?.[1] ?? this.T.joint;
  }
  /** Display name of an entry's owner field (person id or anything else = joint). */
  of(p: Project, owner: string): string {
    return personOf(p, owner)?.name ?? this.T.joint;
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

function entriesSheet(x: Ctx, name: string, p: Project, s: Summary, entries: Entry[], names: Names): [Worksheet, Table] {
  const { T } = x;
  const ws = new Worksheet(name);
  ws.headers(0, 0, T.entriesHeaders(s.refMonth, s.refYear), F.header);
  const sorted = entries
    .map((e) => ({ e, rank: names.rank(ownerKey(p, e.owner)), lower: e.name.toLowerCase() }))
    .sort((a, b) => a.rank - b.rank || cmpStr(a.lower, b.lower))
    .map((x) => x.e);
  let r = 1;
  for (const e of sorted) {
    const active = isActiveInMonth(e, s.refYear, s.refMonth);
    ws.string(r, 0, names.of(p, e.owner));
    ws.string(r, 1, e.name);
    ws.string(r, 2, e.category ?? "");
    ws.number(r, 3, e.amount, F.money);
    ws.string(r, 4, T.interval[e.interval]);
    ws.formula(r, 5, `=${FACTOR_EXPR[e.interval]}`, monthlyFactor(e.interval), { numFmt: "0.0000" });
    ws.date(r, 6, e.startDate, x.date);
    ws.date(r, 7, e.endDate, x.date);
    ws.number(r, 8, active ? 1 : 0);
    ws.formula(r, EC.MONTHLY, `=${a1(r, 3)}*${a1(r, 5)}*${a1(r, 8)}`, s.entryMonthly[e.id] ?? 0, F.money);
    ws.string(r, 10, e.note ?? "");
    r++;
  }
  const table = { first: 1, lastExcl: r };
  ws.string(r, 0, T.sum, F.bold);
  const total = sum(entries.filter((e) => e.id in s.entryMonthly).map((e) => s.entryMonthly[e.id]));
  ws.formula(r, EC.MONTHLY, `=${sumOf(EC.MONTHLY, 1, r)}`, round2(total), F.moneyB);
  if (r > 1) ws.autofilter = [0, 0, r - 1, 10];
  ws.freeze = [1, 2];
  ws.setWidths([16, 28, 16, 12, 14, 13, 12, 12, 12, 13, 30]);
  return [ws, table];
}

// Columns of the "Kredite & Raten" table.
const DC = { OWNER: 0, PROVIDER: 2, REF: 9, REMAINING: 11, OPEN_PAYABLE: 12, OPEN_COUNT: 13 };

function paymentStatus(T: Texts, x: Payment, today: IsoDate): string {
  const base = x.paid ? T.status.paid : x.date < today ? T.status.overdue : T.status.open;
  return x.extra ? `${base} · ${T.status.extra}` : x.shifted ? `${base} · ${T.status.shifted}` : base;
}

/** Provider as shown (compute's German fallback translated). */
const providerOf = (T: Texts, provider: string) => (provider === DE.other ? T.other : provider);

function debtsSheet(x: Ctx, p: Project, s: Summary, names: Names, today: IsoDate): [Worksheet, Table] {
  const { T } = x;
  const ws = new Worksheet(T.sheet.debts);
  ws.string(0, 0, T.debtsTitle, F.title);
  ws.string(1, 0, T.debtsNote(T.monthsLong[s.refMonth - 1], s.refYear), F.subtitle);
  const hdr = 3;
  ws.headers(hdr, 0, T.debtsHeaders, F.header);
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
      ws.string(r, 2, providerOf(T, ds.provider));
      ws.string(r, 3, T.debtKind[d.kind]);
      ws.date(r, 4, d.purchaseDate, x.date);
      ws.number(r, 5, d.amount, F.money);
      if (d.kind === "loan") ws.number(r, 6, d.interestRate);
      const rate = plan.payments[0]?.amount ?? 0;
      ws.number(r, 7, d.rate > 0 ? d.rate : rate, F.money);
      ws.string(r, 8, d.kind === "once" || d.kind === "later" ? T.intervalOnce : T.interval[d.interval]);
      ws.number(r, DC.REF, ds.refMonthPayment, F.money);
      ws.number(r, 10, plan.paidAmount, F.money);
      ws.number(r, DC.REMAINING, plan.remaining, F.money);
      ws.number(r, DC.OPEN_PAYABLE, plan.remainingPayable, F.money);
      ws.number(r, DC.OPEN_COUNT, plan.openCount);
      ws.date(r, 14, plan.nextDue, x.date);
      ws.date(r, 15, plan.endDate, x.date);
      ws.number(r, 16, plan.totalInterest, F.money);
      const note = d.note ?? "";
      ws.string(r, 17, plan.warning != null ? (note === "" ? plan.warning : `${note} – ${plan.warning}`) : note);
      r++;
    }
    ws.string(r, 0, `${T.sum} ${ownerNm}`, F.bold);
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
    ws.string(r, 0, T.noDebts, F.muted);
    r += 2;
  } else {
    ws.string(r, 0, T.total, F.bold);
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
    ws.string(r, 0, T.schedules, F.h2);
    r += 2;
  }
  for (const [d, ds] of pairs) {
    ws.string(r, 0, `${d.name} – ${providerOf(T, ds.provider)}, ${T.debtKind[d.kind]} (${names.name(ds.owner)})`, F.bold);
    r++;
    ws.headers(r, 0, T.scheduleHeaders, F.header);
    r++;
    for (const pay of ds.plan.payments) {
      ws.number(r, 0, pay.index);
      ws.date(r, 1, pay.originalDate, x.date);
      ws.date(r, 2, pay.date, x.date);
      ws.number(r, 3, pay.amount, F.money);
      ws.number(r, 4, pay.interest, F.money);
      ws.number(r, 5, pay.principal, F.money);
      ws.number(r, 6, pay.balanceAfter, F.money);
      const st = paymentStatus(T, pay, today);
      ws.string(r, 7, st, st.startsWith(T.status.overdue) ? F.warn : undefined);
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

function savingsSheet(x: Ctx, p: Project, s: Summary, names: Names, today: IsoDate): [Worksheet, Table] {
  const { T } = x;
  const ws = new Worksheet(T.sheet.savings);
  ws.string(0, 0, T.savingsTitle, F.title);
  ws.string(1, 0, T.savingsNote(x.dmy(today), T.monthsLong[s.refMonth - 1], s.refYear), F.subtitle);
  const hdr = 3;
  ws.headers(hdr, 0, T.savingsHeaders(s.planYear), F.header);
  const rows = p.savings
    .slice(0, s.savings.length)
    .map((acc, i) => [acc, s.savings[i]] as const)
    .map((y, i) => ({ y, i, rank: names.rank(y[1].owner) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((y) => y.y);
  let r = hdr + 1;
  for (const [acc, ss] of rows) {
    ws.string(r, 0, names.name(ss.owner));
    ws.string(r, 1, acc.name);
    ws.number(r, SC.NOW, ss.balanceNow, F.money);
    ws.date(r, 3, acc.balanceDate, x.date);
    ws.number(r, 4, acc.balance, F.money);
    if (acc.rate > 0) {
      ws.number(r, 5, acc.rate, F.money);
      ws.string(r, 6, T.interval[acc.interval]);
    }
    ws.number(r, SC.REF, ss.refMonthSaving, F.money);
    ws.number(r, SC.YEAR_END, ss.balanceYearEnd, F.money);
    const g = ss.goal;
    if (g) {
      ws.number(r, 9, g.target, F.money);
      ws.formula(r, 10, `=MIN(1,${a1(r, SC.NOW)}/${a1(r, 9)})`, g.progress, F.pct);
      ws.date(r, 11, g.goalDate, x.date);
      if (g.reachedOn) ws.date(r, 12, g.reachedOn, x.date);
      else ws.string(r, 12, T.neverAtThisRate, F.warn);
      if (g.neededPerMonth != null) ws.number(r, 13, g.neededPerMonth, { ...(g.onTrack === false ? F.warn : F.money), numFmt: "#,##0.00 €" });
    }
    if ((acc.interestRate ?? 0) > 0) ws.number(r, 14, acc.interestRate! / 100, F.pct);
    ws.string(r, 15, acc.note ?? "");
    r++;
  }
  const table = { first: hdr + 1, lastExcl: Math.max(r, hdr + 2) };
  if (!rows.length) {
    ws.string(r, 0, T.noSavings, F.muted);
    r++;
  }
  ws.string(r, 0, T.sum, F.bold);
  for (const [c, v] of [
    [SC.NOW, sum(s.savings.map((x) => x.balanceNow))],
    [SC.REF, s.totalSavings],
    [SC.YEAR_END, sum(s.savings.map((y) => y.balanceYearEnd))],
  ])
    ws.formula(r, c, `=${sumOf(c, hdr + 1, hdr + 1 + rows.length)}`, round2(v), F.moneyB);
  r += 3;

  const txs: [string, string, SavingsTx][] = p.savings.flatMap((acc) => sortedKeys(acc.transactions).map((k) => [names.of(p, acc.owner), acc.name, acc.transactions![k]] as [string, string, SavingsTx]));
  if (txs.length) {
    txs.sort((a, b) => cmpStr(b[2].date, a[2].date));
    ws.string(r, 0, T.savingsTx, F.h2);
    r++;
    ws.headers(r, 0, T.savingsTxHeaders, F.header);
    r++;
    for (const [owner, name, t] of txs) {
      ws.string(r, 0, owner);
      ws.string(r, 1, name);
      ws.date(r, 2, t.date, x.date);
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

function overviewSheet(x: Ctx, p: Project, s: Summary, refs: Refs, today: IsoDate): Worksheet {
  const { T } = x;
  const { overview: SHEET_OVERVIEW, costs: SHEET_COSTS, incomes: SHEET_INCOMES, debts: SHEET_DEBTS, savings: SHEET_SAVINGS } = T.sheet;
  const ws = new Worksheet(SHEET_OVERVIEW);
  const monthName = `${T.monthsLong[s.refMonth - 1]} ${s.refYear}`;
  ws.string(0, 0, T.overviewTitle, F.title);
  ws.string(1, 0, T.overviewSubtitle(monthName, x.dmy(today)), F.subtitle);
  ws.string(2, 0, T.overviewNote, F.subtitle);
  const n = p.persons.length;
  const sumRow = OV_FIRST + n;
  const jointH = sumRow + 2;
  const [jcRow, jdRow, jsRow, jiRow, netRow] = [jointH + 1, jointH + 2, jointH + 3, jointH + 4, jointH + 5];
  const jname = excelStr(T.joint);

  ws.headers(OV_HEADER, 0, T.overviewHeaders, F.header);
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
  ws.string(sumRow, 0, T.sumPersons, F.bold);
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
  ws.string(jointH, 0, T.jointAccountPerMonth, F.h2);
  ws.string(jcRow, 0, T.jointCosts);
  ws.formula(jcRow, 1, `=${sumifs(SHEET_COSTS, refs.costs, EC.MONTHLY, EC.OWNER, jname)}`, s.joint.costs, F.money);
  ws.string(jdRow, 0, T.jointDebts);
  ws.formula(jdRow, 1, `=${sumifs(SHEET_DEBTS, refs.debts, DC.REF, DC.OWNER, jname)}`, s.joint.debt, F.money);
  ws.string(jsRow, 0, T.jointSaving);
  ws.formula(jsRow, 1, `=${sumifs(SHEET_SAVINGS, refs.savings, SC.REF, SC.OWNER, jname)}`, s.joint.savings, F.money);
  ws.string(jiRow, 0, T.jointIncome);
  ws.formula(jiRow, 1, `=${sumifs(SHEET_INCOMES, refs.incomes, EC.MONTHLY, EC.OWNER, jname)}`, s.joint.income, F.money);
  ws.string(netRow, 0, T.neededFromPersons, F.bold);
  ws.formula(netRow, 1, `=${a1(jcRow, 1)}+${a1(jdRow, 1)}+${a1(jsRow, 1)}-${a1(jiRow, 1)}`, s.joint.net, F.moneyB);
  ws.string(netRow + 1, 0, T.jointDebtLeft);
  ws.formula(netRow + 1, 1, `=${sumifs(SHEET_DEBTS, refs.debts, DC.REMAINING, DC.OWNER, jname)}`, s.joint.debtRemaining, F.money);
  ws.string(netRow + 2, 0, T.jointSaved);
  ws.formula(netRow + 2, 1, `=${sumifs(SHEET_SAVINGS, refs.savings, SC.NOW, SC.OWNER, jname)}`, s.joint.savingsBalance, F.money);

  // Household
  let r = netRow + 4;
  ws.string(r, 0, T.household, F.h2);
  const [hi, hc, hd, hs, hb] = [r + 1, r + 2, r + 3, r + 4, r + 5];
  ws.string(hi, 0, T.totalIncome);
  ws.formula(hi, 1, `=SUM(${range(refs.incomes, SHEET_INCOMES, EC.MONTHLY)})`, s.totalIncome, F.money);
  ws.string(hc, 0, T.totalCosts);
  ws.formula(hc, 1, `=SUM(${range(refs.costs, SHEET_COSTS, EC.MONTHLY)})`, s.totalCosts, F.money);
  ws.string(hd, 0, T.totalDebts);
  // Restrict to rows with an owner name (excludes the "Summe …" rows).
  const namesCrit = (c: number) => [...p.persons.map((y) => y.name), T.joint].map((nm) => sumifs(SHEET_DEBTS, refs.debts, c, DC.OWNER, excelStr(nm))).join("+");
  ws.formula(hd, 1, `=${namesCrit(DC.REF)}`, s.totalDebt, F.money);
  ws.string(hs, 0, T.totalSaving);
  ws.formula(hs, 1, `=SUM(${range(refs.savings, SHEET_SAVINGS, SC.REF)})`, s.totalSavings, F.money);
  ws.string(hb, 0, T.balance, F.bold);
  ws.formula(hb, 1, `=${a1(hi, 1)}-${a1(hc, 1)}-${a1(hd, 1)}-${a1(hs, 1)}`, s.balance, F.moneyB);
  r = hb + 2;

  // Categories
  ws.string(r, 0, T.byCategory, F.h2);
  r++;
  for (const cat of s.categories) {
    // compute's own labels are German; the criteria must match the category column (raw data).
    ws.string(r, 0, cat.label === DE.debtsCategory ? T.debtsCategory : cat.label === DE.other ? T.other : cat.label);
    const fstr =
      cat.label === DE.debtsCategory
        ? `=${a1(hd, 1)}`
        : cat.label === DE.other
          ? `=${sumifs(SHEET_COSTS, refs.costs, EC.MONTHLY, EC.CATEGORY, excelStr(DE.other))}+${sumifs(SHEET_COSTS, refs.costs, EC.MONTHLY, EC.CATEGORY, '""')}`
          : `=${sumifs(SHEET_COSTS, refs.costs, EC.MONTHLY, EC.CATEGORY, excelStr(cat.label))}`;
    ws.formula(r, 1, fstr, cat.amount, F.money);
    r++;
  }
  r++;

  // Budgets
  if (s.budgets.length) {
    ws.string(r, 0, T.budgets, F.h2);
    r++;
    ws.headers(r, 0, T.budgetHeaders, F.header);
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
  ws.string(r, 0, T.debtByOwner, F.h2);
  ws.string(r, 3, T.debtByProvider, F.h2);
  const start = r + 1;
  // debtByOwner: persons in order, then the joint owner.
  s.debtByOwner.forEach((a, i) => {
    const rr = start + i;
    ws.string(rr, 0, i < p.persons.length ? a.label : T.joint);
    ws.formula(rr, 1, `=${sumifs(SHEET_DEBTS, refs.debts, DC.REMAINING, DC.OWNER, a1(rr, 0))}`, a.amount, F.money);
  });
  s.debtByProvider.forEach((a, i) => {
    const rr = start + i;
    ws.string(rr, 3, providerOf(T, a.label));
    ws.formula(rr, 4, `=${sumifs(SHEET_DEBTS, refs.debts, DC.REMAINING, DC.PROVIDER, a1(rr, 3))}`, a.amount, F.money);
  });
  if (!s.debtByProvider.length) ws.string(start, 3, T.none, F.muted);
  r = start + Math.max(s.debtByOwner.length, s.debtByProvider.length) + 1;

  if (s.warnings.length) {
    ws.string(r, 0, T.hints, F.h2);
    s.warnings.forEach((w, i) => ws.string(r + 1 + i, 0, `⚠ ${w}`, F.warn));
  }
  ws.freeze = [OV_HEADER + 1, 1];
  ws.setWidths([32, 15, 10, 22, 15, 21, 15, 17, 15, 15, 17, 15, 13, 12]);
  ws.tabColor = ACCENT;
  return ws;
}

// ---------- owner sheets (persons + Gemeinsam) ----------

function entrySection(x: Ctx, ws: Worksheet, at: { r: number }, title: string, entries: Entry[], s: Summary): [number, number] {
  const { T } = x;
  ws.string(at.r, 0, title, F.h2);
  at.r++;
  ws.headers(at.r, 0, T.entryHeaders, F.header);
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
    ws.string(r, 3, T.interval[e.interval]);
    ws.date(r, 4, e.startDate, x.date);
    ws.date(r, 5, e.endDate, x.date);
    if (isActiveInMonth(e, s.refYear, s.refMonth)) {
      ws.formula(r, 6, `=${a1(r, 2)}*${FACTOR_EXPR[e.interval]}`, m, F.money);
      ws.string(r, 7, e.note ?? "");
    } else {
      ws.number(r, 6, 0, F.money);
      ws.string(r, 7, e.interval === "once" ? T.otherMonth : T.inactive, F.muted);
    }
    at.r++;
  }
  if (!entries.length) {
    ws.string(at.r, 0, T.noEntries, F.muted);
    at.r++;
  }
  ws.string(at.r, 0, T.sum, F.bold);
  const t = round2(total);
  ws.formula(at.r, 6, `=${sumOf(6, first, at.r)}`, t, F.moneyB);
  const sumRow = at.r;
  at.r += 2;
  return [sumRow, t];
}

function debtSection(x: Ctx, ws: Worksheet, at: { r: number }, debts: DebtSummary[]): [number, number, number] {
  const { T } = x;
  ws.string(at.r, 0, T.debtsTitle, F.h2);
  at.r++;
  ws.headers(at.r, 0, T.debtSectionHeaders, F.header);
  at.r++;
  const first = at.r;
  for (const d of debts) {
    const r = at.r;
    ws.string(r, 0, d.name);
    ws.string(r, 1, providerOf(T, d.provider));
    const kind = x.kinds.get(d);
    ws.string(r, 2, kind ? T.debtKind[kind] : d.kindLabel);
    ws.number(r, 3, d.refMonthPayment, F.money);
    ws.number(r, 4, d.plan.remaining, F.money);
    ws.number(r, 5, d.plan.remainingPayable, F.money);
    ws.number(r, 6, d.plan.openCount);
    ws.date(r, 7, d.plan.nextDue, x.date);
    ws.date(r, 8, d.plan.endDate, x.date);
    at.r++;
  }
  if (!debts.length) {
    ws.string(at.r, 0, T.noEntries, F.muted);
    at.r++;
  }
  ws.string(at.r, 0, T.sum, F.bold);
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

function savingsSection(x: Ctx, ws: Worksheet, at: { r: number }, accounts: SavingsSummary[]): [number, number, number] {
  const { T } = x;
  ws.string(at.r, 0, T.savingsTitle, F.h2);
  at.r++;
  ws.headers(at.r, 0, T.savingsSectionHeaders, F.header);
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
      if (g.reachedOn) ws.date(r, 5, g.reachedOn, x.date);
      else ws.string(r, 5, T.neverAtThisRate, F.warn);
    }
    at.r++;
  }
  if (!accounts.length) {
    ws.string(at.r, 0, T.noEntries, F.muted);
    at.r++;
  }
  ws.string(at.r, 0, T.sum, F.bold);
  const now = round2(sum(accounts.map((a) => a.balanceNow)));
  const saving = round2(sum(accounts.map((a) => a.refMonthSaving)));
  ws.formula(at.r, 1, `=${sumOf(1, first, at.r)}`, now, F.moneyB);
  ws.formula(at.r, 2, `=${sumOf(2, first, at.r)}`, saving, F.moneyB);
  const sumRow = at.r;
  at.r += 2;
  return [sumRow, saving, now];
}

function ownerSheet(x: Ctx, p: Project, s: Summary, key: string, ownerNm: string, sheetName: string): Worksheet {
  const { T } = x;
  const ws = new Worksheet(sheetName);
  ws.string(0, 0, `${ownerNm} – ${T.monthsLong[s.refMonth - 1]} ${s.refYear}`, F.title);
  const isJoint = key === JOINT;
  ws.string(1, 0, isJoint ? T.jointNote : T.personNote, F.subtitle);
  const at = { r: 3 };
  const own = (e: Entry) => ownerKey(p, e.owner) === key;
  const [incRow, inc] = entrySection(x, ws, at, T.income, p.incomes.filter(own), s);
  const [costRow, cost] = entrySection(x, ws, at, T.costs, p.costs.filter(own), s);
  const [debtRow, due, left] = debtSection(x, ws, at, s.debts.filter((d) => d.owner === key));
  const [savRow, saving, saved] = savingsSection(x, ws, at, s.savings.filter((a) => a.owner === key));
  let r = at.r;
  ws.string(r, 0, T.result, F.h2);
  r++;
  const ov = (row: number, c: number) => `=${quote(T.sheet.overview)}!${abs(row, c)}`;
  if (isJoint) {
    const lines: [string, string, number][] = [
      [T.jointCosts, `=${a1(costRow, 6)}`, cost],
      [T.jointDebts, `=${a1(debtRow, 3)}`, due],
      [T.jointSaving, `=${a1(savRow, 2)}`, saving],
      [T.jointIncome, `=${a1(incRow, 6)}`, inc],
    ];
    const top = r;
    for (const [label, fs, v] of lines) {
      ws.string(r, 0, label);
      ws.formula(r, 1, fs, v, F.money);
      r++;
    }
    ws.string(r, 0, T.neededFromPersons, F.bold);
    ws.formula(r, 1, `=${a1(top, 1)}+${a1(top + 1, 1)}+${a1(top + 2, 1)}-${a1(top + 3, 1)}`, s.joint.net, F.moneyB);
    r += 2;
    ws.string(r, 0, T.splitByIncome, F.h2);
    r++;
    ws.headers(r, 0, T.splitHeaders, F.header);
    r++;
    const first = r;
    s.persons.forEach((ps, i) => {
      ws.string(r, 0, ps.name);
      ws.formula(r, 1, ov(OV_FIRST + i, 2), ps.share, F.pct);
      ws.formula(r, 2, ov(OV_FIRST + i, 3), ps.transfer, F.money);
      r++;
    });
    ws.string(r, 0, T.sum, F.bold);
    ws.formula(r, 1, `=${sumOf(1, first, r)}`, s.persons.length ? 1 : 0, F.pctB);
    ws.formula(r, 2, `=${sumOf(2, first, r)}`, round2(sum(s.persons.map((y) => y.transfer))), F.moneyB);
    r += 2;
    ws.string(r, 0, T.jointDebtLeft);
    ws.formula(r, 1, `=${a1(debtRow, 4)}`, left, F.money);
    ws.string(r + 1, 0, T.jointSaved);
    ws.formula(r + 1, 1, `=${a1(savRow, 1)}`, saved, F.money);
  } else {
    const i = Math.max(
      s.persons.findIndex((y) => y.id === key),
      0,
    );
    const ps = s.persons[i];
    const o = OV_FIRST + i;
    const top = r;
    const lines: [string, string, number, Style][] = [
      [T.income, `=${a1(incRow, 6)}`, inc, F.money],
      [T.shareOfJoint, ov(o, 2), ps.share, F.pct],
      [T.transferToJoint, ov(o, 3), ps.transfer, F.money],
      [T.carryOver, ov(o, 10), ps.carryOver, F.money],
      [T.ownCosts, `=${a1(costRow, 6)}`, cost, F.money],
      [T.ownDebts, `=${a1(debtRow, 3)}`, due, F.money],
      [T.ownSaving, `=${a1(savRow, 2)}`, saving, F.money],
    ];
    for (const [label, fs, v, st] of lines) {
      ws.string(r, 0, label);
      ws.formula(r, 1, fs, v, st);
      r++;
    }
    ws.string(r, 0, T.rest, F.bold);
    ws.formula(r, 1, `=${a1(top, 1)}-${a1(top + 2, 1)}-${a1(top + 3, 1)}-${a1(top + 4, 1)}-${a1(top + 5, 1)}-${a1(top + 6, 1)}`, ps.rest, F.moneyB);
    if (ps.rest < 0) ws.string(r, 2, T.missingPerMonth(-ps.rest), F.warn);
    r += 2;
    ws.string(r, 0, T.debtLeft);
    ws.formula(r, 1, `=${a1(debtRow, 4)}`, left, F.money);
    ws.string(r + 1, 0, T.saved);
    ws.formula(r + 1, 1, `=${a1(savRow, 1)}`, saved, F.money);
  }
  ws.setWidths([34, 16, 14, 16, 13, 16, 14, 18, 14]);
  return ws;
}

// ---------- Monatsplan ----------

function planSheet(x: Ctx, s: Summary, names: Names): Worksheet {
  const { T } = x;
  const SHEET_PLAN = T.sheet.plan;
  const ws = new Worksheet(SHEET_PLAN);
  ws.string(0, 0, T.planTitle(s.planYear), F.title);
  ws.string(1, 0, T.planNote, F.subtitle);
  const hdr = 3;
  const cols = [...T.planHeadersStart, T.label, ...T.months, T.sum];
  ws.headers(hdr, 0, cols, F.header);
  const kindLabel = (k: string) => (k === "income" ? T.kind.income : k === "cost" ? T.kind.cost : k === "saving" ? T.kind.saving : T.kind.debt);
  // compute appends a German " (Sparen)" to savings rows.
  const rowLabel = (label: string, kind: string) =>
    kind === "saving" && label.endsWith(DE.savingSuffix) ? `${label.slice(0, -DE.savingSuffix.length)}${T.savingSuffix}` : label;
  let r = hdr + 1;
  for (const row of s.planRows) {
    ws.string(r, 0, names.name(row.owner));
    ws.string(r, 1, kindLabel(row.kind));
    ws.string(r, 2, rowLabel(row.label, row.kind));
    row.months.forEach((v, m) => {
      if (v !== 0) ws.number(r, 3 + m, v, F.money);
    });
    ws.formula(r, 15, `=SUM(${a1(r, 3)}:${a1(r, 14)})`, row.total, F.moneyBNoBorder);
    r++;
  }
  const t = { first: hdr + 1, lastExcl: Math.max(r, hdr + 2) };
  if (!s.planRows.length) r++;
  r++;
  ws.string(r, 0, T.monthlySums, F.h2);
  r++;
  ws.headers(r, 0, cols, F.header);
  r++;
  const critSum = (c: number, owner: string | null, kind: string) =>
    `SUMIFS(${range(t, SHEET_PLAN, c)},${range(t, SHEET_PLAN, 1)},${excelStr(kind)}${owner != null ? `,${range(t, SHEET_PLAN, 0)},${excelStr(owner)}` : ""})`;
  const value = (m: number, owner: string | null, kinds: string[]) =>
    round2(sum(s.planRows.filter((row) => (owner == null || names.name(row.owner) === owner) && kinds.includes(row.kind)).map((row) => row.months[m])));
  const groups: [string, string | null][] = [...names.owners.map(([, nm]) => [nm, nm] as [string, string | null]), [T.householdGroup, null]];
  const OUT = ["cost", "debt", "saving"];
  for (const [label, owner] of groups) {
    const [ri, re, rs] = [r, r + 1, r + 2];
    ws.string(ri, 0, label);
    ws.string(ri, 1, T.inflows);
    ws.string(re, 0, label);
    ws.string(re, 1, T.outflows);
    ws.string(rs, 0, label, F.bold);
    ws.string(rs, 1, T.saldo, F.bold);
    for (let m = 0; m < 12; m++) {
      const c = 3 + m;
      const vi = value(m, owner, ["income"]);
      const ve = value(m, owner, OUT);
      ws.formula(ri, c, `=${critSum(c, owner, T.kind.income)}`, vi, F.money);
      ws.formula(re, c, `=${critSum(c, owner, T.kind.cost)}+${critSum(c, owner, T.kind.debt)}+${critSum(c, owner, T.kind.saving)}`, ve, F.money);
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

function expensesSheet(x: Ctx, p: Project, s: Summary, names: Names): Worksheet {
  const { T } = x;
  const ws = new Worksheet(T.sheet.expenses);
  ws.string(0, 0, T.expensesTitle, F.title);
  ws.string(1, 0, T.expensesNote, F.subtitle);
  const hdr = 3;
  ws.headers(hdr, 0, [...T.expensesHeaders, ...p.persons.map((y) => T.shareOf(y.name))], F.header);
  const list = [...p.expenses].sort((a, b) => cmpStr(b.date, a.date));
  let r = hdr + 1;
  for (const e of list) {
    ws.date(r, 0, e.date, x.date);
    ws.string(r, 1, e.description);
    ws.string(r, 2, names.of(p, e.paidBy));
    ws.number(r, 3, e.amount, F.money);
    ws.string(r, 4, e.split === "income" ? T.split.income : e.split === "equal" ? T.split.equal : T.split.custom);
    if (e.settledOn) ws.string(r, 5, T.settledOn(x.dmy(e.settledOn)), F.muted);
    else ws.string(r, 5, T.status.open);
    weights(p, e).forEach(([, w], i) => ws.number(r, 6 + i, round2(w * e.amount), F.money));
    r++;
  }
  r += 2;
  ws.string(r, 0, T.openBalance, F.h2);
  r++;
  ws.headers(r, 0, T.balanceHeaders, F.header);
  r++;
  for (const b of s.ledger.balances) {
    ws.string(r, 0, b.name);
    ws.number(r, 1, b.paid, F.money);
    ws.number(r, 2, b.share, F.money);
    ws.formula(r, 3, `=${a1(r, 1)}-${a1(r, 2)}`, b.net, F.moneyB);
    r++;
  }
  r++;
  if (!s.ledger.transfers.length) ws.string(r, 0, T.allSettled, F.muted);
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
export function buildSheets(project: Project, today: IsoDate, lang: Lang = getLang()): Worksheet[] {
  // Warnings and notes of the computation follow the device language: compute in `lang`.
  const prev = getLang();
  setLang(lang);
  let p: Project, s: Summary;
  try {
    p = withDebits(project);
    s = compute(p, today);
  } finally {
    setLang(prev);
  }
  const T = texts(lang);
  const x: Ctx = {
    T,
    date: { numFmt: T.dateFormat },
    dmy: dmyWith(lang === "en" ? "/" : "."),
    kinds: new Map(s.debts.map((ds, i) => [ds, p.debts[i].kind])),
  };
  const names = new Names(p, T);
  const [costsWs, costsT] = entriesSheet(x, T.sheet.costs, p, s, p.costs, names);
  const [incomesWs, incomesT] = entriesSheet(x, T.sheet.incomes, p, s, p.incomes, names);
  const [debtsWs, debtsT] = debtsSheet(x, p, s, names, today);
  const [savingsWs, savingsT] = savingsSheet(x, p, s, names, today);
  const refs = { costs: costsT, incomes: incomesT, debts: debtsT, savings: savingsT };
  const out = [overviewSheet(x, p, s, refs, today)];
  const joint = names.owners[names.owners.length - 1];
  out.push(ownerSheet(x, p, s, ...joint));
  for (const o of names.owners.slice(0, -1)) out.push(ownerSheet(x, p, s, ...o));
  out.push(costsWs, incomesWs, debtsWs, savingsWs);
  if (p.expenses.length) out.push(expensesSheet(x, p, s, names));
  out.push(planSheet(x, s, names));
  return out;
}

/** The plan as Excel file (.xlsx bytes), texts in `lang` (default: the device language). */
export const exportXlsx = (p: Project, today: IsoDate, lang: Lang = getLang()): Uint8Array => workbookBytes(buildSheets(p, today, lang));
