import { describe, expect, it } from "vitest";
import { applySuggestions, hasContract, suggestions } from "./contract";
import type { Debt, Entry } from "./types";

const debt: Debt = {
  id: "d1", name: "Autokredit", owner: "joint", provider: "Bank", kind: "loan", amount: 10000, interestRate: 5, rate: 200, count: 0,
  interval: "monthly", firstDueDate: "2026-11-16", note: "", overrides: {},
};

const values = {
  name: "Darlehen", provider: "Musterbank AG", amount: 10000, rate: 210, interval: "monthly", interestRate: 5,
  fixedRateUntil: "2031-07-15", extraFreePercent: 5, noticeValue: null, noticeUnit: null, mandateRef: "AK-2026-0042",
  creditorId: "DE98ZZZ09999999999", summary: "5 % Sondertilgung frei.", iban: null, count: null, junk: "x", fees: "Unbekannt",
};

describe("contract extraction", () => {
  it("lists found values and preselects only changes", () => {
    const rows = suggestions("debt", debt, values);
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(byKey.amount.changed).toBe(false);
    const plain = (x: string) => x.replace(/\s/g, " ");
    expect(byKey.rate.changed).toBe(true);
    expect([plain(byKey.rate.current), plain(byKey.rate.next)]).toEqual(["200,00 €", "210,00 €"]);
    expect(byKey["contract.fixedRateUntil"].next).toBe("15.07.2031");
    expect(byKey["contract.notice"]).toBeUndefined();
    expect(rows.some((r) => r.key.includes("junk"))).toBe(false);
    expect(byKey["contract.fees"]).toBeUndefined();
  });

  it("applies the chosen values into entity and contract", () => {
    const out = applySuggestions("debt", debt, values, new Set(["provider", "contract.extraFreePercent", "contract.mandateRef"]), "42");
    expect(out.provider).toBe("Musterbank AG");
    expect(out.rate).toBe(200);
    expect(out.name).toBe("Autokredit");
    expect(out.contract).toEqual({ extraFreePercent: 5, mandateRef: "AK-2026-0042", sourceDoc: "42" });
    expect(hasContract(out.contract)).toBe(true);
  });

  it("maps costs: rate wins over amount, notice with unit", () => {
    const cost: Entry = { id: "c", name: "", amount: 0, interval: "monthly", startDate: "2026-01-01", owner: "joint", category: "", note: "" };
    const v = { name: "Handyvertrag", rate: 39.99, amount: 500, noticeValue: 3, noticeUnit: "months", interval: "monthly" };
    const out = applySuggestions("cost", cost, v, new Set(suggestions("cost", cost, v).map((r) => r.key)), "7");
    expect(out).toMatchObject({ name: "Handyvertrag", amount: 39.99, contract: { noticeValue: 3, noticeUnit: "months" } });
  });
});
