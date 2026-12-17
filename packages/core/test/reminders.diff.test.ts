import { describe, expect, it } from "vitest";
import { insights, weeklyDigest } from "../src/insights";
import { bankAlerts, forecastWarnings, milestones, monthClose, monthSummary, transferChange, upcoming } from "../src/reminders";
import { parseProject } from "../src/sync";
import { diff, fixtures, json, oracle } from "./harness";

const o = oracle!;
const DAYS = ["2026-09-01", "2026-09-03", "2026-10-02", "2026-10-04", "2026-10-25", "2026-11-01", "2026-11-03", "2026-11-05", "2026-11-20", "2026-11-22", "2026-11-29", "2026-12-02", "2027-01-03"];

describe.skipIf(!oracle)("insights/reminders = Rust", () => {
  for (const { name, project } of fixtures()) {
    const p = () => parseProject(json(project));
    const pj = JSON.stringify(project);
    for (const today of DAYS) {
      it(`${name} @ ${today}`, () => {
        expect(diff(json(insights(p(), today)), JSON.parse(o.insights(pj, today) as string))).toBeNull();
        const q = p();
        const ts = {
          upcoming7: upcoming(q, today, 7),
          upcoming30: upcoming(q, today, 30),
          summary: monthSummary(q, today),
          close: monthClose(q, today),
          milestones: milestones(q, today),
          transferChange: transferChange(q, today),
          bankAlerts: bankAlerts(q, today),
          forecastWarnings: forecastWarnings(q, today),
          weekly: weeklyDigest(q, today),
        };
        expect(diff(json(ts), JSON.parse(o.oracleReminders(pj, today) as string))).toBeNull();
      });
    }
  }
});

// Branches the data above does not reach: budgets used up early, savings goals, debts ending soon.
describe.skipIf(!oracle)("insights/reminders synthetic = Rust", async () => {
  const { actuals } = await import("../src/actuals");
  const { buildPlan } = await import("../src/debt");
  for (const { name, project } of fixtures()) {
    it(`${name} synthetic`, () => {
      const q = parseProject(json(project));
      const days = new Set<string>(["2026-10-12", "2026-11-12"]);
      for (const d of q.debts) {
        const end = buildPlan(d, "2026-11-22").endDate;
        if (end && end > "2026-06-01" && end < "2030-01-01") {
          const t = new Date(Date.parse(end) - 20 * 864e5).toISOString().slice(0, 10);
          days.add(t);
        }
      }
      for (const today of days) {
        const a = actuals(q, Number(today.slice(0, 4)), Number(today.slice(5, 7)), today);
        const r = json(q);
        r.budgets = a.rows.filter((x) => x.actual > 0).map((x, i) => ({ id: `b${i}`, category: x.category, amount: Math.max(1, Math.round(x.actual * (i % 2 ? 0.8 : 1.5))) }));
        r.savings = r.savings.map((s: { goalAmount?: number; balanceDate: string; balance: number }, i: number) => ({ ...s, goalAmount: i % 3 === 2 ? 1 : (s.balance + 5000) * (i + 1), balanceDate: s.balanceDate > "2026-05-01" ? "2026-05-01" : s.balanceDate }));
        const pj = JSON.stringify(r);
        const pp = parseProject(json(r));
        expect(diff(json(insights(pp, today)), JSON.parse(o.insights(pj, today) as string))).toBeNull();
        expect(diff(json(milestones(pp, today)), JSON.parse(o.oracleReminders(pj, today) as string).milestones)).toBeNull();
        expect(diff(json(upcoming(pp, today, 30)), JSON.parse(o.oracleReminders(pj, today) as string).upcoming30)).toBeNull();
      }
    });
  }
});
