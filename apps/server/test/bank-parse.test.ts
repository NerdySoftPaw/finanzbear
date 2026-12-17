import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fnv, parseTransactions, pickBalance } from "../src/bank";

const fx = (f: string) => JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", f), "utf8"));

describe("bank parsing = Rust", () => {
  it("booking keys, amounts and texts match the Rust server (existing booking ids stay valid)", () => {
    // bank-tx.rust.json: output of the Rust parse_transactions for bank-tx.json.
    expect(parseTransactions(fx("bank-tx.json"))).toEqual(fx("bank-tx.rust.json"));
  });

  it("parses booked transactions", () => {
    const list = [
      { entry_reference: "A1", booking_date: "2026-10-02", transaction_amount: { amount: "1250.00", currency: "EUR" }, credit_debit_indicator: "DBIT", status: "BOOK", creditor: { name: "Hausverwaltung" }, remittance_information: ["Miete", "Oktober"] },
      { booking_date: "2026-10-03", transaction_amount: { amount: "3200", currency: "EUR" }, credit_debit_indicator: "CRDT", status: "BOOK", debtor: { name: "Arbeitgeber" }, debtor_account: { iban: "DE02 1203 0000 0000 2020 51" } },
      { booking_date: "2026-10-03", transaction_amount: { amount: "5", currency: "EUR" }, credit_debit_indicator: "DBIT", status: "PDNG" },
    ];
    const txs = parseTransactions(list);
    expect(txs.length).toBe(2);
    expect([txs[0].amount, txs[0].payee, txs[0].purpose]).toEqual([-1250, "Hausverwaltung", "Miete Oktober"]);
    expect([txs[1].amount, txs[1].payee, txs[1].counterIban]).toEqual([3200, "Arbeitgeber", "DE02120300000000202051"]);
    expect(parseTransactions(list)[1].key).toBe(txs[1].key);
    expect(fnv("A1")).toBe(txs[0].key);
  });

  it("prefers the booked balance", () => {
    expect(pickBalance([{ balance_type: "ITAV", balance_amount: { amount: "900.00" } }, { balance_type: "CLBD", balance_amount: { amount: "812.40" } }])).toBe(812.4);
    expect(pickBalance([])).toBeNull();
  });
});
