import * as core from "@finanzbear/core";
import { describe, expect, it } from "vitest";
import * as native from "./native";
import { affordDebt, affordVerdict, newDebt, newSavings, rateOf, reservePlan } from "./planning";
import type { Project, Rule } from "./types";

// packages/core/test/fixtures/demo-full.json
const DEMO = {"version":1,"year":2026,"referenceMonth":"2026-11","persons":[{"id":"a","name":"Anna"},{"id":"b","name":"Ben"}],"incomes":[{"id":"i1","name":"Gehalt Anna","amount":3000,"interval":"monthly","startDate":"2025-01-01","owner":"a","category":"","note":""},{"id":"i2","name":"Gehalt Ben","amount":2200,"interval":"monthly","startDate":"2025-01-01","owner":"b","category":"","note":""}],"costs":[{"id":"miete","name":"Miete","amount":1300,"interval":"monthly","startDate":"2025-01-01","owner":"joint","category":"Wohnen","note":""},{"id":"strom","name":"Strom","amount":80,"interval":"monthly","startDate":"2025-01-15","owner":"joint","category":"Wohnen","note":""}],"debts":[{"id":"auto","name":"Autokredit","owner":"joint","provider":"Bank","kind":"loan","amount":9000,"interestRate":8.9,"rate":300,"count":0,"interval":"monthly","firstDueDate":"2026-01-15","note":""},{"id":"dispo","name":"Teurer Kredit","owner":"joint","provider":"Bank","kind":"loan","amount":4000,"interestRate":14.9,"rate":150,"count":0,"interval":"monthly","firstDueDate":"2026-01-20","note":""},{"id":"sofa","name":"Sofa","owner":"joint","provider":"Klarna","kind":"installments","amount":1200,"interestRate":0,"rate":100,"count":12,"interval":"monthly","firstDueDate":"2026-06-10","note":""}],"savings":[{"id":"s1","name":"Notgroschen","owner":"joint","balance":4000,"balanceDate":"2026-11-01","rate":200,"interval":"monthly","startDate":"2026-01-01","interestRate":2.5,"goalAmount":5790,"goalDate":"2027-06-30","note":"","transactions":{}},{"id":"s2","name":"Urlaub 2027","owner":"a","balance":600,"balanceDate":"2026-11-01","rate":100,"interval":"monthly","startDate":"2026-01-01","goalAmount":2000,"goalDate":"2027-07-01","note":"","transactions":{}}],"transfers":[],"budgets":[],"expenses":[{"id":"x1","date":"2026-11-18","amount":38,"paidBy":"a","description":"Pizza","split":"equal","shares":{}},{"id":"x2","date":"2026-11-12","amount":26,"paidBy":"a","description":"Kino","split":"equal","shares":{}},{"id":"x3","date":"2026-11-09","amount":12.6,"paidBy":"b","description":"Drogerie","split":"equal","shares":{}}],"matches":[],"fuelCards":[{"id":"c1","name":"Tankkarte Golf","provider":"HOYER","owner":"joint","limit":250,"debitDay":1,"defaultVehicle":"v1","note":""}],"vehicles":[{"id":"v1","name":"Golf","plate":"B-AB 123","fuel":"e10","note":""}],"fuelUps":[{"id":"f1","card":"c1","vehicle":"v1","date":"2026-11-19","time":"17:42","amount":71.15,"liters":42.1,"station":{"id":"","name":"Aral Hauptstraße","address":"Hauptstr. 1, 10115 Berlin","lat":52.53,"lng":13.39,"geo":2},"note":""},{"id":"f2","card":"c1","vehicle":"v1","date":"2026-11-05","time":"08:10","amount":93.05,"liters":53,"station":{"id":"","name":"Shell Ringstraße","address":"Ringstr. 5, 10117 Berlin","lat":52.51,"lng":13.4,"geo":2},"note":""}],"accounts":[{"id":"joint","bank":"Test","iban":"DE00","balance":1500,"balanceDate":"2026-11-20","statements":{"2026-09-01":"2026-11-20"}}],"bookings":[{"id":"bank:joint:m10","account":"joint","date":"2026-10-02","amount":-1300,"payee":"Hausverwaltung Manka GmbH","purpose":"Miete Oktober","source":"bank","counterIban":"DE02120300000000202051"},{"id":"bank:joint:dm10","account":"joint","date":"2026-10-12","amount":-64.3,"payee":"dm drogerie","purpose":"","source":"bank"},{"id":"bank:joint:a10","account":"joint","date":"2026-10-15","amount":-300,"payee":"Autobank","purpose":"Rate","source":"bank","matched":"debt:auto:2026-10-15"},{"id":"bank:joint:d10","account":"joint","date":"2026-10-20","amount":-150,"payee":"Kreditbank","purpose":"Rate","source":"bank","matched":"debt:dispo:2026-10-20"},{"id":"bank:joint:s10","account":"joint","date":"2026-10-10","amount":-100,"payee":"Klarna","purpose":"","source":"bank","matched":"debt:sofa:2026-10-10"}]};
const fixture = (): Project => core.projectToJson(core.parseProject(structuredClone(DEMO))) as unknown as Project;
const tx = (date: string, amount: number, payee: string, purpose = "") => ({ date, amount, payee, purpose });
const rule = (target: string, payee: string): Rule => ({ id: `r-${payee}`, target, account: "", payee, iban: "", purpose: "", tolerance: 0.3, createdBy: "" });

describe("native wrappers", () => {
  it("storeStatement takes the matches by position", () => {
    const txs = [tx("2026-11-01", -5, "Bäcker"), tx("2026-11-01", -5, "Bäcker"), tx("2026-11-02", -1300, "Hausverwaltung")];
    const p = native.storeStatement(fixture(), "joint", txs, [null, "cost:x:2026-11-01", "cost:miete:2026-11-01"]);
    const added = p.bookings.filter((b) => b.source === "csv");
    expect(added.map((b) => b.matched)).toEqual([null, "cost:x:2026-11-01", "cost:miete:2026-11-01"]);
    expect(p.accounts.find((a) => a.id === "joint")!.statements["2026-11-01"]).toBe("2026-11-02");
  });

  it("applyRuleTo assigns the given bookings", () => {
    const p = fixture();
    const r = native.applyRuleTo(p, rule("cost:miete", "Hausverwaltung Manka GmbH"), ["bank:joint:m10"]);
    expect(r.assigned).toBe(1);
    expect(r.project.bookings.find((b) => b.id === "bank:joint:m10")!.matched).toMatch(/^cost:miete:/);
  });

  it("ruleHits counts the bookings a rule describes", () => {
    const p = { ...fixture(), rules: [rule("cost:miete", "Hausverwaltung Manka GmbH"), rule("cost:x", "Niemand")] };
    expect(native.ruleHits(p)).toEqual({ "r-Hausverwaltung Manka GmbH": 1, "r-Niemand": 0 });
  });

  it("planOptions: fitting by amount/date or payee, the rest ±45 days", () => {
    const p = fixture();
    const o = native.planOptions(p, tx("2026-10-02", -1300, "Hausverwaltung Manka GmbH", "Miete Oktober"));
    expect(o.fitting.some((e) => e.entity === "miete" && e.due === "2026-10-01")).toBe(true);
    expect(o.fitting.every((e) => e.kind !== "income")).toBe(true);
    expect(o.other.some((e) => e.entity === "strom")).toBe(true);
    const dates = [...o.fitting].map((e) => e.date);
    expect(dates).toEqual([...dates].sort());
  });

  it("candidatesFor uses payees learned from earlier matches", () => {
    const p = fixture();
    const e = core.expected(core.parseProject(p), "2026-10-01", "2026-10-31").find((x) => x.entity === "strom")!;
    const b = { id: "x", account: "anna", date: "2026-10-20", amount: -230, payee: "Energie Süd", purpose: "", source: "bank" as const, matched: null, note: "" };
    expect(native.candidatesFor(p, e, [b])).toEqual([]);
    const learned = { ...p, matches: [{ id: "cost:strom:2026-09-15", txDate: "2026-09-15", amount: -80, payee: "Energie Süd", purpose: "", auto: false }] };
    expect(native.candidatesFor(learned, e, [b]).map((x) => x.id)).toEqual(["x"]);
    expect(native.widerFor(e, [{ ...b, account: "joint" }], [])).toHaveLength(1);
  });

  it("talerSetup: open payments with their candidate bookings", () => {
    const p = fixture();
    const open = p.bookings.filter((b) => !b.matched);
    const t = native.talerSetup(p, open);
    const miete = t.rows.find((r) => r.e.entity === "miete" && r.e.due === "2026-10-01")!;
    expect(miete.c.map((b) => b.id)).toEqual(["bank:joint:m10"]);
    expect(t.ask.some((x) => x.e.entity === "miete")).toBe(true);
    expect(t.sent.map((b) => b.id)).toContain("bank:joint:m10");
    expect(t.payments.every((e) => !p.bookings.some((b) => b.matched === `${e.kind}:${e.entity}:${e.due}`))).toBe(true);
    expect(native.talerSetup(p, [])).toEqual({ payments: [], rows: [], without: [], ask: [], sent: [] });
  });

  it("internal bookings and the uncategorized ones of a month", () => {
    const p = fixture();
    p.bookings.push({ id: "u", account: "joint", date: "2026-10-05", amount: -40, payee: "Umbuchung", purpose: "", source: "bank", category: "Umbuchung", matched: null, note: "" });
    expect(native.internalIds(p)).toEqual(["u"]);
    expect(native.internalIds(p, ["bank:joint:m10"])).toEqual([]);
    expect(native.uncategorized(p, "2026-10").map((b) => b.id)).toEqual(["bank:joint:m10", "bank:joint:dm10"]);
  });

  it("payeeGroups groups open bookings by payee", () => {
    const p = fixture();
    p.bookings.push({ ...p.bookings[1], id: "dm2", date: "2026-10-28" });
    const g = native.payeeGroups(p, "2026-01-01");
    expect(g[0].ids).toEqual(["bank:joint:dm10", "dm2"]);
    expect(g[0].incoming).toBe(false);
  });

  it("labels", () => {
    expect(native.intervalLabels().find((i) => i.value === "quarterly")?.label).toBe("quartalsweise");
    expect(native.debtKinds().map((k) => k.label)).toContain("Ratenzahlung");
    expect(native.accountKinds()[0]).toEqual({ value: "giro", label: "Girokonto" });
  });

  it("contract extraction", () => {
    const d = newDebt(fixture(), "joint", "2026-11-22");
    const rows = native.contractSuggestions("debt", d, { rate: 120, mandateRef: "M-1" });
    expect(rows.map((r) => r.key)).toEqual(["rate", "contract.mandateRef"]);
    const out = native.applyContract("debt", d, { rate: 120, mandateRef: "M-1" }, ["rate"], "7") as typeof d;
    expect(out.rate).toBe(120);
    expect(out.contract).toEqual({ sourceDoc: "7" });
  });
});

describe("planning", () => {
  it("defaults of new debts and savings", () => {
    const p = fixture();
    expect(newDebt(p, null, "2026-11-22")).toMatchObject({ owner: "a", provider: "PayPal", kind: "installments", count: 3, firstDueDate: "2026-12-22" });
    expect(newSavings(p, "joint", "2026-11-22")).toMatchObject({ owner: "joint", startDate: "2026-12-01", balanceDate: "2026-11-22" });
    expect(newSavings(p, "joint", "2026-12-01").startDate).toBe("2026-12-01");
    expect(newSavings(p, "joint", "2026-12-02").startDate).toBe("2027-01-01");
  });

  it("rateOf", () => {
    expect(rateOf(600, 6, 0)).toBe(100);
    expect(rateOf(10000, 48, 5)).toBe(230.29);
    expect(rateOf(500, 0, 5)).toBe(500);
  });

  it("afford: debt and verdict", () => {
    const p = fixture();
    const input = { name: " TV ", amount: 1200, count: 6, interest: 0, first: "2026-12-15", owner: "joint", id: "tv" };
    const debt = affordDebt(p, input, "2026-11-22")!;
    expect(debt).toMatchObject({ id: "tv", name: "TV", kind: "installments", rate: 200, purchaseDate: "2026-11-22" });
    expect(affordDebt(p, { ...input, amount: null })).toBeNull();
    expect(affordDebt(p, { ...input, count: 1 }, "2026-11-22")).toMatchObject({ kind: "once", rate: 0 });
    const r = native.afford(p, input, "2026-11-22")!;
    expect(r.debt).toEqual(debt);
    const base = core.projection(core.parseProject(p), "2026-11-22", 24);
    const withIt = core.projection(core.parseProject({ ...p, debts: [...p.debts, debt] }), "2026-11-22", 24);
    expect(r.verdict).toEqual(JSON.parse(JSON.stringify(affordVerdict(base, withIt, debt))));
    expect(r.verdict.monthly).toBe(200);
    expect(r.verdict.restAfter).toBe(Math.min(...withIt.months.slice(0, 7).map((m) => m.rest)));
  });

  it("forecast comparison", () => {
    const p = fixture();
    const plan = core.projection(core.parseProject(p), "2026-11-22", 24);
    const base = core.projection(core.parseProject({ ...p, debts: [] }), "2026-11-22", 24);
    const s = native.forecastStats(plan, base);
    expect(s.restDelta).toBeLessThan(0);
    expect(s.interestDelta).toBeLessThan(0);
    expect(s.firstDiff).toBe(0);
    expect(s.hasDebt).toBe(true);
    const alone = native.forecastStats(plan, null);
    expect([alone.restDelta, alone.freeDelta, alone.firstDiff]).toEqual([null, null, null]);
    expect(alone.restAvg).toBeCloseTo(plan.months.reduce((a, m) => a + m.rest, 0) / 24);
  });

  it("reserve for rare payments", () => {
    const p = fixture();
    p.costs.push({ ...p.costs[0], id: "kfz", name: "Kfz-Versicherung", amount: 600, interval: "yearly", startDate: "2026-03-01" });
    p.costs.push({ ...p.costs[0], id: "gez", name: "Rundfunk", amount: 55.08, interval: "quarterly", startDate: "2026-01-15" });
    p.savings.push({ ...p.savings[0], id: "rl", name: "Rücklage" });
    const r = reservePlan(p, { savings: [{ id: "rl", balanceNow: 300 }] }, [], "2026-11-22");
    expect(r.items.map((i) => [i.id, i.next])).toEqual([
      ["gez", "2027-01-15"],
      ["kfz", "2027-03-01"],
    ]);
    expect(r.monthly).toBe(Math.ceil(600 / 12 + 55.08 / 3));
    expect(r.suggestedRate).toBe(70);
    expect(r.reserve).toEqual({ id: "rl", name: "Rücklage" });
    expect(r.reserveBalance).toBe(300);
    const gone = (Date.parse("2026-11-22") - Date.parse("2026-03-01")) / (Date.parse("2027-03-01") - Date.parse("2026-03-01"));
    expect(r.needed).toBe(Math.round(600 * gone + 55.08 * ((Date.parse("2026-11-22") - Date.parse("2026-10-15")) / (Date.parse("2027-01-15") - Date.parse("2026-10-15")))));
    const viaNative = native.reserve(p, { savings: [{ id: "rl", balanceNow: 300 }] }, "2026-11-22");
    expect(viaNative.items).toEqual(r.items);
  });
});

describe("learnFromMerchant (Apple Pay)", () => {
  const once = (id: string, name: string, category: string, owner: string, startDate: string) => ({ id, name, amount: 10, interval: "once" as const, startDate, owner, category, note: "" });

  it("takes category, owner and name of the newest earlier cost of the merchant", () => {
    const p = fixture();
    p.costs.push(once("r1", "REWE", "Lebensmittel", "b", "2026-10-01"), once("r2", "Rewe Markt GmbH", "Einkauf", "a", "2026-11-01"));
    expect(native.learnFromMerchant(p, "REWE Markt GmbH", "a")).toEqual({ category: "Einkauf", owner: "a", name: "Rewe Markt GmbH", from: "cost:r2" });
    // Same key beats a prefix match even if older.
    expect(native.learnFromMerchant(p, "REWE", null)).toMatchObject({ category: "Lebensmittel", owner: "b", from: "cost:r1" });
  });

  it("learns from bank bookings: own category or the matched entry's", () => {
    const p = fixture();
    p.bookings.push({ id: "bk1", account: "joint", date: "2026-11-03", amount: -23.4, payee: "EDEKA SAGT DANKE 1234", purpose: "", source: "bank", matched: null, note: "", category: "Lebensmittel" });
    expect(native.learnFromMerchant(p, "Edeka", "b")).toEqual({ category: "Lebensmittel", owner: "b", name: "Edeka", from: "booking:bk1" });
    // Hausverwaltung booking matched to the rent: category "Wohnen", owner of the cost.
    p.bookings = p.bookings.map((b) => (b.id === "bank:joint:m10" ? { ...b, matched: "cost:miete:2026-10-01" } : b));
    expect(native.learnFromMerchant(p, "Hausverwaltung Manka", "a")).toMatchObject({ category: "Wohnen", owner: "joint", from: "booking:bank:joint:m10" });
  });

  it("unknown merchant: no category, owner = me, else the first person", () => {
    const p = fixture();
    expect(native.learnFromMerchant(p, "  Späti  ", "b")).toEqual({ category: "", owner: "b", name: "Späti", from: null });
    expect(native.learnFromMerchant(p, "Späti", null)).toMatchObject({ owner: "a" });
    expect(native.learnFromMerchant(p, "Späti", "gone")).toMatchObject({ owner: "a" });
    expect(native.learnFromMerchant({ ...p, persons: [] }, "", null)).toEqual({ category: "", owner: "joint", name: "", from: null });
  });
});

describe("linkDocument (inbox)", () => {
  it("adds the document to the chosen entry and keeps the others", () => {
    const p = fixture();
    const next = native.linkDocument(p, "cost", "miete", "42", { title: "Mietvertrag", added: "2026-11-24" });
    expect(next.costs.find((c) => c.id === "miete")!.documents).toEqual({ "42": { title: "Mietvertrag", added: "2026-11-24" } });
    expect(next.costs.find((c) => c.id === "strom")).toEqual(p.costs.find((c) => c.id === "strom"));
    const b = native.linkDocument(next, "booking", "bank:joint:dm10", "7", { title: "Bon" });
    expect(b.bookings.find((x) => x.id === "bank:joint:dm10")!.documents!["7"].title).toBe("Bon");
    expect(native.linkDocument(p, "debt", "nope", "1", { title: "x" })).toBe(p);
  });
});
