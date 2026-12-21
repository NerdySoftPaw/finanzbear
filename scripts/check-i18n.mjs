#!/usr/bin/env node
// Counts user-facing texts that are still hard-coded (not in a translation catalog) per file
// and compares with i18n-baseline.json: a file may only get fewer, never more, and new files
// none. Heuristic: string literals with German letters (äöüß), JSX text nodes, and SwiftUI
// text literals (Text("…"), Button("…"), …).
//   node scripts/check-i18n.mjs            check (exit 1 on new hard-coded texts)
//   node scripts/check-i18n.mjs --update   write the current counts as the new baseline
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
// The native app is checked by `scripts/ios-l10n.py todo` (every String Catalog key needs English).
const ROOTS = ["web/src", "packages/core/src", "packages/client/src", "apps/server/src"];
const SKIP = [/\/i18n\//, /\/i18n\.ts$/, /\/messages\.ts$/, /\.test\.tsx?$/, /\/node_modules\//, /\.d\.ts$/];
const BASELINE = join(root, "i18n-baseline.json");

const umlaut = /(["'`])(?:(?!\1)[^\\\n]|\\.)*[äöüÄÖÜß](?:(?!\1)[^\\\n]|\\.)*\1/g;
const jsxText = />\s*([^<>{}\n]*[A-Za-zÄÖÜäöüß]{3,}[^<>{}\n]*)\s*</g;
const swiftUi = /\b(?:Text|Label|Button|Section|TextField|SecureField|Toggle|Picker|Link|navigationTitle|confirmationDialog|alert|Menu|LabeledContent)\(\s*"([^"\\]|\\.)*[A-Za-zÄÖÜäöüß]{2,}/g;

function count(file) {
  const src = readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join("\n");
  let n = (src.match(umlaut) ?? []).length;
  if (file.endsWith(".tsx")) n += (src.match(jsxText) ?? []).length;
  if (file.endsWith(".swift")) n += (src.match(swiftUi) ?? []).filter((m) => !/[äöüÄÖÜß]/.test(m)).length;
  return n;
}

function walk(dir, out) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|swift)$/.test(p) && !SKIP.some((r) => r.test(p))) out.push(p);
  }
  return out;
}

const counts = {};
for (const r of ROOTS) for (const f of walk(join(root, r), [])) {
  const n = count(f);
  if (n) counts[relative(root, f)] = n;
}
const total = Object.values(counts).reduce((a, b) => a + b, 0);

if (process.argv.includes("--update")) {
  writeFileSync(BASELINE, JSON.stringify(Object.fromEntries(Object.entries(counts).sort()), null, 1) + "\n");
  console.log(`i18n-Baseline geschrieben: ${total} feste Texte in ${Object.keys(counts).length} Dateien`);
  process.exit(0);
}
const base = JSON.parse(readFileSync(BASELINE, "utf8"));
const worse = Object.entries(counts).filter(([f, n]) => n > (base[f] ?? 0));
const baseTotal = Object.values(base).reduce((a, b) => a + b, 0);
if (worse.length) {
  console.error("Neue feste Texte (bitte über den Übersetzungskatalog):");
  for (const [f, n] of worse) console.error(`  ${f}: ${base[f] ?? 0} → ${n}`);
  process.exit(1);
}
console.log(`i18n ok: ${total} feste Texte (Baseline ${baseTotal})${total < baseTotal ? " – mit --update die Baseline senken" : ""}`);
