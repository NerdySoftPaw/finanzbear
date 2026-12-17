// Entity sync: last-writer-wins per field, idempotent ops, change feed and WebSocket push.
import { KINDS, validate, type Kind } from "@finanzbear/core";
import type { Hono } from "hono";
import type { UpgradeWebSocket, WSContext } from "hono/ws";
import { z } from "zod";
import { authUser, uuidv4, type AuthUser } from "./auth";
import { now } from "./db";
import { badRequest, forbidden, internal, notFound } from "./error";
import { body, query, route } from "./http";
import { requireMember } from "./plans";
import { isAllowedOrigin } from "./origins";
import type { State } from "./state";

const MAX_OPS = 500;
const MAX_LEN = 64;

type Fields = Record<string, unknown>;

/** A change from a client. `ts` is a sortable timestamp (`<millis>-<counter>-<clientId>`); per field the greater ts wins. */
export const OpSchema = z.object({
  opId: z.string(),
  kind: z.enum(KINDS),
  id: z.string(),
  ts: z.string(),
  /** Fields to set; null clears a field. */
  set: z.record(z.string(), z.unknown()).default({}),
  delete: z.boolean().default(false),
});
export type Op = z.infer<typeof OpSchema>;

export interface EntityOut {
  kind: Kind;
  id: string;
  data: Fields;
  createdSeq: number;
  deleted: boolean;
  seq: number;
  updatedBy: string | null;
}

export interface OpsResult {
  seq: number;
  entities: EntityOut[];
  rejected: { opId: string; reason: string }[];
}

/** JSON with sorted keys, like serde_json's (BTreeMap) Map. */
export function canonical(v: unknown): string {
  return JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Fields)[k]])) : x));
}

// ---------- hub ----------

export interface Presence {
  connId: string;
  userId: string;
  name: string;
  where: string;
}

interface Channel {
  sockets: Map<string, WSContext>;
  presence: Map<string, Presence>;
}

/** Per-plan connections and presence. */
export class Hub {
  private plans = new Map<string, Channel>();

  private channel(planId: string): Channel {
    let ch = this.plans.get(planId);
    if (!ch) this.plans.set(planId, (ch = { sockets: new Map(), presence: new Map() }));
    return ch;
  }

  join(planId: string, connId: string, ws: WSContext) {
    this.channel(planId).sockets.set(connId, ws);
  }

  leave(planId: string, connId: string) {
    const ch = this.plans.get(planId);
    if (!ch) return;
    ch.sockets.delete(connId);
    this.setPresence(planId, null, connId);
    if (!ch.sockets.size && !ch.presence.size) this.plans.delete(planId);
  }

  send(planId: string, msg: unknown) {
    const ch = this.plans.get(planId);
    if (!ch?.sockets.size) return;
    const text = JSON.stringify(msg);
    for (const ws of ch.sockets.values()) {
      // Too slow (much unsent data): tell the client to resync via the change feed.
      const raw = ws.raw as { bufferedAmount?: number } | undefined;
      if ((raw?.bufferedAmount ?? 0) > 4 * 1024 * 1024) ws.send(JSON.stringify({ type: "resync" }));
      else ws.send(text);
    }
  }

  setPresence(planId: string, p: Presence | null, connId: string) {
    const ch = this.channel(planId);
    if (p) ch.presence.set(connId, p);
    else ch.presence.delete(connId);
    const users = [...ch.presence.values()].sort((a, b) => (a.connId < b.connId ? -1 : a.connId > b.connId ? 1 : 0));
    this.send(planId, { type: "presence", users });
  }

  connections(planId: string): number {
    return this.plans.get(planId)?.sockets.size ?? 0;
  }
}

// ---------- applying ops ----------

/** Key in field_ts that keeps the time of a deletion. */
const DELETED_TS = "$deleted";

/** Timestamp of the deletion; deletions from before it was recorded use updated_at. */
const deletedTs = (fieldTs: Fields, updatedAt: number) =>
  typeof fieldTs[DELETED_TS] === "string" ? (fieldTs[DELETED_TS] as string) : `${String(updatedAt * 1000 + 999).padStart(13, "0")}-9999`;

function parseMap(s: string): Fields {
  const v = JSON.parse(s);
  if (!v || typeof v !== "object" || Array.isArray(v)) throw internal("entity data is not an object");
  return v;
}

function checkOp(op: Op): string | null {
  const ok = (s: string) => s !== "" && Buffer.byteLength(s) <= MAX_LEN;
  if (!ok(op.opId) || !ok(op.id) || !ok(op.ts)) return "opId, id und ts müssen 1–64 Zeichen haben";
  const keys = Object.keys(op.set);
  if (keys.length > 200 || keys.some((k) => k === "id" || k === "" || Buffer.byteLength(k) > 80)) return "ungültige Felder";
  return null;
}

interface EntityRow {
  data: string;
  field_ts: string;
  deleted: number;
  created_seq: number;
  updated_at: number;
}

/** Applies a batch of ops in one transaction and broadcasts the changes. */
export function applyOps(s: State, planId: string, userId: string, ops: Op[]): OpsResult {
  if (ops.length > MAX_OPS) throw badRequest(`höchstens ${MAX_OPS} Änderungen pro Anfrage`);
  const result = s.db.tx(() => {
    const plan = s.db.get<{ seq: number }>("SELECT seq FROM plans WHERE id = ?", planId);
    if (!plan) throw notFound();
    let seq = plan.seq;
    const changed = new Map<string, EntityOut>();
    const rejected: OpsResult["rejected"] = [];
    const t = now();
    for (const op of ops) {
      const reason = checkOp(op);
      if (reason) {
        rejected.push({ opId: op.opId, reason });
        continue;
      }
      if (s.db.get("SELECT 1 FROM applied_ops WHERE plan_id = ? AND op_id = ?", planId, op.opId)) continue;
      const row = s.db.get<EntityRow>("SELECT data, field_ts, deleted, created_seq, updated_at FROM entities WHERE plan_id = ? AND kind = ? AND id = ?", planId, op.kind, op.id);
      let data: Fields = row ? parseMap(row.data) : {};
      let fieldTs: Fields = row ? parseMap(row.field_ts) : {};
      let deleted = row ? row.deleted !== 0 : false;
      let dirty = false;

      // A deleted entity comes back only through a complete new version written after
      // the deletion (ids like `<month>:<person>` are reused). Late partial edits of a
      // deleted entity fail validation below and stay ignored.
      if (deleted && !op.delete && op.ts > deletedTs(fieldTs, row?.updated_at ?? 0)) {
        data = {};
        fieldTs = {};
        deleted = false;
        dirty = true;
      }
      if (deleted) {
        // Older or partial edits of a deleted entity are ignored.
      } else if (op.delete) {
        if (row) {
          dirty = true;
          fieldTs[DELETED_TS] = op.ts;
        }
      } else {
        for (const [field, value] of Object.entries(op.set)) {
          const old = fieldTs[field];
          if (typeof old !== "string" || op.ts > old) {
            if (value === null) delete data[field];
            else data[field] = value;
            fieldTs[field] = op.ts;
            dirty = true;
          }
        }
        if (dirty) {
          try {
            validate(op.kind, op.id, data);
          } catch (e) {
            rejected.push({ opId: op.opId, reason: (e as Error).message });
            continue;
          }
        }
      }
      if (dirty) {
        seq++;
        const created = row?.created_seq ?? seq;
        const isDeleted = op.delete || deleted;
        s.db.run(
          `INSERT INTO entities (plan_id, kind, id, data, field_ts, deleted, created_seq, seq, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (plan_id, kind, id) DO UPDATE SET
             data = excluded.data, field_ts = excluded.field_ts, deleted = excluded.deleted,
             seq = excluded.seq, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
          planId,
          op.kind,
          op.id,
          canonical(data),
          canonical(fieldTs),
          isDeleted ? 1 : 0,
          created,
          seq,
          userId,
          t,
        );
        changed.set(`${op.kind}\u0000${op.id}`, { kind: op.kind, id: op.id, data: JSON.parse(canonical(data)), createdSeq: created, deleted: isDeleted, seq, updatedBy: userId });
      }
      s.db.run("INSERT INTO applied_ops (plan_id, op_id, applied_at) VALUES (?, ?, ?)", planId, op.opId, t);
    }
    s.db.run("UPDATE plans SET seq = ? WHERE id = ?", seq, planId);
    const entities = [...changed.values()].sort((a, b) => a.seq - b.seq);
    return { seq, entities, rejected };
  });
  if (result.entities.length) s.hub.send(planId, { type: "changes", seq: result.seq, entities: result.entities });
  return result;
}

export function changesSince(s: State, planId: string, since: number): { seq: number; entities: EntityOut[] } {
  const plan = s.db.get<{ seq: number }>("SELECT seq FROM plans WHERE id = ?", planId);
  if (!plan) throw notFound();
  const rows = s.db.all<{ kind: string; id: string; data: string; deleted: number; created_seq: number; seq: number; updated_by: string | null }>(
    "SELECT kind, id, data, deleted, created_seq, seq, updated_by FROM entities WHERE plan_id = ? AND seq > ? ORDER BY seq",
    planId,
    since,
  );
  return {
    seq: plan.seq,
    entities: rows.map((r) => {
      if (!(KINDS as readonly string[]).includes(r.kind)) throw internal(`unknown kind ${r.kind}`);
      return { kind: r.kind as Kind, id: r.id, data: parseMap(r.data), createdSeq: r.created_seq, deleted: r.deleted !== 0, seq: r.seq, updatedBy: r.updated_by };
    }),
  };
}

// ---------- endpoints ----------

const Since = z.object({ since: z.coerce.number().int().default(0) });
const OpsRequest = z.object({ ops: z.array(OpSchema) });

/** Cookie-authenticated WebSockets must come from our own origin (CSWSH protection). */
function originAllowed(s: State, origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true; // non-browser clients
  const originHost = origin.includes("://") ? origin.slice(origin.indexOf("://") + 3).replace(/\/+$/, "") : undefined;
  return origin === s.config.publicUrl || isAllowedOrigin(s.config, origin) || (host !== undefined && originHost === host);
}

export function registerSync(api: Hono, s: State, upgradeWebSocket: UpgradeWebSocket) {
  route(api, "get", "/plans/:id/changes", { summary: "Änderungen seit einer Sequenznummer", query: Since }, (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    return c.json(changesSince(s, planId, query(c, Since).since));
  });

  route(api, "post", "/plans/:id/ops", { summary: "Änderungen anwenden", body: OpsRequest }, async (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    const req = await body(c, OpsRequest);
    return c.json(applyOps(s, planId, a.user.id, req.ops));
  });

  // GET /api/plans/:id/ws: pushes `changes` and `presence` messages.
  api.get(
    "/plans/:id/ws",
    async (c, next) => {
      if (!originAllowed(s, c.req.header("origin"), c.req.header("host"))) throw forbidden();
      const a = authUser(s, c);
      requireMember(s, c.req.param("id")!, a.user.id);
      c.set("auth" as never, a as never);
      await next();
    },
    upgradeWebSocket((c) => {
      const planId = c.req.param("id")!;
      const auth = c.get("auth" as never) as AuthUser;
      const connId = uuidv4();
      let ping: ReturnType<typeof setInterval> | undefined;
      const presence = (where: string): Presence => ({ connId, userId: auth.user.id, name: auth.user.name, where });
      return {
        onOpen(_, ws) {
          const seq = s.db.get<{ seq: number }>("SELECT seq FROM plans WHERE id = ?", planId)?.seq ?? 0;
          ws.send(JSON.stringify({ type: "hello", seq, connId }));
          s.hub.join(planId, connId, ws);
          s.hub.setPresence(planId, presence(""), connId);
          // Cloudflare closes idle connections after 100 s.
          ping = setInterval(() => (ws.raw as { ping?: () => void } | undefined)?.ping?.(), 25_000);
        },
        onMessage(ev) {
          if (typeof ev.data !== "string") return;
          try {
            const m = JSON.parse(ev.data) as { type?: unknown; where?: unknown };
            if (m.type === "presence") s.hub.setPresence(planId, presence(Array.from(typeof m.where === "string" ? m.where : "").slice(0, 40).join("")), connId);
          } catch {
            // ignore malformed messages
          }
        },
        onClose() {
          clearInterval(ping);
          s.hub.leave(planId, connId);
        },
        onError() {
          clearInterval(ping);
          s.hub.leave(planId, connId);
        },
      };
    }),
  );
}
