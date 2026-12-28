// The finanzbear engine for the native apps (JavaScriptCore): core + client logic behind
// one entry point, JSON in and out.
//
//   FB.call("core.compute", '[project, "2026-11-22"]') → '{"ok":true,"value":…}'
//   FB.call("plan.new", '["p1", 2026, "2026-11"]'), FB.call("plan.update", '["p1", project]')
//
// Functions are addressed as "<module>.<name>"; "plan.<method>" calls a PlanState kept per key.
import * as core from "@finanzbear/core";
import { exportXlsx } from "@finanzbear/core/xlsx";
import * as checks from "./src/fuel/checks";
import * as assign from "./src/import/assign";
import * as autoMatch from "./src/import/autoMatch";
import * as bookings from "./src/import/bookings";
import * as csv from "./src/import/csv";
import * as hints from "./src/import/hints";
import * as reconcile from "./src/import/reconcile";
import * as recurring from "./src/import/recurring";
import * as enablebanking from "./src/bank/enablebanking";
import * as fints from "./src/bank/fints";
import * as rules from "./src/import/rules";
import * as statement from "./src/import/statement";
import * as transfers from "./src/import/transfers";
import * as debt from "./src/debt";
import * as mood from "./src/mood";
import * as native from "./src/native";
import * as returns from "./src/native-returns";
import * as clock from "./src/sync/clock";
import { PlanState } from "./src/sync/plan-state";
import * as util from "./src/util";

type Fn = (...args: unknown[]) => unknown;
const MODULES: Record<string, Record<string, unknown>> = {
  core,
  checks,
  assign,
  autoMatch,
  bookings,
  csv,
  hints,
  reconcile,
  recurring,
  enablebanking,
  fints,
  rules,
  statement,
  transfers,
  debt,
  mood,
  native,
  returns,
  clock,
  util,
};

const plans = new Map<string, PlanState>();

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function base64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < bytes.length ? B64[n & 63] : "=");
  }
  return out;
}

/** Results to JSON-friendly values: bytes → base64, Map → entries, Set → array. */
function plain(v: unknown): unknown {
  if (v instanceof Uint8Array) return { base64: base64(v) };
  if (v instanceof Map) return [...v.entries()].map(([k, x]) => [k, plain(x)]);
  if (v instanceof Set) return [...v].map(plain);
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

const SPECIAL: Record<string, Fn> = {
  "plan.new": (key, year, month) => {
    plans.set(String(key), new PlanState(Number(year), String(month)));
    return true;
  },
  "plan.drop": (key) => plans.delete(String(key)),
  "plan.setScenario": (key, id) => {
    plan(key).scenarioId = (id as string | null) ?? null;
    return true;
  },
  "plan.setView": (key, year, month) => {
    const p = plan(key);
    p.year = Number(year);
    p.referenceMonth = String(month);
    return true;
  },
  "plan.status": (key) => {
    const p = plan(key);
    return { seq: p.seq, pending: p.outbox.length, scenarioId: p.scenarioId, year: p.year, referenceMonth: p.referenceMonth };
  },
  "xlsx.export": (project, today) => exportXlsx(core.parseProject(project), String(today)),
  "engine.version": () => "1",
  // Language of texts and region of numbers/dates, set by the app at start.
  "engine.setLang": (lang, region) => {
    core.i18n.setLang(lang);
    if (typeof region === "string" && region) core.i18n.setFormatLocale(region);
    return core.i18n.getLang();
  },
};

function plan(key: unknown): PlanState {
  const p = plans.get(String(key));
  if (!p) throw new Error(`Plan ${String(key)} nicht geladen`);
  return p;
}

function resolve(name: string): Fn {
  if (SPECIAL[name]) return SPECIAL[name];
  const dot = name.indexOf(".");
  const mod = name.slice(0, dot);
  const fn = name.slice(dot + 1);
  if (mod === "plan") {
    return (key, ...args) => {
      const p = plan(key);
      const m = (p as unknown as Record<string, unknown>)[fn];
      if (typeof m !== "function") throw new Error(`Unbekannte Plan-Methode ${fn}`);
      return (m as Fn).apply(p, args);
    };
  }
  const f = MODULES[mod]?.[fn];
  if (typeof f !== "function") throw new Error(`Unbekannte Funktion ${name}`);
  return f as Fn;
}

function call(name: string, argsJson: string): string {
  try {
    const args = argsJson ? (JSON.parse(argsJson) as unknown[]) : [];
    return JSON.stringify({ ok: true, value: plain(resolve(name)(...args)) ?? null });
  } catch (e) {
    return JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
}

type Native = {
  __fbAsyncDone?: (id: number, json: string) => void;
  __fbPendingHttp?: Record<number, { resolve: (r: unknown) => void; reject: (e: unknown) => void }>;
};
const host = globalThis as unknown as Native;

/** Async functions (FinTS): the answer goes to the native `__fbAsyncDone(id, json)`. */
function callAsync(name: string, argsJson: string, id: number): void {
  let result: Promise<unknown>;
  try {
    const args = argsJson ? (JSON.parse(argsJson) as unknown[]) : [];
    result = Promise.resolve(resolve(name)(...args));
  } catch (e) {
    result = Promise.reject(e);
  }
  result.then(
    (v) => host.__fbAsyncDone?.(id, JSON.stringify({ ok: true, value: plain(v) ?? null })),
    (e) => host.__fbAsyncDone?.(id, JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) })),
  );
}

/** Answer of the native HTTP bridge to the fetch polyfill. */
function httpDone(id: number, status: number, text: string, error: string | null): void {
  const p = host.__fbPendingHttp?.[id];
  if (!p) return;
  delete host.__fbPendingHttp![id];
  if (error) return p.reject(new Error(error));
  p.resolve({ ok: status >= 200 && status < 300, status, statusText: String(status), headers: { get: () => null }, text: async () => text });
}

(globalThis as unknown as { FB: unknown }).FB = { call, callAsync, httpDone };
