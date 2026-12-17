import { describe, expect, it } from "vitest";
import type { Expected } from "../types";
import type { Transaction } from "./csv";
import { reconcile, toBankMatch } from "./reconcile";

const exp = (p: Partial<Expected>): Expected => ({
  kind: "cost", entity: "x", name: "X", owner: "joint", account: "joint", due: "2026-10-01", date: "2026-10-01", amount: 10, recurring: true,
  names: [], mandateRef: "", creditorId: "", iban: "", ...p,
});
const tx = (date: string, amount: number, payee: string, purpose = ""): Transaction => ({ date, amount, payee, purpose });

const EXPECTED: Expected[] = [
  exp({ entity: "rent", name: "Miete", names: ["Miete"], amount: 1200, date: "2026-10-01", due: "2026-10-01" }),
  exp({ kind: "debt", entity: "car", name: "Autokredit", names: ["Musterbank", "Autokredit"], amount: 200, date: "2026-10-16", due: "2026-10-16", mandateRef: "AK-2026-0042" }),
  exp({ entity: "phone", name: "Handy", names: ["Vodafone", "Handy"], amount: 39.99, date: "2026-10-05", due: "2026-10-05" }),
  exp({ kind: "income", entity: "salary", name: "Gehalt Anna", names: ["Gehalt Anna"], amount: 3000, date: "2026-10-28", due: "2026-10-28" }),
  exp({ entity: "gym", name: "Fitness", names: ["McFit"], amount: 24.9, date: "2026-10-10", due: "2026-10-10" }),
  exp({ entity: "cash", name: "Bargeld", names: ["Bargeld"], amount: 50, date: "2026-10-12", due: "2026-10-12", recurring: false }),
];

const TXS = [
  tx("2026-10-01", -1200, "Hausverwaltung Meier GmbH", "Miete Oktober"),
  tx("2026-10-16", -200, "Musterbank AG", "Rate 11 Mandat AK-2026-0042"),
  tx("2026-10-06", -44.99, "Vodafone GmbH", "Kundennr 123"),
  tx("2026-10-27", 3000, "Firma XY AG", "Lohn/Gehalt 10/26"),
  tx("2026-10-12", -54.2, "REWE Markt", "Einkauf"),
  tx("2026-10-31", -5, "Bank", "Kontoführung"),
];

describe("reconcile", () => {
  const r = reconcile(TXS, EXPECTED, []);
  const by = (e: string) => r.matches.find((m) => m.expected.entity === e);

  it("matches sure payments by mandate, amount and date", () => {
    expect(by("car")).toMatchObject({ confidence: "sure", amountDiffers: false });
    expect(by("car")!.reasons).toContain("Mandat/Gläubiger-ID");
  });

  it("only suggests matches by amount and date without a name", () => {
    expect(by("rent")).toMatchObject({ confidence: "check" });
    expect(by("salary")).toMatchObject({ confidence: "check" });
  });

  it("flags a different amount", () => {
    expect(by("phone")).toMatchObject({ confidence: "check", amountDiffers: true });
  });

  it("lists missing payments and ignores shopping", () => {
    expect(r.missing.map((e) => e.entity)).toEqual(["gym"]);
    expect(r.matches.some((m) => m.tx.payee.startsWith("REWE"))).toBe(false);
  });

  it("learns confirmed payees and skips already matched payments", () => {
    const rent = toBankMatch(by("rent")!, false);
    expect(rent.id).toBe("cost:rent:2026-10-01");
    const nov = [exp({ entity: "rent", name: "Miete", names: ["Miete"], amount: 1200, date: "2026-11-02", due: "2026-11-01" })];
    const next = reconcile([tx("2026-11-02", -1200, "Hausverwaltung Meier GmbH", "Miete November")], nov, [rent]);
    expect(next.matches[0]).toMatchObject({ confidence: "sure" });
    expect(next.matches[0].reasons).toContain("bekannter Empfänger");
    const again = reconcile(TXS, EXPECTED, [rent]);
    expect(again.matches.some((m) => m.expected.entity === "rent")).toBe(false);
  });
});
