import { describe, expect, it } from "vitest";
import { compute } from "../src/compute";
import { buildPlan } from "../src/debt";
import { parseProject } from "../src/sync";
import { diff, fixtures, germanAmounts, json, oracle } from "./harness";

const o = oracle!;
const DAYS = ["2026-01-15", "2026-10-31", "2026-11-22", "2027-02-28", "2028-06-01"];

describe.skipIf(!oracle)("compute = Rust", () => {
  for (const { name, project } of fixtures())
    for (const today of DAYS)
      it(`${name} @ ${today}`, () => {
        const p = parseProject(json(project));
        const rust = JSON.parse(o.compute(JSON.stringify(project), today) as string);
        expect(diff(json(compute(p, today)), germanAmounts(rust))).toBeNull();
      });

  it("debt plans of all fixtures", () => {
    for (const { project } of fixtures())
      for (const d of parseProject(json(project)).debts)
        for (const today of DAYS) {
          const rust = JSON.parse(o.compute(JSON.stringify({ ...project, debts: [d] }), today) as string).debts[0].plan;
          expect(diff(json(buildPlan(d, today)), rust)).toBeNull();
        }
  });
});
