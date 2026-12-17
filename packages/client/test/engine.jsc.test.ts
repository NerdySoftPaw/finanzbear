// The engine bundle in Apple's JavaScriptCore (as on iPhone) gives the same results as Node.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as core from "@finanzbear/core";
import { exportXlsx } from "@finanzbear/core/xlsx";
import { describe, expect, it } from "vitest";

const JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc";
const here = import.meta.dirname;
const fixture = (f: string) => join(here, "../../core/test/fixtures", `${f}.json`);
const json = (v: unknown) => JSON.parse(JSON.stringify(v));

describe.skipIf(!existsSync(JSC))("engine in JavaScriptCore = Node", () => {
  const bundle = join(tmpdir(), "fbengine-test.js");
  execFileSync("node", ["build-engine.mjs", bundle], { cwd: join(here, ".."), stdio: "ignore" });

  for (const f of ["demo-basic", "demo-full", "demo-fuel"]) {
    it(f, () => {
      const script = join(tmpdir(), `fbengine-${f}.js`);
      writeFileSync(
        script,
        `load(${JSON.stringify(bundle)});
const p = JSON.parse(FB.call("core.parseProject", JSON.stringify([JSON.parse(read(${JSON.stringify(fixture(f))}))]))).value;
const out = {};
for (const [fn, args] of [["core.compute", [p, "2026-11-22"]], ["core.projection", [p, "2026-11-22", 24]], ["core.accountLedger", [p, "2026-10-01", "2026-11-30", "2026-11-22"]], ["core.insights", [p, "2026-11-22"]], ["core.upcoming", [p, "2026-11-22", 14]], ["xlsx.export", [p, "2026-11-22"]]]) out[fn] = JSON.parse(FB.call(fn, JSON.stringify(args)));
print(JSON.stringify(out));`,
      );
      const jsc = JSON.parse(execFileSync(JSC, [script], { encoding: "utf8", maxBuffer: 64 << 20 }));
      const p = core.parseProject(JSON.parse(readFileSync(fixture(f), "utf8")));
      expect(jsc["core.compute"].value).toEqual(json(core.compute(p, "2026-11-22")));
      expect(jsc["core.projection"].value).toEqual(json(core.projection(p, "2026-11-22", 24)));
      expect(jsc["core.accountLedger"].value).toEqual(json(core.accountLedger(p, "2026-10-01", "2026-11-30", "2026-11-22")));
      expect(jsc["core.insights"].value).toEqual(json(core.insights(p, "2026-11-22")));
      expect(jsc["core.upcoming"].value).toEqual(json(core.upcoming(p, "2026-11-22", 14)));
      expect(jsc["xlsx.export"].value.base64).toBe(Buffer.from(exportXlsx(p, "2026-11-22")).toString("base64"));
    });
  }
});

// The "native" module as the iOS app calls it: JSON arguments in, JSON results out.
describe.skipIf(!existsSync(JSC))("native module in JavaScriptCore", () => {
  const bundle = join(tmpdir(), "fbengine-native-test.js");
  execFileSync("node", ["build-engine.mjs", bundle], { cwd: join(here, ".."), stdio: "ignore" });

  it("every function answers like in Node", async () => {
    const native = await import("../src/native");
    const p = json(core.parseProject(JSON.parse(readFileSync(fixture("demo-full"), "utf8"))));
    p.costs.push({ ...p.costs[0], id: "kfz", name: "Kfz", amount: 600, interval: "yearly", startDate: "2026-03-01" });
    p.savings.push({ ...p.savings[0], id: "rl", name: "Rücklage" });
    p.rules = [{ id: "r1", target: "cost:miete", account: "", payee: "Hausverwaltung Manka GmbH", iban: "", purpose: "", tolerance: 0.3, createdBy: "" }];
    const expected = json(core.expected(core.parseProject(p), "2026-10-01", "2026-10-31")).find((e: { entity: string }) => e.entity === "miete");
    const txs = [{ date: "2026-11-01", amount: -5, payee: "Bäcker", purpose: "" }, { date: "2026-11-02", amount: -1300, payee: "Hausverwaltung", purpose: "" }];
    const summary = json(core.compute(core.parseProject(p), "2026-11-22"));
    const input = { name: "TV", amount: 1200, count: 6, interest: 3.9, first: "2026-12-15", owner: "joint", id: "tv" };
    const calls: [string, unknown[]][] = [
      ["storeStatement", [p, "joint", txs, [null, "cost:miete:2026-11-01"]]],
      ["applyRuleTo", [p, p.rules[0], ["bank:joint:m10"]]],
      ["planOptions", [p, { date: "2026-10-02", amount: -1300, payee: "Hausverwaltung Manka GmbH", purpose: "Miete" }]],
      ["candidatesFor", [p, expected, p.bookings]],
      ["widerFor", [expected, p.bookings, []]],
      ["openBookings", [p, null, null, null]],
      ["talerSetup", [p, p.bookings.filter((b: { matched?: string | null }) => !b.matched)]],
      ["internalIds", [p, null]],
      ["uncategorized", [p, "2026-10"]],
      ["payeeGroups", [p, "2026-01-01"]],
      ["ruleHits", [p]],
      ["rateOf", [10000, 48, 5]],
      ["afford", [p, input, "2026-11-22"]],
      ["reserve", [p, summary, "2026-11-22"]],
      ["reserve", [p, null, "2026-11-22"]],
      ["forecastStats", [json(core.projection(core.parseProject(p), "2026-11-22", 24)), json(core.projection(core.parseProject({ ...p, debts: [] }), "2026-11-22", 24))]],
      ["forecastStats", [json(core.projection(core.parseProject(p), "2026-11-22", 12)), null]],
      ["intervalLabels", []],
      ["debtKinds", []],
      ["accountKinds", []],
      ["contractSuggestions", ["cost", p.costs[0], { rate: 1350, interval: "monthly", contractNumber: "V-1" }]],
      ["applyContract", ["cost", p.costs[0], { rate: 1350, contractNumber: "V-1" }, ["amount", "contract.number"], "12"]],
      ["newDebt", [p, null, "2026-11-22"]],
      ["newSavings", [p, "joint", "2026-11-22"]],
      ["learnFromMerchant", [p, "Hausverwaltung Manka", "b"]],
      ["learnFromMerchant", [p, "Späti", null]],
      ["linkDocument", [p, "cost", "miete", "42", { title: "Mietvertrag", added: "2026-11-24" }]],
    ];
    const script = join(tmpdir(), "fbengine-native.js");
    writeFileSync(
      script,
      `load(${JSON.stringify(bundle)});
const out = [];
for (const [fn, args] of ${JSON.stringify(calls)}) out.push(JSON.parse(FB.call("native." + fn, JSON.stringify(args))));
print(JSON.stringify(out));`,
    );
    const jsc = JSON.parse(execFileSync(JSC, [script], { encoding: "utf8", maxBuffer: 64 << 20 }));
    const fns = native as unknown as Record<string, (...a: unknown[]) => unknown>;
    const res: Record<string, { ok: boolean; value: any }> = {};
    calls.forEach(([fn, args], i) => {
      const got = jsc[i];
      expect(got, fn).toMatchObject({ ok: true });
      const node = json(fns[fn](...json(args)) ?? null);
      if (fn === "newDebt" || fn === "newSavings") {
        expect(got.value.id).toMatch(/^[0-9a-f-]{36}$/);
        expect({ ...got.value, id: "" }, fn).toEqual({ ...node, id: "" });
      } else expect(got.value, fn).toEqual(node);
      res[fn] = got;
    });
    expect(res.applyRuleTo.value.assigned).toBe(1);
    expect(res.afford.value.debt.kind).toBe("loan");
    expect(res.talerSetup.value.rows.length).toBeGreaterThan(0);
    expect(jsc[calls.findIndex(([fn]) => fn === "reserve")].value).toEqual(res.reserve.value);
    expect(res.learnFromMerchant.value.owner).toBe("a"); // "Späti": nobody known → first person
    expect(res.linkDocument.value.costs.find((c: { id: string }) => c.id === "miete").documents["42"].title).toBe("Mietvertrag");
    expect(Object.keys(res.reserve.value)).toEqual(["items", "monthly", "needed", "reserve", "reserveBalance", "suggestedRate", "slower"]);
  });
});

// The "returns" module (Rücklastschrift) as the iOS app calls it.
describe.skipIf(!existsSync(JSC))("returns module in JavaScriptCore", () => {
  const bundle = join(tmpdir(), "fbengine-returns-test.js");
  execFileSync("node", ["build-engine.mjs", bundle], { cwd: join(here, ".."), stdio: "ignore" });

  it("detect, pair and undo answer like in Node", async () => {
    const returns = await import("../src/native-returns");
    const p = json(core.parseProject(JSON.parse(readFileSync(fixture("demo-full"), "utf8"))));
    const debt = p.debts[0];
    const due = core.buildPlan(core.parseProject(p).debts[0], "2026-11-22").payments.find((x) => x.originalDate >= "2026-10-01" && !p.bookings.some((b: { matched?: string | null }) => b.matched === `debt:${debt.id}:${x.originalDate}`))!.originalDate;
    const key = `debt:${debt.id}:${due}`;
    const base = { account: "joint", payee: "Kreditbank", source: "bank", note: "", counterIban: "DE89370400440532013000" };
    p.bookings.push({ ...base, id: "x-debit", date: due, amount: -100, purpose: "Rate", matched: key });
    p.bookings.push({ ...base, id: "x-return", date: due, amount: 100, purpose: "RUECKLASTSCHRIFT MD06", matched: null });
    const paired = returns.detect(p, "2026-11-22");
    expect(paired).not.toBeNull();
    const calls: [string, unknown[]][] = [
      ["detect", [p, "2026-11-22"]],
      ["detect", [paired, "2026-11-22"]],
      ["pair", [paired, "x-debit"]],
      ["pair", [paired, "x-return"]],
      ["undo", [paired, "x-return"]],
    ];
    const script = join(tmpdir(), "fbengine-returns.js");
    writeFileSync(
      script,
      `load(${JSON.stringify(bundle)});
const out = [];
for (const [fn, args] of ${JSON.stringify(calls)}) out.push(JSON.parse(FB.call("returns." + fn, JSON.stringify(args))));
print(JSON.stringify(out));`,
    );
    const jsc = JSON.parse(execFileSync(JSC, [script], { encoding: "utf8", maxBuffer: 64 << 20 }));
    const fns = returns as unknown as Record<string, (...a: unknown[]) => unknown>;
    calls.forEach(([fn, args], i) => {
      expect(jsc[i], fn).toMatchObject({ ok: true });
      expect(jsc[i].value, fn).toEqual(json(fns[fn](...json(args)) ?? null));
    });
    expect(jsc[1].value).toBeNull();
    expect(jsc[2].value).toMatchObject({ role: "returned", partner: "x-return", payments: [key] });
    expect(jsc[4].value.bookings.find((b: { id: string }) => b.id === "x-debit").matched).toBe(key);
  });
});
