import { describe, expect, it } from "vitest";
import { parseProject, suggestRule } from "@finanzbear/core";
import { applyStatement, germanIban, importStatementFile, parseStatementFile } from "./statement";

const FILES: Record<string, string> = {
  "statement.camt053.xml": `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
  <BkToCstmrStmt>
    <GrpHdr><MsgId>TEST</MsgId><CreDtTm>2026-12-04T08:00:00</CreDtTm></GrpHdr>
    <Stmt>
      <Id>1</Id>
      <Acct><Id><IBAN>DE89 3704 0044 0532 0130 00</IBAN></Id></Acct>
      <Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">1000.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-12-01</Dt></Dt></Bal>
      <Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">2056.10</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-12-04</Dt></Dt></Bal>
      <Ntry>
        <Amt Ccy="EUR">54.90</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><Dt>2026-12-02</Dt></BookgDt><ValDt><Dt>2026-12-02</Dt></ValDt>
        <NtryDtls><TxDtls>
          <RltdPties><Cdtr><Pty><Nm>REWE Markt GmbH</Nm></Pty></Cdtr></RltdPties>
          <RmtInf><Ustrd>Kartenzahlung</Ustrd><Ustrd>01.12.2026</Ustrd></RmtInf>
        </TxDtls></NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">1200.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><Dt>2026-12-03</Dt></BookgDt>
        <NtryDtls><TxDtls>
          <RltdPties><Dbtr><Pty><Nm>Arbeitgeber AG</Nm></Pty></Dbtr></RltdPties>
          <RmtInf><Ustrd>Gehalt Dezember</Ustrd></RmtInf>
        </TxDtls></NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">89.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><Dt>2026-12-04</Dt></BookgDt>
        <NtryDtls><TxDtls>
          <RltdPties><Cdtr><Nm>Stadtwerke</Nm></Cdtr></RltdPties>
          <RmtInf><Ustrd>Abschlag Strom</Ustrd></RmtInf>
        </TxDtls></NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">10.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts><Cd>PDNG</Cd></Sts>
        <BookgDt><Dt>2026-12-04</Dt></BookgDt>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>
`,
  "statement.sta": `:20:STARTUMSE
:25:12030000/1020304050
:28C:00001/001
:60F:C261201EUR1000,00
:61:2612021202DR54,90NMSCNONREF
:86:106?00KARTENZAHLUNG?20REWE Markt sagt danke?2101.12.2026?32REWE MARKT GMBH
:61:2612031203CR1200,00NMSCNONREF
:86:166?00GUTSCHRIFT?20Gehalt Dezember?32ARBEITGEBER AG
:62F:C261203EUR2145,10
-
`,
};
const fixture = (name: string) => FILES[name];
const TODAY = "2026-12-10";
const plan = (accounts: object[], bookings: object[] = []) =>
  parseProject({
    version: 1, year: 2026, referenceMonth: "2026-12",
    persons: [{ id: "anna", name: "Anna" }],
    incomes: [{ id: "gehalt", name: "Gehalt", amount: 1200, interval: "monthly", startDate: "2026-01-03", owner: "anna" }],
    costs: [], debts: [], savings: [], transfers: [], budgets: [], expenses: [], matches: [], fuelCards: [], vehicles: [], fuelUps: [], rules: [],
    accounts, bookings,
  } as never);
const acc = (id: string, iban: string, x: object = {}) => ({ id, name: "", bank: "", iban, balance: null, balanceDate: null, statements: {}, note: "", ...x });

describe("statement files", () => {
  it("derives German IBANs from BLZ and account number", () => {
    expect(germanIban("37040044", "532013000")).toBe("DE89370400440532013000");
    expect(germanIban("1234", "1")).toBeNull();
  });

  it("reads CAMT.053: IBAN, booked entries only, payee by direction, closing balance", () => {
    const [st] = parseStatementFile(fixture("statement.camt053.xml"));
    expect(st.format).toBe("camt");
    expect(st.iban).toBe("DE89370400440532013000");
    expect(st.txs).toEqual([
      { date: "2026-12-02", amount: -54.9, payee: "REWE Markt GmbH", purpose: "Kartenzahlung 01.12.2026" },
      { date: "2026-12-03", amount: 1200, payee: "Arbeitgeber AG", purpose: "Gehalt Dezember" },
      { date: "2026-12-04", amount: -89, payee: "Stadtwerke", purpose: "Abschlag Strom" },
    ]);
    expect(st.balance).toEqual({ amount: 2056.1, date: "2026-12-04" });
  });

  it("reads MT940 with BLZ/account number as German IBAN", () => {
    const [st] = parseStatementFile(fixture("statement.sta"));
    expect(st.format).toBe("mt940");
    expect(st.iban).toBe(germanIban("12030000", "1020304050"));
    expect(st.txs.map((t) => [t.date, t.amount, t.payee])).toEqual([
      ["2026-12-02", -54.9, "REWE MARKT GMBH"],
      ["2026-12-03", 1200, "ARBEITGEBER AG"],
    ]);
    expect(st.balance).toEqual({ amount: 2145.1, date: "2026-12-03" });
  });

  it("returns nothing for unknown content", () => {
    expect(parseStatementFile("hello world")).toEqual([]);
  });

  it("imports by IBAN, sets the balance, assigns, and never duplicates across formats", () => {
    // A rule learned earlier ("Arbeitgeber AG" → salary) assigns the new booking right away.
    const rule = suggestRule({ id: "x", account: "anna", date: "2026-11-03", amount: 1200, payee: "Arbeitgeber AG", purpose: "Gehalt November", source: "bank", matched: null, note: "" }, "income:gehalt", "r1", "test")!;
    const p = { ...plan([acc("anna", "DE89370400440532013000")]), rules: [rule] };
    const first = importStatementFile(p, fixture("statement.camt053.xml"), TODAY);
    expect(first.results).toEqual([{ account: "anna", accountName: "Girokonto Anna", format: "camt", added: 3, skipped: 0, balanceSet: true }]);
    const a = first.project.accounts.find((x) => x.id === "anna")!;
    expect([a.balance, a.balanceDate]).toEqual([2056.1, "2026-12-04"]);
    expect(a.statements).toEqual({ "2026-12-02": "2026-12-04" });
    // The salary is assigned to the planned income by the rule.
    expect(first.project.bookings.find((b) => b.amount === 1200)?.matched).toBe("income:gehalt:2026-12-03");

    // Same file again: nothing new.
    const again = importStatementFile(first.project, fixture("statement.camt053.xml"), TODAY);
    expect(again.results[0]).toMatchObject({ added: 0, skipped: 3 });
    expect(again.project.bookings).toHaveLength(3);

    // The same days as MT940 (other texts): still no duplicates, an older balance is kept.
    const sta = parseStatementFile(fixture("statement.sta"))[0];
    const mixed = applyStatement(again.project, "anna", sta, TODAY);
    expect([mixed.added, mixed.skipped, mixed.balanceSet]).toEqual([0, 2, false]);
    expect(mixed.project.accounts.find((x) => x.id === "anna")!.balance).toBe(2056.1);
  });

  it("reports statements of unknown accounts without changing the plan", () => {
    const p = plan([acc("anna", "DE02120300000000202051")]);
    const r = importStatementFile(p, fixture("statement.camt053.xml"), TODAY);
    expect(r.results).toEqual([{ account: null, accountName: "DE89370400440532013000", format: "camt", added: 0, skipped: 0, balanceSet: false }]);
    expect(r.project).toBe(p);
  });
});
