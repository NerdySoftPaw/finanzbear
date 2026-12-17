// Monthly snapshots: taken automatically for the previous month, listed per plan.
import { compute, firstOfMonth, snapshotFromSummary, subMonths, type IsoDate } from "@finanzbear/core";
import type { Hono } from "hono";
import { authUser } from "./auth";
import { now } from "./db";
import { route } from "./http";
import { requireMember } from "./plans";
import { loadProject } from "./push";
import type { State } from "./state";

/** Stores the snapshot of the month before `today` for every plan that has none yet. */
export function takeMissing(s: State, today: IsoDate): number {
  const prev = subMonths(firstOfMonth(today), 1);
  const month = prev.slice(0, 7);
  const plans = s.db.all<{ id: string }>(
    `SELECT p.id FROM plans p WHERE NOT EXISTS (SELECT 1 FROM snapshots s WHERE s.plan_id = p.id AND s.month = ?)
       AND EXISTS (SELECT 1 FROM entities e WHERE e.plan_id = p.id AND e.deleted = 0)`,
    month,
  );
  for (const { id } of plans) {
    const project = loadProject(s, id, today);
    const summary = compute({ ...project, referenceMonth: month, year: Number(month.slice(0, 4)) }, today);
    s.db.run("INSERT OR IGNORE INTO snapshots (plan_id, month, data, created_at) VALUES (?, ?, ?, ?)", id, month, JSON.stringify(snapshotFromSummary(month, summary)), now());
  }
  return plans.length;
}

export function registerHistory(api: Hono, s: State) {
  route(api, "get", "/plans/:id/history", { summary: "Monatsstände, älteste zuerst" }, (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    const out: unknown[] = [];
    for (const r of s.db.all<{ data: string }>("SELECT data FROM snapshots WHERE plan_id = ? ORDER BY month", planId)) {
      try {
        out.push(JSON.parse(r.data));
      } catch {
        // skip unreadable rows
      }
    }
    return c.json(out);
  });
}

