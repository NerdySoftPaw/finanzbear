import { describe, expect, it } from "vitest";
import { drifts, missingReceipts, monthHealth } from "../src/health";
import { suggestSplit } from "../src/split";
import { parseProject } from "../src/sync";
import { diff, fixtures, json, oracle } from "./harness";

const o = oracle!;
const DAYS = ["2026-10-05", "2026-11-22", "2027-01-31"];

describe.skipIf(!oracle)("health/split = Rust", () => {
  for (const { name, project } of fixtures()) {
    const p = () => parseProject(json(project));
    const pj = JSON.stringify(project);
    for (const today of DAYS) {
      it(`monthHealth ${name} @ ${today}`, () => {
        for (const month of ["2026-08", "2026-09", "2026-10", "2026-11"]) {
          const rust = JSON.parse(o.monthHealth(pj, month, today) as string);
          expect(diff(json(monthHealth(p(), Number(month.slice(0, 4)), Number(month.slice(5)), today)), rust)).toBeNull();
        }
      });
      it(`drifts + receipts ${name} @ ${today}`, () => {
        expect(diff(json(drifts(p(), today)), JSON.parse(o.drifts(pj, today) as string))).toBeNull();
        for (const min of [0, 20, 100])
          expect(diff(json(missingReceipts(p(), today, min)), JSON.parse(o.missingReceipts(pj, min, today) as string))).toBeNull();
      });
    }
    it(`suggestSplit ${name}`, () => {
      const q = p();
      // Every booking as is, plus unassigned copies of collective debits.
      const cases = [...q.bookings, ...q.bookings.filter((b) => (b.also ?? []).length).map((b) => ({ ...b, id: "x", matched: null, also: [] }))];
      let hits = 0;
      for (const b of cases.slice(0, 400)) {
        const rust = JSON.parse(o.suggestSplit(pj, JSON.stringify(b)) as string);
        hits += rust.length ? 1 : 0;
        expect(diff(json(suggestSplit(q, b)), rust)).toBeNull();
      }
      console.log(name, "split hits", hits);
    });
  }
});
