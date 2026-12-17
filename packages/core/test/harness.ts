// Differential testing against the former Rust core ("oracle"): every ported function
import { eur } from "../src/num";
// must return the same JSON. The Rust code is gone since 0.4.1; its answers for the demo
// plans are kept in test/golden (recorded with RECORD=1 while the WASM oracle existed)
// and replayed here.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, expect } from "vitest";
import { assemble as assembleTs, type Entity } from "../src/sync";
import type { Project } from "../src/types";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

export type Oracle = Record<string, (...args: unknown[]) => unknown>;

const GOLDEN = join(here, "golden");
type Recorded = { s: string } | { b64: string };
const keyOf = (fn: string, args: unknown[]) => createHash("sha256").update(JSON.stringify([fn, args])).digest("hex").slice(0, 32);
const goldenFile = () => join(GOLDEN, `${basename(expect.getState().testPath ?? "unknown")}.json.gz`);
const loaded = new Map<string, Record<string, Recorded>>();
const golden = (file: string) => {
  let g = loaded.get(file);
  if (!g) loaded.set(file, (g = existsSync(file) ? JSON.parse(gunzipSync(readFileSync(file)).toString("utf8")) : {}));
  return g!;
};

function recording(wasm: Oracle): Oracle {
  const seen = new Map<string, Record<string, Recorded>>();
  afterAll(() => {
    mkdirSync(GOLDEN, { recursive: true });
    for (const [file, calls] of seen) writeFileSync(file, gzipSync(JSON.stringify(calls), { level: 9 }));
  });
  return new Proxy(wasm, {
    get: (t, fn: string) => (...args: unknown[]) => {
      const out = t[fn](...args);
      const file = goldenFile();
      let calls = seen.get(file);
      if (!calls) seen.set(file, (calls = {}));
      calls[keyOf(fn, args)] = out instanceof Uint8Array ? { b64: Buffer.from(out).toString("base64") } : { s: out as string };
      return out;
    },
  });
}

const replay: Oracle = new Proxy({} as Oracle, {
  get: (_, fn: string) => (...args: unknown[]) => {
    const r = golden(goldenFile())[keyOf(fn, args)];
    if (!r) throw new Error(`Keine Rust-Referenz für ${fn} (Testdaten geändert? Referenzen gibt es nur für die Demo-Pläne)`);
    return "b64" in r ? new Uint8Array(Buffer.from(r.b64, "base64")) : r.s;
  },
});

const wasm: Oracle | null = existsSync(join(here, "../oracle/core.js")) ? require("../oracle/core.js") : null;
if (process.env.RECORD && process.env.FB_LIVE) throw new Error("RECORD nie mit FB_LIVE: echte Daten gehören nicht ins Repo");
export const oracle: Oracle | null = wasm ? (process.env.RECORD ? recording(wasm) : wasm) : existsSync(GOLDEN) ? replay : null;

const read = (f: string) => JSON.parse(readFileSync(join(here, "fixtures", f), "utf8"));

/** Demo plans plus (if FB_LIVE points to an entities export) the real data. */
export function fixtures(): { name: string; project: Project }[] {
  const out = ["demo-basic.json", "demo-full.json", "demo-fuel.json"].map((f) => ({ name: f, project: read(f) as Project }));
  const live = process.env.FB_LIVE;
  if (live && existsSync(live)) {
    const entities = JSON.parse(readFileSync(live, "utf8")) as Entity[];
    for (const month of ["2026-09", "2026-10", "2026-11", "2026-12", "2027-03"])
      out.push({ name: `live ${month}`, project: assembleTs(entities, Number(month.slice(0, 4)), month) });
  }
  return out;
}

export function liveEntities(): Entity[] | null {
  const live = process.env.FB_LIVE;
  return live && existsSync(live) ? JSON.parse(readFileSync(live, "utf8")) : null;
}

/** Deep equality like serde_json::Value comparison (key order irrelevant, -0 == 0). */
export function diff(a: unknown, b: unknown, path = "$"): string | null {
  if (typeof a === "number" && typeof b === "number") return a === b || (Number.isNaN(a) && Number.isNaN(b)) ? null : `${path}: ${a} ≠ ${b}`;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b ? null : `${path}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`;
  if (Array.isArray(a) !== Array.isArray(b)) return `${path}: array vs object`;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${path}: length ${a.length} ≠ ${b.length}`;
    for (let i = 0; i < a.length; i++) {
      const d = diff(a[i], b[i], `${path}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  const ka = Object.keys(a as object).sort();
  const kb = Object.keys(b as object).sort();
  const missing = ka.filter((k) => !kb.includes(k));
  const extra = kb.filter((k) => !ka.includes(k));
  if (missing.length || extra.length) return `${path}: keys only in TS ${JSON.stringify(missing)}, only in Rust ${JSON.stringify(extra)}`;
  for (const k of ka) {
    const d = diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
    if (d) return d;
  }
  return null;
}

/** Normalises to plain JSON (undefined dropped) like JSON.stringify → parse. */
export const json = (v: unknown) => JSON.parse(JSON.stringify(v));

/**
 * Rust wrote amounts in warnings as `227.14 €`; TS now writes `227,14 €` (German). Converts
 * the recorded Rust output so the rest of it still has to match exactly.
 */
export function germanAmounts<T>(v: T): T {
  if (typeof v === "string") return v.replace(/(-?\d+\.\d{2}) €/g, (_, n: string) => eur(Number(n))) as T;
  if (Array.isArray(v)) return v.map(germanAmounts) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "numFmt" ? x : germanAmounts(x)])) as T;
  return v;
}
