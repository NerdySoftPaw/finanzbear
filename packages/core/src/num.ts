// Number helpers with Rust semantics.

/** Rust `f64::round`: half away from zero. */
export const round = (x: number): number => (x < 0 ? -Math.round(-x) : Math.round(x));

/** `(x * 100).round() / 100 + 0.0` (no -0). */
export const round2 = (x: number): number => round(x * 100) / 100 + 0;

/** Sum like Rust's `Iterator::sum` for f64 (empty sum is -0.0 there; JSON shows 0). */
export const sum = (xs: Iterable<number>): number => {
  let s = -0;
  for (const x of xs) s += x;
  return s;
};

/** `f64::max` / `min` (NaN-ignoring like Rust). */
export const fmax = (a: number, b: number) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.max(a, b));
export const fmin = (a: number, b: number) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.min(a, b));

export const clamp = (x: number, lo: number, hi: number) => fmin(fmax(x, lo), hi);

/** Rust `Iterator::max_by` with `total_cmp`: the LAST of equal maxima. */
export function maxByLast<T>(xs: T[], f: (x: T) => number): T | undefined {
  let best: T | undefined;
  for (const x of xs) if (best === undefined || f(x) >= f(best)) best = x;
  return best;
}

/** Rust `Iterator::min_by`: the FIRST of equal minima. */
export function minByFirst<T>(xs: T[], f: (x: T) => number): T | undefined {
  let best: T | undefined;
  for (const x of xs) if (best === undefined || f(x) < f(best)) best = x;
  return best;
}

/** Sorted copy of a record's keys (BTreeMap iteration order). */
export const sortedKeys = (m: Record<string, unknown> | null | undefined): string[] => Object.keys(m ?? {}).sort();

/** Rust `str::cmp` (code point order) for sorting. */
export const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Rust `Vec::dedup`: removes consecutive duplicates. */
export function dedup<T>(xs: T[]): T[] {
  return xs.filter((x, i) => i === 0 || xs[i - 1] !== x);
}

/** Sum of a map's values in key order (Rust `BTreeMap::values().sum()`). */
export function sumSorted(m: Map<string, number>): number {
  let s = -0;
  for (const k of [...m.keys()].sort()) s += m.get(k)!;
  return s;
}

export const addTo = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);

/** Rust `format!("{:.2}", x)`. */
/** Rust `format!("{:.d$}", x)`: exact decimal value, ties to even (JS toFixed rounds ties up). */
export function fixed(x: number, d: number): string {
  const s = Object.is(x, -0) ? `-${(0).toFixed(d)}` : x.toFixed(d);
  if (!Number.isFinite(x) || Math.abs(x) >= 1e21) return s;
  const exact = Math.abs(x).toFixed(100);
  const dot = exact.indexOf(".");
  const rest = exact.slice(dot + 1 + d);
  if (!/^50*$/.test(rest)) return s;
  // Exact tie: round half to even.
  const kept = exact.slice(0, dot + 1 + d).replace(/\.$/, "");
  const last = Number(kept[kept.length - 1]);
  const down = (x < 0 ? "-" : "") + kept;
  if (last % 2 === 0) return down;
  return s;
}
export const f2 = (x: number) => fixed(x, 2);

/** `f64::powi` as compiled to WASM (compiler-rt `__powidf2`: square-and-multiply). */
export function powi(a: number, b: number): number {
  let r = 1;
  let n = Math.abs(b);
  for (;;) {
    if (n & 1) r *= a;
    n = Math.trunc(n / 2);
    if (n === 0) break;
    a *= a;
  }
  return b < 0 ? 1 / r : r;
}

/** `1.234,56 €` (minus as U+2212). */
export function eur(v: number): string {
  const s = fixed(Math.abs(v), 2);
  const dot = s.indexOf(".");
  const int = dot < 0 ? s : s.slice(0, dot);
  const frac = dot < 0 ? "00" : s.slice(dot + 1);
  let grouped = "";
  for (let i = 0; i < int.length; i++) {
    if (i > 0 && (int.length - i) % 3 === 0) grouped += ".";
    grouped += int[i];
  }
  return `${v < 0 ? "−" : ""}${grouped},${frac} €`;
}
