// fbengine.js for JavaScriptCore: core + client as one IIFE with polyfills in front.
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// Paths of the sources relative to this script, the output relative to the working directory.
const here = import.meta.dirname;

const out = resolve(process.argv[2] ?? join(here, "dist/fbengine.js"));
await build({
  entryPoints: [join(here, "engine.ts")],
  bundle: true,
  format: "iife",
  platform: "neutral",
  target: "es2022",
  mainFields: ["module", "main"],
  outfile: out,
  minify: true,
  legalComments: "none",
  banner: { js: readFileSync(join(here, "engine-polyfills.js"), "utf8") },
});
console.log(`fbengine → ${out}`);
