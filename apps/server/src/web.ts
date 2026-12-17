// Serves the built web client (web/dist) as a single-page app.
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import type { Context } from "hono";

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".wasm": "application/wasm",
  ".pdf": "application/pdf",
  ".xml": "text/xml",
};

/** `bytes=a-b` / `bytes=a-` / `bytes=-n` → inclusive byte range within `len`. */
export function parseRange(value: string, len: number): [number, number] | null {
  if (!value.startsWith("bytes=") || len === 0) return null;
  const spec = value.slice(6);
  if (spec.includes(",")) return null;
  const dash = spec.indexOf("-");
  if (dash < 0) return null;
  const a = spec.slice(0, dash).trim();
  const b = spec.slice(dash + 1).trim();
  const int = (s: string) => (/^\d+$/.test(s) ? Number(s) : null);
  let start: number | null;
  let end: number | null;
  if (a === "") {
    const n = int(b);
    if (n == null) return null;
    [start, end] = [Math.max(len - n, 0), len - 1];
  } else if (b === "") [start, end] = [int(a), len - 1];
  else {
    start = int(a);
    const e = int(b);
    end = e == null ? null : Math.min(e, len - 1);
  }
  return start != null && end != null && start <= end && start < len ? [start, end] : null;
}

/** Served as /sw.js on any host other than the public one (e.g. the old finanzbear.de):
 *  an installed PWA there updates to this worker, which drops its caches, unregisters
 *  and reloads its pages, so they reach the server (and its redirect) again. */
export const RETIRE_SW = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) await caches.delete(key);
    await self.registration.unregister();
    for (const client of await self.clients.matchAll({ type: "window" })) client.navigate(client.url);
  })());
});
`;

const esc = (v: string) => v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** Serves the built web client. `vars` fill `{{NAME}}` placeholders in static HTML pages
 *  (operator, contact) – the app's own index.html has none. */
export function webHandler(webDir: string, vars: Record<string, string> = {}, publicUrl = "") {
  const publicHost = publicUrl ? new URL(publicUrl).host : "";
  const root = normalize(webDir);
  const cache = new Map<string, Uint8Array | null>();
  const load = async (path: string): Promise<Uint8Array | null> => {
    if (cache.has(path)) return cache.get(path)!;
    const full = normalize(join(root, path));
    if (!full.startsWith(root + sep) && full !== root) return null;
    let data = await readFile(full).then(
      (b) => new Uint8Array(b),
      () => null,
    );
    if (data && path.endsWith(".html") && path !== "index.html") {
      const html = new TextDecoder().decode(data).replace(/\{\{([A-Z_]+)\}\}/g, (m, k: string) => (k in vars ? esc(vars[k]) : m));
      data = new TextEncoder().encode(html);
    }
    // index.html, sw.js and the manifest change with every deploy: only cache hashed assets.
    if (path.startsWith("assets/")) cache.set(path, data);
    return data;
  };

  const file = async (c: Context, path: string, range: string | undefined): Promise<Response | null> => {
    const data = await load(path);
    if (!data) return null;
    // Hashed build assets never change; videos change rarely; everything else must be revalidated.
    const cacheControl = path.startsWith("assets/") ? "public, max-age=31536000, immutable" : path.startsWith("video/") ? "public, max-age=86400" : "no-cache";
    const type = MIME[extname(path).toLowerCase()] ?? "application/octet-stream";
    const headers = { "content-type": type, "cache-control": cacheControl, "accept-ranges": "bytes" };
    // Byte ranges: Safari/iOS only plays videos when the server supports them.
    if (range) {
      const r = parseRange(range, data.length);
      if (!r) return c.body(null, 416, { "content-range": `bytes */${data.length}` });
      return c.body(data.slice(r[0], r[1] + 1), 206, { ...headers, "content-range": `bytes ${r[0]}-${r[1]}/${data.length}` });
    }
    return c.body(data as Uint8Array<ArrayBuffer>, 200, headers);
  };

  return async (c: Context): Promise<Response> => {
    const path = decodeURIComponent(c.req.path).replace(/^\/+/, "");
    const host = c.req.header("host");
    if (path === "sw.js" && publicHost && host && host !== publicHost) {
      return c.body(RETIRE_SW, 200, { "content-type": "text/javascript", "cache-control": "no-cache" });
    }
    const hit = await file(c, path || "index.html", c.req.header("range"));
    if (hit) return hit;
    // Unknown asset → 404; anything else is a client-side route → index.html.
    const last = path.split("/").pop() ?? "";
    if (path.startsWith("assets/") || last.includes(".")) return c.body(null, 404);
    // Static pages outside the app (e.g. /datenschutz → datenschutz/index.html).
    if (path) {
      const page = await file(c, `${path.replace(/\/+$/, "")}/index.html`, undefined);
      if (page) return page;
    }
    return (await file(c, "index.html", undefined)) ?? c.text("Web-App nicht gebaut (web/dist fehlt)", 404);
  };
}
