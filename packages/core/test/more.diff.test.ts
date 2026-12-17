import { describe, expect, it } from "vitest";
import { actuals } from "../src/actuals";
import { projection } from "../src/projection";
import { expected } from "../src/reconcile";
import { parseProject } from "../src/sync";
import { diff, fixtures, json, oracle } from "./harness";

const o = oracle!;
const DAYS = ["2026-10-05", "2026-11-22", "2027-01-31"];

describe.skipIf(!oracle)("more = Rust", () => {
  for (const { name, project } of fixtures()) {
    const p = () => parseProject(json(project));
    for (const today of DAYS) {
      it(`actuals ${name} @ ${today}`, () => {
        for (const month of ["2026-09", "2026-10", "2026-11"]) {
          const rust = JSON.parse(o.actuals(JSON.stringify(project), month, today) as string);
          expect(diff(json(actuals(p(), Number(month.slice(0, 4)), Number(month.slice(5)), today)), rust)).toBeNull();
        }
      });
      it(`projection ${name} @ ${today}`, () => {
        for (const months of [12, 36]) {
          const rust = JSON.parse(o.projection(JSON.stringify(project), months, today) as string);
          expect(diff(json(projection(p(), today, months)), rust)).toBeNull();
        }
      });
    }
    it(`expected ${name}`, () => {
      const rust = JSON.parse(o.expected(JSON.stringify(project), "2026-09-01", "2027-03-31") as string);
      expect(diff(json(expected(p(), "2026-09-01", "2027-03-31")), rust)).toBeNull();
    });
  }
});
