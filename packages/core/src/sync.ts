// Mapping between a Project and the flat, field-addressable entities that are
// synchronised between devices.
//
// Every person, cost, income and debt is one entity. Its fields are the camelCase JSON
// fields of the struct, except `id`. Map fields are flattened into one field per key
// (`"overrides.2026-11-16"`) so two people can change different entries of the same
// entity without overwriting each other. Reference month and plan year are view state
// of each device and not synced.
import { parseStruct, SchemaError, serializeStruct } from "./schema";
import type { Project } from "./types";

export const OVERRIDE_PREFIX = "overrides.";
export const TX_PREFIX = "tx.";
export const EXTRA_PREFIX = "extra.";
export const DOC_PREFIX = "doc.";
export const STATEMENT_PREFIX = "stmt.";
/** Scenario field `e|<kind>|<id>` = `{ new?: true, del?: true, set?: { field: value | null } }`. */
export const SCENARIO_ENTRY_PREFIX = "e|";
export const NOTHING = "none";

export const KINDS = [
  "person",
  "cost",
  "income",
  "debt",
  "saving",
  "transfer",
  "budget",
  "expense",
  "match",
  "fuelcard",
  "vehicle",
  "fuelup",
  "account",
  "booking",
  "rule",
  "scenario",
] as const;
export type Kind = (typeof KINDS)[number];
export const parseKind = (s: string): Kind | null => (KINDS as readonly string[]).includes(s) ? (s as Kind) : null;

export type Fields = Record<string, unknown>;

export interface Entity {
  kind: Kind;
  id: string;
  data: Fields;
  /** Server sequence of the creation; keeps a stable order (pending = MAX). */
  createdSeq?: number;
  deleted?: boolean;
}

/** `cost:<id>` | `income:<id>` | `debt:<id>` → [kind, entity]; `none` → ["none", ""]. */
export function parseTarget(target: string): [string, string] | null {
  if (target === NOTHING) return [NOTHING, ""];
  const i = target.indexOf(":");
  if (i < 0) return null;
  const kind = target.slice(0, i);
  const entity = target.slice(i + 1);
  return ["cost", "income", "debt"].includes(kind) && entity !== "" && !entity.includes(":") ? [kind, entity] : null;
}

// kind → [struct, list field of Project, flattened map fields]
const KIND_INFO: Record<Exclude<Kind, "scenario">, [string, keyof Project, [string, string][]]> = {
  person: ["Person", "persons", []],
  cost: ["Entry", "costs", [["documents", DOC_PREFIX]]],
  income: ["Entry", "incomes", [["documents", DOC_PREFIX]]],
  debt: ["Debt", "debts", [["overrides", OVERRIDE_PREFIX], ["extraPayments", EXTRA_PREFIX], ["documents", DOC_PREFIX]]],
  saving: ["Savings", "savings", [["transactions", TX_PREFIX], ["documents", DOC_PREFIX]]],
  transfer: ["Transfer", "transfers", []],
  budget: ["Budget", "budgets", []],
  expense: ["Expense", "expenses", [["documents", DOC_PREFIX]]],
  match: ["BankMatch", "matches", []],
  fuelcard: ["FuelCard", "fuelCards", []],
  vehicle: ["Vehicle", "vehicles", []],
  fuelup: ["FuelUp", "fuelUps", [["documents", DOC_PREFIX]]],
  account: ["Account", "accounts", [["statements", STATEMENT_PREFIX]]],
  booking: ["Booking", "bookings", [["documents", DOC_PREFIX]]],
  rule: ["Rule", "rules", []],
};

// Order of explode() (as in the Rust core).
const EXPLODE_ORDER: Exclude<Kind, "scenario">[] = [
  "person",
  "cost",
  "income",
  "debt",
  "saving",
  "transfer",
  "expense",
  "match",
  "fuelcard",
  "vehicle",
  "fuelup",
  "account",
  "booking",
  "budget",
  "rule",
];

const sortKeys = (m: Fields): Fields => Object.fromEntries(Object.keys(m).sort().map((k) => [k, m[k]]));

function toFields(struct: string, value: unknown): Fields {
  const m = serializeStruct(struct, value as Record<string, unknown>);
  delete m.id;
  return m;
}

function flatten(fields: Fields, field: string, prefix: string): Fields {
  const map = fields[field];
  delete fields[field];
  if (map && typeof map === "object" && !Array.isArray(map)) for (const [k, v] of Object.entries(map)) fields[`${prefix}${k}`] = v;
  return fields;
}

function nest(data: Fields, field: string, prefix: string): Fields {
  const out: Fields = {};
  const nested: Fields = {};
  for (const [k, v] of Object.entries(data)) {
    if (k.startsWith(prefix)) {
      if (v !== null) nested[k.slice(prefix.length)] = v;
    } else out[k] = v;
  }
  out[field] = nested;
  return out;
}

/** Splits a project into entities (without `createdSeq`). */
export function explode(p: Project): { kind: Kind; id: string; data: Fields }[] {
  const out: { kind: Kind; id: string; data: Fields }[] = [];
  for (const kind of EXPLODE_ORDER) {
    const [struct, list, flat] = KIND_INFO[kind];
    for (const x of p[list] as unknown as { id: string }[]) {
      let f = toFields(struct, x);
      for (const [field, prefix] of flat) f = flatten(f, field, prefix);
      out.push({ kind, id: x.id, data: sortKeys(f) });
    }
  }
  return out;
}

function validateScenario(data: Fields): void {
  const name = data.name;
  if (typeof name !== "string" || !name.trim()) throw new SchemaError("name fehlt");
  for (const [k, v] of Object.entries(data)) {
    if (!k.startsWith(SCENARIO_ENTRY_PREFIX)) continue;
    const rest = k.slice(SCENARIO_ENTRY_PREFIX.length);
    const bar = rest.indexOf("|");
    if (bar < 0) throw new SchemaError("ungültiger Eintrag");
    const kind = rest.slice(0, bar);
    const id = rest.slice(bar + 1);
    const pk = parseKind(kind);
    if (!pk || pk === "scenario") throw new SchemaError(`ungültige Art ${kind}`);
    if (!id) throw new SchemaError("id fehlt");
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new SchemaError(`${k}: kein Objekt`);
    for (const [ek, ev] of Object.entries(v)) {
      const ok = ((ek === "new" || ek === "del") && typeof ev === "boolean") || (ek === "set" && ev !== null && typeof ev === "object" && !Array.isArray(ev));
      if (!ok) throw new SchemaError(`${k}: ungültiges Feld ${ek}`);
    }
  }
}

function parseEntity(kind: Kind, id: string, data: Fields): unknown {
  if (kind === "scenario") {
    try {
      validateScenario(data);
    } catch (e) {
      throw new SchemaError(`scenario ${id}: ${(e as Error).message}`);
    }
    return null;
  }
  const [struct, , flat] = KIND_INFO[kind];
  let d = data;
  for (const [field, prefix] of flat) d = nest(d, field, prefix);
  try {
    const v = parseStruct<{ target?: string }>(struct, { ...d, id });
    if (kind === "rule" && !parseTarget(v.target!)) throw new SchemaError(`ungültiges Ziel ${v.target}`);
    return v;
  } catch (e) {
    throw new SchemaError(`${kind} ${id}: ${(e as Error).message}`);
  }
}

/** Checks that the fields form a valid entity of this kind (throws SchemaError). */
export function validate(kind: Kind, id: string, data: Fields): void {
  parseEntity(kind, id, data);
}

const MAX_SEQ = Number.MAX_SAFE_INTEGER;

/** Builds a project from entities; deleted and invalid ones are skipped (errors returned). */
export function assembleWithErrors(entities: Entity[], year: number, referenceMonth: string): [Project, string[]] {
  const sorted = entities
    .filter((e) => !e.deleted)
    .sort((a, b) => (a.createdSeq ?? MAX_SEQ) - (b.createdSeq ?? MAX_SEQ) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const p = {
    version: 1,
    year,
    referenceMonth,
    persons: [],
    costs: [],
    incomes: [],
    debts: [],
    savings: [],
    transfers: [],
    budgets: [],
    expenses: [],
    matches: [],
    fuelCards: [],
    vehicles: [],
    fuelUps: [],
    accounts: [],
    bookings: [],
    rules: [],
  } as unknown as Project;
  const errors: string[] = [];
  for (const e of sorted) {
    const kind = parseKind(e.kind);
    if (!kind) {
      errors.push(`unbekannte Art ${e.kind}`);
      continue;
    }
    try {
      const v = parseEntity(kind, e.id, e.data);
      if (kind !== "scenario") (p[KIND_INFO[kind][1]] as unknown[]).push(v);
    } catch (err) {
      errors.push((err as Error).message);
    }
  }
  return [p, errors];
}

export const assemble = (entities: Entity[], year: number, referenceMonth: string): Project => assembleWithErrors(entities, year, referenceMonth)[0];

/** A project from untrusted JSON (like `serde_json::from_str::<Project>`). */
export const parseProject = (v: unknown): Project => parseStruct<Project>("Project", v);

/** A project as JSON value with serde's field order and skip rules. */
export const projectToJson = (p: Project): Record<string, unknown> => serializeStruct("Project", p as unknown as Record<string, unknown>);
