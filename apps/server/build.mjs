// Bundles the server into dist/main.js (dependencies included; node: built-ins external).
import { build } from "esbuild";

await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  platform: "node",
  target: "node26",
  format: "esm",
  outfile: "dist/main.js",
  sourcemap: true,
  legalComments: "none",
  // Some CommonJS dependencies call require() for Node built-ins.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
