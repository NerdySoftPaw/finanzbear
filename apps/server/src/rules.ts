// Assignment rules on the server: applied right after a bank fetch, so bookings are
// assigned even when nobody has the app open (see @finanzbear/core rules).
import { applyFound, explode, findMatches, findMatchesIn, type IsoDate, type Project } from "@finanzbear/core";
import type { Hono } from "hono";
import { authUser } from "./auth";
import { route } from "./http";
import { requireMember } from "./plans";
import { loadProject } from "./push";
import { serverOp } from "./bank";
import type { State } from "./state";
import { applyOps, type Op } from "./sync";
import { localToday } from "./time";

/** Field-level ops that turn `before` into `after` (only changed entities; nothing is deleted). */
export function opsBetween(before: Project, after: Project): Op[] {
  const old = new Map(explode(before).map((e) => [`${e.kind}\u0000${e.id}`, e.data]));
  const ops: Op[] = [];
  for (const e of explode(after)) {
    const cur = old.get(`${e.kind}\u0000${e.id}`);
    let set: Record<string, unknown> = {};
    if (cur) {
      for (const [k, v] of Object.entries(e.data)) if (!(k in cur) || JSON.stringify(cur[k]) !== JSON.stringify(v)) set[k] = v;
      for (const k of Object.keys(cur)) if (!(k in e.data)) set[k] = null;
    } else set = e.data;
    if (Object.keys(set).length) ops.push(serverOp(e.kind, e.id, set));
  }
  return ops;
}

/** Applies the plan's rules to `bookings` (or every unassigned booking of the last 60 days); returns the number assigned. */
export function applyRules(s: State, planId: string, userId: string, bookings: Set<string> | null, today: IsoDate): number {
  const project = loadProject(s, planId, today);
  const found = bookings ? findMatchesIn(project, bookings) : findMatches(project, today);
  const next = applyFound(project, found);
  if (!next) return 0;
  const res = applyOps(s, planId, userId, opsBetween(project, next));
  if (res.rejected.length) console.warn(`Zuordnungsregeln: ${res.rejected.length} Änderung(en) abgelehnt, z. B. ${res.rejected[0].reason}`);
  return found.length;
}

export function registerRules(api: Hono, s: State) {
  route(api, "post", "/plans/:id/rules/apply", { summary: "Zuordnungsregeln jetzt anwenden" }, (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    const [today] = localToday(s.config.timezone);
    return c.json({ assigned: applyRules(s, planId, a.user.id, null, today) });
  });
}
