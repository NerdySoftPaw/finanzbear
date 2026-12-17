import { describe, expect, it } from "vitest";
import { emergencyFund, netWorth, subscriptions } from "../src/overview";
import { monthReport } from "../src/report";
import { parseProject } from "../src/sync";
import { diff, fixtures, json, oracle } from "./harness";

const o = oracle!;
const DAYS = ["2026-10-05", "2026-11-22", "2027-01-31"];

describe.skipIf(!oracle)("report/overview = Rust", () => {
  for (const { name, project } of fixtures()) {
    const p = () => parseProject(json(project));
    const pj = JSON.stringify(project);
    for (const today of DAYS) {
      it(`monthReport ${name} @ ${today}`, () => {
        for (const month of ["2026-09", "2026-10", "2026-11", "2026-12"]) {
          const rust = JSON.parse(o.monthReport(pj, month, today) as string);
          expect(diff(json(monthReport(p(), Number(month.slice(0, 4)), Number(month.slice(5)), today)), rust)).toBeNull();
        }
      });
      it(`overview ${name} @ ${today}`, () => {
        expect(diff(json(emergencyFund(p(), today)), JSON.parse(o.emergencyFund(pj, today) as string))).toBeNull();
        expect(diff(json(subscriptions(p(), today)), JSON.parse(o.subscriptions(pj, today) as string))).toBeNull();
        for (const [back, ahead] of [[0, 0], [6, 12], [12, 0]])
          expect(diff(json(netWorth(p(), today, back, ahead)), JSON.parse(o.netWorth(pj, back, ahead, today) as string))).toBeNull();
      });
    }
  }
});
