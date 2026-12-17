// Plans, members and invites.
import { explode, parseProject, type Project } from "@finanzbear/core";
import type { Hono } from "hono";
import { z } from "zod";
import { authUser, uuidv7 } from "./auth";
import { now } from "./db";
import { badRequest, forbidden, notFound } from "./error";
import { body, route } from "./http";
import { createInviteLink } from "./passkey";
import type { State } from "./state";
import { applyOps, type Op } from "./sync";

export interface PlanInfo {
  id: string;
  name: string;
  role: string;
  seq: number;
}

/** The user's role in the plan, or 404 (not 403, to not leak plan ids). */
export function requireMember(s: State, planId: string, userId: string): string {
  const r = s.db.get<{ role: string }>("SELECT role FROM plan_members WHERE plan_id = ? AND user_id = ?", planId, userId);
  if (!r) throw notFound();
  return r.role;
}

function requireOwner(s: State, planId: string, userId: string) {
  if (requireMember(s, planId, userId) !== "owner") throw forbidden();
}

function cleanName(name: string): string {
  const n = name.trim();
  if (!n || Array.from(n).length > 80) throw badRequest("Name muss 1–80 Zeichen haben");
  return n;
}

function planInfo(s: State, planId: string, userId: string): PlanInfo {
  const r = s.db.get<PlanInfo>("SELECT p.id, p.name, m.role, p.seq FROM plans p JOIN plan_members m ON m.plan_id = p.id WHERE p.id = ? AND m.user_id = ?", planId, userId);
  if (!r) throw notFound();
  return { id: r.id, name: r.name, role: r.role, seq: r.seq };
}

function insertPlan(s: State, name: string, userId: string): string {
  const id = uuidv7();
  s.db.tx(() => {
    s.db.run("INSERT INTO plans (id, name, created_by, created_at) VALUES (?, ?, ?, ?)", id, name, userId, now());
    s.db.run("INSERT INTO plan_members (plan_id, user_id, role) VALUES (?, ?, 'owner')", id, userId);
  });
  return id;
}

function membersOf(s: State, planId: string) {
  const members = s.db
    .all<{ id: string; email: string; name: string; role: string; person_id: string | null }>(
      "SELECT u.id, u.email, u.name, m.role, m.person_id FROM plan_members m JOIN users u ON u.id = m.user_id WHERE m.plan_id = ? ORDER BY m.role DESC, u.name COLLATE NOCASE",
      planId,
    )
    .map((m) => ({ userId: m.id, email: m.email, name: m.name, role: m.role, personId: m.person_id }));
  const invites = s.db.all<{ email: string }>("SELECT email FROM invites WHERE plan_id = ? ORDER BY email", planId).map((r) => r.email);
  return { members, invites };
}

const NameRequest = z.object({ name: z.string() });
const InviteRequest = z.object({ email: z.string() });
const ImportRequest = z.object({ name: z.string(), project: z.unknown() });

export function registerPlans(api: Hono, s: State) {
  route(api, "get", "/plans", { summary: "Pläne des Nutzers" }, (c) => {
    const a = authUser(s, c);
    const rows = s.db.all<PlanInfo>("SELECT p.id, p.name, m.role, p.seq FROM plans p JOIN plan_members m ON m.plan_id = p.id WHERE m.user_id = ? ORDER BY p.name COLLATE NOCASE", a.user.id);
    return c.json(rows.map((r) => ({ id: r.id, name: r.name, role: r.role, seq: r.seq })));
  });

  route(api, "post", "/plans", { summary: "Plan anlegen", body: NameRequest }, async (c) => {
    const a = authUser(s, c);
    const id = insertPlan(s, cleanName((await body(c, NameRequest)).name), a.user.id);
    return c.json(planInfo(s, id, a.user.id));
  });

  route(api, "patch", "/plans/:id", { summary: "Plan umbenennen", body: NameRequest }, async (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    const name = cleanName((await body(c, NameRequest)).name);
    s.db.run("UPDATE plans SET name = ? WHERE id = ?", name, planId);
    s.hub.send(planId, { type: "plan", name });
    return c.json(planInfo(s, planId, a.user.id));
  });

  route(api, "delete", "/plans/:id", { summary: "Plan löschen (Besitzer)" }, (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireOwner(s, planId, a.user.id);
    s.db.run("DELETE FROM plans WHERE id = ?", planId);
    s.hub.send(planId, { type: "deleted" });
    return c.json({ ok: true });
  });

  route(api, "get", "/plans/:id/members", { summary: "Mitglieder und Einladungen" }, (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    return c.json(membersOf(s, planId));
  });

  route(api, "post", "/plans/:id/invites", { summary: "Einladen (Besitzer)", body: InviteRequest }, async (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireOwner(s, planId, a.user.id);
    const email = (await body(c, InviteRequest)).email.trim().toLowerCase();
    const at = email.indexOf("@");
    const valid = Buffer.byteLength(email) <= 254 && at > 0 && email.slice(at + 1).includes(".");
    if (!valid) throw badRequest("Ungültige E-Mail-Adresse");
    const existing = s.db.get<{ id: string }>("SELECT id FROM users WHERE email = ?", email);
    if (existing) s.db.run("INSERT OR IGNORE INTO plan_members (plan_id, user_id, role) VALUES (?, ?, 'member')", planId, existing.id);
    else s.db.run("INSERT OR IGNORE INTO invites (plan_id, email, invited_by, created_at) VALUES (?, ?, ?, ?)", planId, email, a.user.id, now());
    // Passkey login: a new person needs a link to create their account (the owner passes it on).
    const link = !existing && s.config.authMode === "local" ? createInviteLink(s, email, a.user.id) : undefined;
    return c.json({ ...membersOf(s, planId), link });
  });

  route(api, "delete", "/plans/:id/invites/:email", { summary: "Einladung zurückziehen (Besitzer)" }, (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireOwner(s, planId, a.user.id);
    s.db.run("DELETE FROM invites WHERE plan_id = ? AND email = ?", planId, c.req.param("email")!);
    return c.json(membersOf(s, planId));
  });

  // Owners remove others, everyone can leave. The last owner cannot leave (delete the plan instead).
  route(api, "delete", "/plans/:id/members/:userId", { summary: "Mitglied entfernen / Plan verlassen" }, (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    const userId = c.req.param("userId")!;
    const role = requireMember(s, planId, a.user.id);
    if (userId !== a.user.id && role !== "owner") throw forbidden();
    if (requireMember(s, planId, userId) === "owner") {
      const owners = s.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM plan_members WHERE plan_id = ? AND role = 'owner'", planId)!.n;
      if (owners <= 1) throw badRequest("Der letzte Besitzer kann den Plan nicht verlassen");
    }
    s.db.run("DELETE FROM plan_members WHERE plan_id = ? AND user_id = ?", planId, userId);
    return c.json(membersOf(s, planId));
  });

  // Creates a plan from a .kostenplan file.
  route(api, "post", "/plans/import", { summary: "Plan aus .kostenplan-Datei anlegen", body: ImportRequest }, async (c) => {
    const a = authUser(s, c);
    const req = await body(c, ImportRequest);
    let project: Project;
    try {
      project = parseProject(req.project);
    } catch (e) {
      throw badRequest(`Ungültiger Plan: ${(e as Error).message}`);
    }
    const id = insertPlan(s, cleanName(req.name), a.user.id);
    const ts = `${String(Date.now()).padStart(13, "0")}-0000-import`;
    const ops: Op[] = explode(project).map((e) => ({ opId: `import-${e.kind}-${e.id}`, kind: e.kind, id: e.id, ts, set: e.data, delete: false }));
    for (let i = 0; i < ops.length; i += 400) {
      const r = applyOps(s, id, a.user.id, ops.slice(i, i + 400));
      if (r.rejected.length) {
        s.db.run("DELETE FROM plans WHERE id = ?", id);
        throw badRequest(`Import fehlgeschlagen: ${r.rejected[0].reason}`);
      }
    }
    return c.json(planInfo(s, id, a.user.id));
  });
}
