import { describe, expect, it } from "vitest";
import { analyze, decode, parseDate, parseNumber, transactions } from "./csv";
import { findRecurring, isDuplicate } from "./recurring";

// Synthetic exports following the column layouts of the banks (fake data).
const SPARKASSE = `"Auftragskonto";"Buchungstag";"Valutadatum";"Buchungstext";"Verwendungszweck";"Glaeubiger ID";"Mandatsreferenz";"Kundenreferenz (End-to-End)";"Sammlerreferenz";"Lastschrift Ursprungsbetrag";"Auslagenersatz Ruecklastschrift";"Beguenstigter/Zahlungspflichtiger";"Kontonummer/IBAN";"BIC (SWIFT-Code)";"Betrag";"Waehrung";"Info"
"DE00";"01.10.26";"01.10.26";"DAUERAUFTRAG";"Miete Oktober";"";"";"";"";"";"";"Hausverwaltung Meier GmbH";"DE11";"X";"-1200,00";"EUR";"Umsatz gebucht"
"DE00";"01.09.26";"01.09.26";"DAUERAUFTRAG";"Miete September";"";"";"";"";"";"";"Hausverwaltung Meier GmbH";"DE11";"X";"-1200,00";"EUR";"Umsatz gebucht"
"DE00";"01.08.26";"01.08.26";"DAUERAUFTRAG";"Miete August";"";"";"";"";"";"";"Hausverwaltung Meier GmbH";"DE11";"X";"-1200,00";"EUR";"Umsatz gebucht"
"DE00";"15.09.26";"15.09.26";"FOLGELASTSCHRIFT";"Netflix 1234";"";"";"";"";"";"";"Netflix International B.V.";"NL1";"X";"-13,99";"EUR";"Umsatz gebucht"
"DE00";"15.08.26";"15.08.26";"FOLGELASTSCHRIFT";"Netflix 1199";"";"";"";"";"";"";"Netflix International B.V.";"NL1";"X";"-13,99";"EUR";"Umsatz gebucht"
"DE00";"28.09.26";"28.09.26";"GEHALT";"Gehalt 09";"";"";"";"";"";"";"Firma XY AG";"DE2";"X";"3.000,00";"EUR";"Umsatz gebucht"
"DE00";"28.08.26";"28.08.26";"GEHALT";"Gehalt 08";"";"";"";"";"";"";"Firma XY AG";"DE2";"X";"3.000,00";"EUR";"Umsatz gebucht"
"DE00";"03.09.26";"03.09.26";"KARTENZAHLUNG";"REWE 4711";"";"";"";"";"";"";"REWE Markt GmbH";"DE3";"X";"-54,20";"EUR";"Umsatz gebucht"`;

const ING = `Umsatzanzeige;Datei erstellt am: 17.10.2026 10:00
;Letztes Update: aktuell

IBAN;DE00 0000
Kontoname;Girokonto
Bank;ING
Kunde;Anna Test
Zeitraum;01.08.2026 - 17.10.2026
Saldo;1.234,56;EUR

Sortierung;Datum absteigend

Buchung;Wertstellungsdatum;Auftraggeber/Empfänger;Buchungstext;Verwendungszweck;Saldo;Währung;Betrag;Währung
02.10.2026;02.10.2026;Klarna Bank AB;Lastschrift;Ratenkauf Rate 2/12 Ikea;1.234,56;EUR;-36,30;EUR
02.09.2026;02.09.2026;Klarna Bank AB;Lastschrift;Ratenkauf Rate 1/12 Ikea;1.270,86;EUR;-36,30;EUR
05.10.2026;05.10.2026;Vodafone GmbH;Lastschrift;Kundennr 123;1.200,00;EUR;-39,99;EUR
05.09.2026;05.09.2026;Vodafone GmbH;Lastschrift;Kundennr 123;1.239,99;EUR;-39,99;EUR`;

const DKB = `"Konto";"Girokonto DE00"
""
"Kontostand vom 17.10.2026:";"1.000,00 €"
""
"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"
"01.10.26";"01.10.26";"Gebucht";"Anna Test";"Allianz Versicherungs-AG";"Beitrag Q4";"Ausgang";"DE1";"-89,10";"";"";""
"01.07.26";"01.07.26";"Gebucht";"Anna Test";"Allianz Versicherungs-AG";"Beitrag Q3";"Ausgang";"DE1";"-89,10";"";"";""
"30.09.26";"30.09.26";"Gebucht";"Arbeitgeber GmbH";"Anna Test";"Lohn";"Eingang";"DE2";"2.500,00";"";"";""`;

const N26 = `"Booking Date","Value Date","Partner Name","Partner Iban",Type,"Payment Reference","Account Name","Amount (EUR)","Original Amount","Original Currency","Exchange Rate"
2026-10-03,2026-10-03,"Spotify AB",,"Debit Transfer","Premium","Main",-10.99,,,
2026-09-03,2026-09-03,"Spotify AB",,"Debit Transfer","Premium","Main",-10.99,,,
2026-08-03,2026-08-03,"Spotify AB",,"Debit Transfer","Premium","Main",-10.99,,,`;

const REVOLUT = `Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance
CARD_PAYMENT,Current,2026-10-10 12:00:00,2026-10-11 09:00:00,McFit,-24.90,0.00,EUR,COMPLETED,100.00
CARD_PAYMENT,Current,2026-09-10 12:00:00,2026-09-11 09:00:00,McFit,-24.90,0.00,EUR,COMPLETED,124.90`;

const PAYPAL = `"Datum","Uhrzeit","Zeitzone","Name","Typ","Status","Währung","Brutto","Gebühr","Netto","Absender E-Mail-Adresse"
"01.10.2026","10:00:00","CEST","Disney Plus","Abonnementzahlung","Abgeschlossen","EUR","-9,99","0,00","-9,99","x@y"
"01.09.2026","10:00:00","CEST","Disney Plus","Abonnementzahlung","Abgeschlossen","EUR","-9,99","0,00","-9,99","x@y"`;

const VOLKSBANK_OLD = `Buchungstag;Valuta;Auftraggeber/Zahlungsempfänger;Empfänger/Zahlungspflichtiger;Konto-Nr.;IBAN;BLZ;BIC;Vorgang/Verwendungszweck;Kundenreferenz;Währung;Umsatz;
15.10.2026;15.10.2026;Anna;Stadtwerke;;DE1;;;Abschlag Strom;;EUR;95,00;S
15.09.2026;15.09.2026;Anna;Stadtwerke;;DE1;;;Abschlag Strom;;EUR;95,00;S`;

function parse(csv: string) {
  const p = analyze(csv);
  expect(p).not.toBeNull();
  return { p: p!, txs: transactions(p!) };
}

describe("formats", () => {
  it("Sparkasse", () => {
    const { p, txs } = parse(SPARKASSE);
    expect(p.source).toBe("Sparkasse");
    expect(txs).toHaveLength(8);
    expect(txs[0]).toEqual({ date: "2026-10-01", amount: -1200, payee: "Hausverwaltung Meier GmbH", purpose: "Miete Oktober" });
    expect(txs.find((t) => t.amount > 0)!.amount).toBe(3000);
  });

  it("ING with preamble", () => {
    const { p, txs } = parse(ING);
    expect(p.source).toBe("ING");
    expect(txs).toHaveLength(4);
    expect(txs[0].amount).toBe(-36.3);
    expect(txs[0].payee).toBe("Klarna Bank AB");
  });

  it("DKB picks payee by direction", () => {
    const { p, txs } = parse(DKB);
    expect(p.source).toBe("DKB");
    expect(txs[0].payee).toBe("Allianz Versicherungs-AG");
    expect(txs[2].payee).toBe("Arbeitgeber GmbH");
    expect(txs[2].amount).toBe(2500);
  });

  it("N26, Revolut, PayPal", () => {
    expect(parse(N26).txs[0]).toMatchObject({ date: "2026-10-03", amount: -10.99, payee: "Spotify AB" });
    expect(parse(REVOLUT).txs[0]).toMatchObject({ date: "2026-10-10", amount: -24.9, payee: "McFit" });
    const pp = parse(PAYPAL);
    expect(pp.p.source).toBe("PayPal");
    expect(pp.txs[0]).toMatchObject({ amount: -9.99, payee: "Disney Plus" });
  });

  it("Volksbank S/H indicator", () => {
    const { txs } = parse(VOLKSBANK_OLD);
    expect(txs[0].amount).toBe(-95);
  });

  it("decodes Windows-1252", () => {
    const bytes = new Uint8Array([0x4d, 0xfc, 0x6e, 0x63, 0x68, 0x65, 0x6e]); // "München" in cp1252
    expect(decode(bytes.buffer)).toBe("München");
  });

  it("numbers and dates", () => {
    expect(parseNumber("1.234,56 €")).toBe(1234.56);
    expect(parseNumber("-1,234.56")).toBe(-1234.56);
    expect(parseNumber("−12,30")).toBe(-12.3);
    expect(parseDate("01.10.26")).toBe("2026-10-01");
    expect(parseDate("2026-10-11 09:00:00")).toBe("2026-10-11");
  });
});

describe("recurring", () => {
  it("finds rent, subscription and salary, ignores one-off shopping", () => {
    const s = findRecurring(parse(SPARKASSE).txs);
    const names = s.map((x) => `${x.kind}:${x.name}:${x.interval}`);
    expect(names).toContain("cost:Hausverwaltung Meier Gmbh:monthly");
    expect(names).toContain("cost:Netflix International B.v.:monthly");
    expect(names).toContain("income:Firma Xy Ag:monthly");
    expect(names.some((n) => n.includes("Rewe"))).toBe(false);
    const rent = s.find((x) => x.name.startsWith("Hausverwaltung"))!;
    expect(rent).toMatchObject({ amount: 1200, category: "Wohnen", lastDate: "2026-10-01", count: 3 });
    expect(s[0].name.startsWith("Firma") || s[0].name.startsWith("Hausverwaltung")).toBe(true); // biggest first
  });

  it("detects Klarna instalments and quarterly insurance", () => {
    const klarna = findRecurring(parse(ING).txs).find((x) => x.name.startsWith("Klarna"))!;
    expect(klarna).toMatchObject({ kind: "debt", provider: "Klarna", amount: 36.3, interval: "monthly" });
    const ins = findRecurring(parse(DKB).txs).find((x) => x.name.startsWith("Allianz"))!;
    expect(ins).toMatchObject({ kind: "cost", interval: "quarterly", category: "Versicherungen" });
  });
});

describe("duplicates", () => {
  it("recognises similar amounts with the same interval and similar names", () => {
    const s = findRecurring(parse(SPARKASSE).txs);
    const rent = s.find((x) => x.name.startsWith("Hausverwaltung"))!;
    const netflix = s.find((x) => x.name.startsWith("Netflix"))!;
    const entry = (name: string, amount: number) => ({
      id: name, name, amount, interval: "monthly" as const, startDate: "2026-01-01", endDate: null, owner: "joint", category: "", note: "",
    });
    const project = { version: 1, year: 2026, referenceMonth: "2026-10", persons: [], costs: [entry("Miete", 1250), entry("Netflix Abo", 17.99)], incomes: [], debts: [], savings: [], transfers: [], budgets: [], expenses: [], matches: [], fuelCards: [], vehicles: [], fuelUps: [], accounts: [], bookings: [], rules: [] };
    expect(isDuplicate(rent, project)).toBe(true); // 1.200 vs 1.250, monthly
    expect(isDuplicate(netflix, project)).toBe(true); // name
    expect(isDuplicate({ ...rent, amount: 600 }, project)).toBe(false);
  });
});
