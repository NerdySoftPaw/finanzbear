// What-if scenarios ("Planspiele"): an overlay of deviations from the real entities.
// A scenario is one synced entity of kind `scenario`; each deviating entity is one
// field `e|<kind>|<id>` (see packages/core/src/sync.ts, SCENARIO_ENTRY_PREFIX).
// Real changes (bank bookings, edits by others) flow into every scenario automatically,
// because only the differences are stored.
import { newOpId, nextTs } from "./clock";
import { diff, PENDING_SEQ, sameValue, viewOf } from "./logic";
import { entityKey, type Entity, type EntityFields, type EntityKind, type Op } from "./types";
import { m } from "../messages";

export const SCENARIO_ENTRY_PREFIX = "e|";

/** Deviation of one entity. `null` in `set` means "field removed in the scenario". */
export interface Deviation {
  new?: boolean;
  del?: boolean;
  set?: EntityFields;
}

export interface Scenario {
  id: string;
  name: string;
  note: string;
  createdBy?: string;
  createdAt?: string;
  /** Keyed by `entityKey(kind, id)`. */
  entries: Map<string, { kind: EntityKind; id: string; dev: Deviation }>;
}

type Plain = { kind: EntityKind; id: string; data: EntityFields };

export const entryField = (kind: EntityKind, id: string) => `${SCENARIO_ENTRY_PREFIX}${kind}|${id}`;

export function parseScenario(e: Entity): Scenario {
  const entries: Scenario["entries"] = new Map();
  for (const [k, v] of Object.entries(e.data)) {
    if (!k.startsWith(SCENARIO_ENTRY_PREFIX) || !v || typeof v !== "object") continue;
    const rest = k.slice(SCENARIO_ENTRY_PREFIX.length);
    const sep = rest.indexOf("|");
    if (sep <= 0) continue;
    const kind = rest.slice(0, sep) as EntityKind;
    const id = rest.slice(sep + 1);
    entries.set(entityKey(kind, id), { kind, id, dev: v as Deviation });
  }
  return {
    id: e.id,
    name: typeof e.data.name === "string" ? e.data.name : m("scenario.defaultName"),
    note: typeof e.data.note === "string" ? e.data.note : "",
    createdBy: e.data.createdBy as string | undefined,
    createdAt: e.data.createdAt as string | undefined,
    entries,
  };
}

/** All live scenarios of a plan, oldest first. */
export function scenariosOf(entities: Entity[]): Scenario[] {
  return entities
    .filter((e) => e.kind === "scenario" && !e.deleted)
    .sort((a, b) => a.createdSeq - b.createdSeq || a.id.localeCompare(b.id))
    .map(parseScenario);
}

const alive = (e: Entity | undefined): e is Entity => !!e && !e.deleted;

function withSet(data: EntityFields, set: EntityFields | undefined): EntityFields {
  const out = { ...data };
  for (const [k, v] of Object.entries(set ?? {})) {
    if (v === null || v === undefined) delete out[k];
    else out[k] = v;
  }
  return out;
}

/** The real entities with the scenario laid on top. Scenario entities stay as they are. */
export function applyScenario(real: Map<string, Entity>, sc: Scenario): Map<string, Entity> {
  const view = new Map(real);
  for (const [key, { kind, id, dev }] of sc.entries) {
    const cur = real.get(key);
    if (dev.del) {
      if (alive(cur)) view.set(key, { ...cur, deleted: true });
    } else if (alive(cur)) {
      view.set(key, { ...cur, data: withSet(cur.data, dev.set) });
    } else if (dev.new) {
      view.set(key, { kind, id, data: withSet({}, dev.set), createdSeq: PENDING_SEQ, deleted: false, seq: 0 });
    }
    // Otherwise stale: the entity is gone in reality, the deviation has nothing to change.
  }
  return view;
}

/** The deviation that turns `cur` (real, maybe missing) into `next` (missing = deleted). */
function deviationOf(cur: Entity | undefined, next: Plain | undefined): Deviation | null {
  if (!next) return alive(cur) ? { del: true } : null;
  if (!alive(cur)) {
    const set: EntityFields = {};
    for (const [k, v] of Object.entries(next.data)) if (v !== null && v !== undefined) set[k] = v;
    return { new: true, set };
  }
  const set: EntityFields = {};
  for (const [k, v] of Object.entries(next.data)) if (!sameValue(cur.data[k], v)) set[k] = v ?? null;
  for (const k of Object.keys(cur.data)) if (!(k in next.data) && cur.data[k] !== null) set[k] = null;
  return Object.keys(set).length > 0 ? { set } : null;
}

/**
 * Field changes of the scenario entity so that `real` + scenario = `next`
 * (`next` = exploded project, all non-scenario entities). Deviations are recomputed
 * against the current real data, so edits back to the real value disappear.
 */
export function scenarioChangesFor(real: Map<string, Entity>, sc: Scenario, next: Plain[]): EntityFields {
  const wanted = new Map<string, Deviation>();
  const seen = new Set<string>();
  for (const n of next) {
    const key = entityKey(n.kind, n.id);
    seen.add(key);
    const dev = deviationOf(real.get(key), n);
    if (dev) wanted.set(key, dev);
  }
  for (const [key, cur] of real) {
    if (cur.kind === "scenario" || seen.has(key) || !alive(cur)) continue;
    wanted.set(key, { del: true });
  }
  const fields: EntityFields = {};
  for (const [key, dev] of wanted) {
    const e = sc.entries.get(key);
    const [kind, id] = e ? [e.kind, e.id] : splitKey(key);
    if (!e || !sameValue(e.dev, dev)) fields[entryField(kind, id)] = dev;
  }
  for (const [key, e] of sc.entries) {
    if (!wanted.has(key)) fields[entryField(e.kind, e.id)] = null;
  }
  return fields;
}

function splitKey(key: string): [EntityKind, string] {
  const i = key.indexOf(":");
  return [key.slice(0, i) as EntityKind, key.slice(i + 1)];
}

export type ChangeType = "new" | "del" | "changed" | "stale";

export interface ScenarioChange {
  key: string;
  kind: EntityKind;
  id: string;
  type: ChangeType;
  label: string;
  fields: { field: string; before: unknown; after: unknown }[];
}

/** Human-readable list of the deviations (for badges and the apply dialog). */
export function listChanges(real: Map<string, Entity>, sc: Scenario): ScenarioChange[] {
  const out: ScenarioChange[] = [];
  for (const [key, { kind, id, dev }] of sc.entries) {
    const cur = real.get(key);
    const label = String((dev.set?.name as string) ?? (alive(cur) ? (cur.data.name as string) : undefined) ?? id);
    const fields = Object.entries(dev.set ?? {}).map(([field, after]) => ({
      field,
      before: alive(cur) ? (cur.data[field] ?? null) : null,
      after,
    }));
    let type: ChangeType;
    if (dev.del) type = alive(cur) ? "del" : "stale";
    else if (alive(cur)) type = "changed";
    else type = dev.new ? "new" : "stale";
    out.push({ key, kind, id, type, label, fields: type === "del" ? [] : fields });
  }
  return out;
}

/**
 * Applying selected deviations to the real data: the real entity list to hand to
 * `store.update`, plus the scenario field changes that drop the applied deviations.
 */
export function applySelected(real: Map<string, Entity>, sc: Scenario, keys: Set<string>) {
  const subset: Scenario = { ...sc, entries: new Map([...sc.entries].filter(([k]) => keys.has(k))) };
  const view = applyScenario(real, subset);
  const next: Plain[] = [];
  for (const e of view.values()) if (!e.deleted && e.kind !== "scenario") next.push({ kind: e.kind, id: e.id, data: e.data });
  const scenarioFields: EntityFields = {};
  for (const k of keys) {
    const e = sc.entries.get(k);
    if (e) scenarioFields[entryField(e.kind, e.id)] = null;
  }
  return { next, scenarioFields };
}

/** A single op on the scenario entity. */
export function scenarioOp(id: string, set: EntityFields): Op {
  return { opId: newOpId(), kind: "scenario", id, ts: nextTs(), set };
}

export function deleteScenarioOp(id: string): Op {
  return { opId: newOpId(), kind: "scenario", id, ts: nextTs(), delete: true };
}

/** Fields of a new scenario, optionally copying the deviations of another one. */
export function newScenarioFields(name: string, me: string, copyOf?: Scenario): EntityFields {
  const fields: EntityFields = { name, createdBy: me, createdAt: new Date().toISOString() };
  for (const e of copyOf?.entries.values() ?? []) fields[entryField(e.kind, e.id)] = e.dev;
  return fields;
}

/**
 * Facts, not plans: bookings and their assignment, bank account data, rules, recorded
 * transfers, shared expenses and fill-ups – plus the "paid" marks of instalments
 * (`overrides.<date>` of a debt). In planning mode they are written to the real data.
 */
export const FACT_KINDS = new Set<EntityKind>(["booking", "match", "account", "rule", "transfer", "expense", "fuelup"]);
const isFactField = (kind: EntityKind, field: string) => kind === "debt" && field.startsWith("overrides.");

/**
 * An edit made in planning mode (`next` = exploded scenario project): facts go to the
 * real data as ops, everything else becomes scenario field changes.
 */
export function routeEdit(real: Map<string, Entity>, sc: Scenario, next: Plain[]): { realOps: Op[]; scenarioFields: EntityFields } {
  const realOps: Op[] = [];
  for (const op of diff(applyScenario(real, sc), next)) {
    const cur = real.get(entityKey(op.kind, op.id));
    if (FACT_KINDS.has(op.kind)) {
      if (op.delete && !alive(cur)) continue;
      realOps.push(op);
    } else if (op.set && alive(cur)) {
      const facts = Object.fromEntries(Object.entries(op.set).filter(([f]) => isFactField(op.kind, f)));
      if (Object.keys(facts).length > 0) realOps.push({ ...op, opId: newOpId(), set: facts });
    }
  }
  const after = viewOf(real, realOps);
  return { realOps, scenarioFields: scenarioChangesFor(after, sc, next) };
}

