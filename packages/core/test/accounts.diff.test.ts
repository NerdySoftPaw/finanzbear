import { describe, expect, it } from "vitest";
import { forecast, ledger } from "../src/accounts";
import { parseProject } from "../src/sync";
import { diff, fixtures, json, oracle } from "./harness";

const o = oracle!;
const RANGES: [string, string, string][] = [
  ["2026-11-01", "2026-11-30", "2026-11-22"],
  ["2026-10-01", "2026-10-31", "2026-11-22"],
  ["2026-09-01", "2026-12-31", "2026-10-15"],
  ["2027-01-01", "2027-03-31", "2026-11-22"],
];

describe.skipIf(!oracle)("accounts ledger = Rust", () => {
  for (const { name, project } of fixtures())
    for (const [from, to, today] of RANGES)
      it(`${name} ${from}..${to} @ ${today}`, () => {
        const p = parseProject(json(project));
        const rust = JSON.parse(o.ledger(JSON.stringify(project), from, to, today) as string);
        expect(diff(json(ledger(p, from, to, today)), rust)).toBeNull();
      });
});

describe.skipIf(!oracle)("balance forecast = Rust", () => {
  for (const { name, project } of fixtures())
    for (const [today, days] of [["2026-11-22", 60], ["2026-10-05", 90], ["2027-01-10", 30]] as [string, number][])
      it(`${name} @ ${today} +${days}`, () => {
        const p = parseProject(json(project));
        const rust = JSON.parse(o.forecast(JSON.stringify(project), days, today) as string);
        expect(diff(json(forecast(p, today, days)), rust)).toBeNull();
      });
});
