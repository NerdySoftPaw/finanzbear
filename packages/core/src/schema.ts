// The data model's (de)serialisation rules, mirroring the serde attributes of the
// former Rust core: defaults for missing fields, rejected values (an invalid synced
// entity is skipped), and fields left out when empty.
import { isIsoDate } from "./date";

export type FieldType =
  | "string"
  | "f64"
  | "u32"
  | "i32"
  | "u8"
  | "bool"
  | "date"
  | { enum: readonly string[] }
  | { opt: FieldType }
  | { vec: FieldType }
  | { map: FieldType }
  | { struct: string };

export interface Field {
  name: string;
  type: FieldType;
  /** Value when missing; `undefined` = required. */
  default?: () => unknown;
  /** Left out of the JSON when empty (`skip_serializing_if`). */
  skip?: "none" | "empty" | "zero";
  /** Fields added after the Rust core: left out of the parsed value when missing, so older
   *  plans stay exactly as they were (no new `null` keys). */
  absent?: true;
}

export class SchemaError extends Error {}

const ENUMS = {
  interval: ["once", "weekly", "biweekly", "monthly", "bimonthly", "quarterly", "halfyearly", "yearly"],
  debtKind: ["loan", "once", "later", "installments"],
  accountKind: ["giro", "credit", "paypal", "savings", "depot", "cash"],
  bookingSource: ["manual", "csv", "bank"],
  fuelType: ["e5", "e10", "diesel", "other"],
  split: ["income", "equal", "custom"],
  noticeUnit: ["days", "weeks", "months"],
} as const;

const s = "string" as const;
const f = "f64" as const;
const d = "date" as const;
const opt = (t: FieldType): FieldType => ({ opt: t });
const vec = (t: FieldType): FieldType => ({ vec: t });
const map = (t: FieldType): FieldType => ({ map: t });
const st = (n: string): FieldType => ({ struct: n });
const en = (k: keyof typeof ENUMS): FieldType => ({ enum: ENUMS[k] });

const str0 = () => "";
const num0 = () => 0;
const none = () => null;
const arr = () => [];
const obj = () => ({});
const no = () => false;

/** `#[serde(default)]` on the whole struct: every field has its default. */
const STRUCT_DEFAULT = new Set(["Account", "Station", "Contract"]);

export const SCHEMAS: Record<string, Field[]> = {
  Person: [
    { name: "id", type: s },
    { name: "name", type: s },
  ],
  Entry: [
    { name: "id", type: s },
    { name: "name", type: s },
    { name: "amount", type: f },
    { name: "interval", type: en("interval") },
    { name: "startDate", type: d },
    { name: "endDate", type: opt(d), default: none },
    { name: "owner", type: s },
    { name: "account", type: opt(s), default: none, skip: "none" },
    { name: "category", type: s, default: str0 },
    { name: "note", type: s, default: str0 },
    { name: "documents", type: map(st("DocRef")), default: obj },
    { name: "contract", type: opt(st("Contract")), default: none },
  ],
  DocRef: [
    { name: "title", type: s },
    { name: "added", type: opt(d), default: none },
  ],
  PaymentOverride: [
    { name: "newDate", type: opt(d), default: none },
    { name: "paid", type: opt("bool"), default: none },
    { name: "note", type: s, default: str0 },
  ],
  Debt: [
    { name: "id", type: s },
    { name: "name", type: s },
    { name: "owner", type: s },
    { name: "account", type: opt(s), default: none, skip: "none" },
    { name: "provider", type: s },
    { name: "kind", type: en("debtKind") },
    { name: "purchaseDate", type: opt(d), default: none },
    { name: "amount", type: f },
    { name: "interestRate", type: f, default: num0 },
    { name: "rate", type: f, default: num0 },
    { name: "count", type: "u32", default: num0 },
    { name: "interval", type: en("interval"), default: () => "monthly" },
    { name: "firstDueDate", type: d },
    { name: "currentBalance", type: opt(f), default: none },
    { name: "note", type: s, default: str0 },
    { name: "overrides", type: map(st("PaymentOverride")), default: obj },
    { name: "extraPayments", type: map(f), default: obj },
    { name: "documents", type: map(st("DocRef")), default: obj },
    { name: "contract", type: opt(st("Contract")), default: none },
    { name: "refinances", type: vec(s), default: arr, skip: "empty" },
  ],
  Project: [
    { name: "version", type: "u32", default: () => 1 },
    { name: "year", type: "i32" },
    { name: "referenceMonth", type: s },
    { name: "persons", type: vec(st("Person")) },
    { name: "costs", type: vec(st("Entry")), default: arr },
    { name: "incomes", type: vec(st("Entry")), default: arr },
    { name: "debts", type: vec(st("Debt")), default: arr },
    { name: "savings", type: vec(st("Savings")), default: arr },
    { name: "transfers", type: vec(st("Transfer")), default: arr },
    { name: "budgets", type: vec(st("Budget")), default: arr },
    { name: "expenses", type: vec(st("Expense")), default: arr },
    { name: "matches", type: vec(st("BankMatch")), default: arr },
    { name: "fuelCards", type: vec(st("FuelCard")), default: arr },
    { name: "vehicles", type: vec(st("Vehicle")), default: arr },
    { name: "fuelUps", type: vec(st("FuelUp")), default: arr },
    { name: "accounts", type: vec(st("Account")), default: arr },
    { name: "bookings", type: vec(st("Booking")), default: arr },
    { name: "rules", type: vec(st("Rule")), default: arr },
  ],
  Rule: [
    { name: "id", type: s },
    { name: "target", type: s },
    { name: "account", type: s, default: str0 },
    { name: "payee", type: s, default: str0 },
    { name: "iban", type: s, default: str0 },
    { name: "purpose", type: s, default: str0 },
    { name: "tolerance", type: f, default: () => 0.3 },
    { name: "createdBy", type: s, default: str0 },
  ],
  Account: [
    { name: "id", type: s, default: str0 },
    { name: "owner", type: s, default: str0 },
    { name: "kind", type: en("accountKind"), default: () => "giro" },
    { name: "identifiers", type: vec(s), default: arr },
    { name: "internalPatterns", type: vec(s), default: arr },
    { name: "fundedBy", type: opt(s), default: none },
    { name: "settlementDay", type: opt("u32"), default: none },
    { name: "creditLimit", type: opt(f), skip: "none", absent: true },
    { name: "archived", type: "bool", default: no },
    { name: "order", type: "i32", default: num0 },
    { name: "name", type: s, default: str0 },
    { name: "bank", type: s, default: str0 },
    { name: "iban", type: s, default: str0 },
    { name: "balance", type: opt(f), default: none },
    { name: "balanceDate", type: opt(d), default: none },
    { name: "statements", type: map(d), default: obj },
    { name: "note", type: s, default: str0 },
    { name: "aliases", type: vec(s), default: arr },
    { name: "nextMonthFrom", type: opt("u32"), default: none },
    { name: "ignoredRecurring", type: vec(s), default: arr },
  ],
  Booking: [
    { name: "id", type: s },
    { name: "account", type: s },
    { name: "date", type: d },
    { name: "amount", type: f },
    { name: "payee", type: s, default: str0 },
    { name: "purpose", type: s, default: str0 },
    { name: "source", type: en("bookingSource"), default: () => "manual" },
    { name: "matched", type: opt(s), default: none },
    { name: "also", type: vec(s), default: arr, skip: "empty" },
    { name: "note", type: s, default: str0 },
    { name: "counterIban", type: s, default: str0 },
    { name: "category", type: s, default: str0 },
    { name: "tax", type: opt(s), default: none },
    { name: "documents", type: map(st("DocRef")), default: obj, skip: "empty" },
  ],
  FuelCard: [
    { name: "id", type: s },
    { name: "name", type: s },
    { name: "provider", type: s, default: str0 },
    { name: "owner", type: s },
    { name: "account", type: opt(s), default: none, skip: "none" },
    { name: "limit", type: f, default: num0 },
    { name: "debitDay", type: "u32", default: () => 10 },
    { name: "defaultVehicle", type: opt(s), default: none },
    { name: "note", type: s, default: str0 },
  ],
  Vehicle: [
    { name: "id", type: s },
    { name: "name", type: s },
    { name: "plate", type: s, default: str0 },
    { name: "fuel", type: en("fuelType"), default: () => "e10" },
    { name: "note", type: s, default: str0 },
    { name: "priceAlert", type: opt(f), default: none },
  ],
  Station: [
    { name: "id", type: s, default: str0 },
    { name: "name", type: s, default: str0 },
    { name: "address", type: s, default: str0 },
    { name: "lat", type: opt(f), default: none, skip: "none" },
    { name: "lng", type: opt(f), default: none, skip: "none" },
    { name: "geo", type: "u8", default: num0, skip: "zero" },
  ],
  FuelUp: [
    { name: "id", type: s },
    { name: "card", type: s },
    { name: "vehicle", type: opt(s), default: none },
    { name: "date", type: d },
    { name: "time", type: s, default: str0 },
    { name: "amount", type: opt(f), default: none },
    { name: "liters", type: opt(f), default: none },
    { name: "fuel", type: opt(en("fuelType")), default: none },
    { name: "station", type: st("Station"), default: () => ({}) },
    { name: "note", type: s, default: str0 },
    { name: "documents", type: map(st("DocRef")), default: obj },
    { name: "odometer", type: opt(f), default: none },
  ],
  BankMatch: [
    { name: "id", type: s },
    { name: "txDate", type: d },
    { name: "amount", type: f },
    { name: "payee", type: s, default: str0 },
    { name: "purpose", type: s, default: str0 },
    { name: "auto", type: "bool", default: no },
  ],
  Expense: [
    { name: "id", type: s },
    { name: "date", type: d },
    { name: "amount", type: f },
    { name: "paidBy", type: s },
    { name: "description", type: s, default: str0 },
    { name: "split", type: en("split"), default: () => "income" },
    { name: "shares", type: map(f), default: obj },
    { name: "settledOn", type: opt(d), default: none },
    // Missing stays undefined (not {}), so parsed projects without documents are unchanged.
    { name: "documents", type: map(st("DocRef")), default: () => undefined, skip: "empty" },
  ],
  Budget: [
    { name: "id", type: s },
    { name: "category", type: s },
    { name: "amount", type: f },
  ],
  Transfer: [
    { name: "id", type: s },
    { name: "month", type: s },
    { name: "person", type: s },
    { name: "amount", type: f },
    { name: "date", type: d },
    { name: "note", type: s, default: str0 },
    { name: "auto", type: "bool", default: no },
  ],
  SavingsTx: [
    { name: "date", type: d },
    { name: "amount", type: f },
    { name: "note", type: s, default: str0 },
  ],
  Savings: [
    { name: "id", type: s },
    { name: "name", type: s },
    { name: "owner", type: s },
    { name: "account", type: opt(s), default: none, skip: "none" },
    { name: "balance", type: f, default: num0 },
    { name: "balanceDate", type: d },
    { name: "rate", type: f, default: num0 },
    { name: "interval", type: en("interval"), default: () => "monthly" },
    { name: "startDate", type: d },
    { name: "endDate", type: opt(d), default: none },
    { name: "interestRate", type: f, default: num0 },
    { name: "goalAmount", type: opt(f), default: none },
    { name: "goalDate", type: opt(d), default: none },
    { name: "note", type: s, default: str0 },
    { name: "transactions", type: map(st("SavingsTx")), default: obj },
    { name: "documents", type: map(st("DocRef")), default: obj },
    { name: "contract", type: opt(st("Contract")), default: none },
  ],
  Contract: [
    { name: "number", type: s, default: str0 },
    { name: "startDate", type: opt(d), default: none },
    { name: "endDate", type: opt(d), default: none },
    { name: "minTermMonths", type: opt("u32"), default: none },
    { name: "noticeValue", type: opt("u32"), default: none },
    { name: "noticeUnit", type: en("noticeUnit"), default: () => "months" },
    { name: "renewalMonths", type: opt("u32"), default: none },
    { name: "fixedRateUntil", type: opt(d), default: none },
    { name: "effectiveRate", type: opt(f), default: none },
    { name: "extraFreePercent", type: opt(f), default: none },
    { name: "extraFreeAmount", type: opt(f), default: none },
    { name: "extraConditions", type: s, default: str0 },
    { name: "prepaymentPenalty", type: s, default: str0 },
    { name: "fees", type: s, default: str0 },
    { name: "creditorId", type: s, default: str0 },
    { name: "mandateRef", type: s, default: str0 },
    { name: "iban", type: s, default: str0 },
    { name: "payee", type: s, default: str0 },
    { name: "summary", type: s, default: str0 },
    { name: "sourceDoc", type: opt(s), default: none },
  ],
};

function fail(path: string, msg: string): never {
  throw new SchemaError(`${path}: ${msg}`);
}

function check(t: FieldType, v: unknown, path: string): unknown {
  if (typeof t === "string") {
    switch (t) {
      case "string":
        if (typeof v !== "string") fail(path, "expected a string");
        return v;
      case "f64":
        if (typeof v !== "number" || !Number.isFinite(v)) fail(path, "expected f64");
        return v;
      case "u32":
      case "u8":
        if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > (t === "u8" ? 255 : 4294967295)) fail(path, `expected ${t}`);
        return v;
      case "i32":
        if (typeof v !== "number" || !Number.isInteger(v) || Math.abs(v) > 2147483647) fail(path, "expected i32");
        return v;
      case "bool":
        if (typeof v !== "boolean") fail(path, "expected a boolean");
        return v;
      case "date":
        if (!isIsoDate(v)) fail(path, "expected a date YYYY-MM-DD");
        return v;
    }
  }
  if ("enum" in t) {
    if (typeof v !== "string" || !t.enum.includes(v)) fail(path, `unknown variant ${JSON.stringify(v)}`);
    return v;
  }
  if ("opt" in t) return v === null || v === undefined ? null : check(t.opt, v, path);
  if ("vec" in t) {
    if (!Array.isArray(v)) fail(path, "expected a sequence");
    return v.map((x, i) => check(t.vec, x, `${path}[${i}]`));
  }
  if ("map" in t) {
    if (v === null || typeof v !== "object" || Array.isArray(v)) fail(path, "expected a map");
    const out: Record<string, unknown> = {};
    // BTreeMap: keys sorted.
    for (const k of Object.keys(v as object).sort()) out[k] = check(t.map, (v as Record<string, unknown>)[k], `${path}.${k}`);
    return out;
  }
  return parseStruct(t.struct, v, path);
}

/** Deserialises like serde: defaults filled in, invalid values rejected (SchemaError). */
export function parseStruct<T = Record<string, unknown>>(name: string, v: unknown, path = name): T {
  if (v === null || typeof v !== "object" || Array.isArray(v)) fail(path, `expected struct ${name}`);
  const src = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const all = STRUCT_DEFAULT.has(name);
  for (const fd of SCHEMAS[name]) {
    const raw = src[fd.name];
    if (raw === undefined) {
      if (fd.absent) continue;
      if (fd.default) out[fd.name] = fd.default();
      else if (all) out[fd.name] = defaultOf(fd.type);
      else if (isOptional(fd.type)) out[fd.name] = null;
      else fail(`${path}.${fd.name}`, "missing field");
      if (out[fd.name] !== null && typeof fd.type === "object" && "struct" in fd.type) out[fd.name] = parseStruct(fd.type.struct, out[fd.name], `${path}.${fd.name}`);
      continue;
    }
    out[fd.name] = check(fd.type, raw, `${path}.${fd.name}`);
  }
  return out as T;
}

const isOptional = (t: FieldType) => typeof t === "object" && "opt" in t;

function defaultOf(t: FieldType): unknown {
  if (typeof t === "string") return t === "string" ? "" : t === "bool" ? false : t === "date" ? null : 0;
  if ("opt" in t) return null;
  if ("vec" in t) return [];
  if ("map" in t) return {};
  if ("enum" in t) return t.enum[0];
  return {};
}

/** Serialises like serde: fields in declaration order, skipped when empty where marked. */
export function serializeStruct(name: string, v: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const fd of SCHEMAS[name]) {
    const x = v[fd.name];
    if (fd.skip === "none" && (x === null || x === undefined)) continue;
    if (fd.skip === "empty" && (x === undefined || (Array.isArray(x) && x.length === 0) || (x && typeof x === "object" && Object.keys(x).length === 0))) continue;
    if (fd.skip === "zero" && (x === 0 || x === undefined)) continue;
    out[fd.name] = ser(fd.type, x);
  }
  return out;
}

function ser(t: FieldType, x: unknown): unknown {
  if (x === undefined) return typeof t === "object" && "opt" in t ? null : x;
  if (typeof t === "string" || "enum" in t) return x;
  if ("opt" in t) return x === null ? null : ser(t.opt, x);
  if ("vec" in t) return (x as unknown[]).map((e) => ser(t.vec, e));
  if ("map" in t) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(x as object).sort()) out[k] = ser(t.map, (x as Record<string, unknown>)[k]);
    return out;
  }
  return serializeStruct(t.struct, x as Record<string, unknown>);
}
