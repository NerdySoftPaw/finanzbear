// Pure sync logic (no I/O): diffing, applying ops locally, coalescing.
import { newOpId, nextTs } from "./clock";
import { entityKey, type Entity, type EntityFields, type EntityKind, type Op } from "./types";

export const PENDING_SEQ = Number.MAX_SAFE_INTEGER;

/** JSON with sorted keys, so equal values compare equal regardless of key order. */
export function stableStringify(v: unknown): string {
  if (v === undefined || v === null) return "null";
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined && o[k] !== null)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

/** null and missing fields are equivalent (the server drops null fields). */
export const sameValue = (a: unknown, b: unknown) => stableStringify(a) === stableStringify(b);

/** Applies an op on top of a map of entities (optimistic local view). */
export function applyOp(map: Map<string, Entity>, op: Op): void {
  const key = entityKey(op.kind, op.id);
  const cur = map.get(key);
  if (op.delete) {
    if (cur) map.set(key, { ...cur, deleted: true });
    return;
  }
  // Written again after a deletion (reused id, e.g. a transfer `<month>:<person>`):
  // starts fresh – the server accepts it only if the new version is complete.
  const data: EntityFields = { ...(cur && !cur.deleted ? cur.data : {}) };
  for (const [k, v] of Object.entries(op.set ?? {})) {
    if (v === null || v === undefined) delete data[k];
    else data[k] = v;
  }
  map.set(key, {
    kind: op.kind,
    id: op.id,
    data,
    createdSeq: cur?.createdSeq ?? PENDING_SEQ,
    deleted: false,
    seq: cur?.seq ?? 0,
  });
}

/** Server state plus pending ops. */
export function viewOf(server: Map<string, Entity>, outbox: Op[]): Map<string, Entity> {
  const view = new Map(server);
  for (const op of outbox) applyOp(view, op);
  return view;
}

/** Ops that turn `view` into `next` (field-level; removed entities become deletes). */
export function diff(view: Map<string, Entity>, next: { kind: EntityKind; id: string; data: EntityFields }[]): Op[] {
  const ops: Op[] = [];
  const seen = new Set<string>();
  for (const n of next) {
    const key = entityKey(n.kind, n.id);
    seen.add(key);
    const cur = view.get(key);
    const set: EntityFields = {};
    if (!cur || cur.deleted) {
      for (const [k, v] of Object.entries(n.data)) if (v !== null && v !== undefined) set[k] = v;
    } else {
      for (const [k, v] of Object.entries(n.data)) if (!sameValue(cur.data[k], v)) set[k] = v ?? null;
      for (const k of Object.keys(cur.data)) if (!(k in n.data)) set[k] = null;
    }
    if (Object.keys(set).length > 0) ops.push({ opId: newOpId(), kind: n.kind, id: n.id, ts: nextTs(), set });
  }
  for (const [key, cur] of view) {
    // Scenarios are no part of a project (explode never yields them): never delete them here.
    if (cur.kind === "scenario") continue;
    if (!cur.deleted && !seen.has(key)) {
      ops.push({ opId: newOpId(), kind: cur.kind, id: cur.id, ts: nextTs(), delete: true });
    }
  }
  return ops;
}

/**
 * Appends ops to the outbox. Consecutive edits of the same entity (typing) are
 * merged into the last op as long as that op has not been sent yet.
 */
export function enqueue(outbox: Op[], ops: Op[], inFlight: Set<string>): Op[] {
  const out = [...outbox];
  for (const op of ops) {
    const last = out[out.length - 1];
    const mergeable =
      last && !inFlight.has(last.opId) && !last.delete && !op.delete && last.kind === op.kind && last.id === op.id;
    if (mergeable) out[out.length - 1] = { ...last, ts: op.ts, set: { ...last.set, ...op.set } };
    else out.push(op);
  }
  return out;
}

/** Upserts server entities, ignoring stale versions. Returns true if anything changed. */
export function mergeServer(server: Map<string, Entity>, incoming: Entity[]): boolean {
  let changed = false;
  for (const e of incoming) {
    const key = entityKey(e.kind, e.id);
    const cur = server.get(key);
    if (!cur || e.seq > cur.seq) {
      server.set(key, e);
      changed = true;
    }
  }
  return changed;
}

/** Fields of `op` whose value lost against a newer change on the server. */
export function lostFields(op: Op, server: Map<string, Entity>, stillPending: Op[]): string[] {
  if (op.delete || !op.set) return [];
  const cur = server.get(entityKey(op.kind, op.id));
  if (!cur || cur.deleted) return [];
  return Object.entries(op.set)
    .filter(([k, v]) => !sameValue(cur.data[k], v))
    .filter(([k]) => !stillPending.some((p) => p.kind === op.kind && p.id === op.id && p.set && k in p.set))
    .map(([k]) => k);
}
