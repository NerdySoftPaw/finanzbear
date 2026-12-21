// Map support: OpenStreetMap tiles through the server (cached on disk, signed URLs so
// it is no open proxy) and address geocoding (Nominatim, cached in the database).
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Hono } from "hono";
import { z } from "zod";
import { authUser } from "./auth";
import { now } from "./db";
import { badRequest, forbidden, internal, notFound } from "./error";
import { body, route } from "./http";
import type { State } from "./state";
import { USER_AGENT } from "./version";

/** A random server secret, created on first use. */
export function secret(s: State, name: string): string {
  s.db.run("INSERT OR IGNORE INTO server_secrets (name, value) VALUES (?, ?)", name, randomBytes(32).toString("hex"));
  return s.db.get<{ value: string }>("SELECT value FROM server_secrets WHERE name = ?", name)!.value;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest();
const tileKey = (sec: string, day: string) => sha256(`${sec}:tiles:${day}`).subarray(0, 10).toString("hex");
const utcDay = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

function png(c: { body: (b: Uint8Array<ArrayBuffer>, s: 200, h: Record<string, string>) => Response }, bytes: Uint8Array<ArrayBuffer>) {
  return c.body(bytes, 200, { "content-type": "image/png", "cache-control": "private, max-age=604800" });
}

/** Deletes the oldest tiles until the cache is below `cap` bytes. */
async function prune(dir: string, cap: number) {
  const files: [number, number, string][] = [];
  const walk = async (d: string) => {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else {
        const st = await stat(p).catch(() => null);
        if (st) files.push([st.mtimeMs, st.size, p]);
      }
    }
  };
  await walk(dir);
  let total = files.reduce((a, f) => a + f[1], 0);
  files.sort((a, b) => a[0] - b[0]);
  for (const [, len, p] of files) {
    if (total <= cap) break;
    if (await unlink(p).then(() => true, () => false)) total -= len;
  }
}

/** GET /tiles/:z/:x/:y.png?k= (images can't carry the desktop bearer token, hence the key). */
export function registerTiles(app: Hono, s: State) {
  app.get("/tiles/:z/:x/:y", async (c) => {
    const sec = secret(s, "tiles");
    const k = c.req.query("k") ?? "";
    if (![utcDay(), utcDay(-1)].some((d) => tileKey(sec, d) === k)) throw forbidden();
    const z = Number(c.req.param("z"));
    const x = Number(c.req.param("x"));
    const yStr = c.req.param("y");
    const y = yStr.endsWith(".png") ? Number(yStr.slice(0, -4)) : NaN;
    if (![z, x, y].every((n) => Number.isInteger(n) && n >= 0)) throw notFound();
    if (z > 19 || x >= 2 ** z || y >= 2 ** z) throw notFound();
    const cfg = s.config;
    // One cache folder per tile source, so a new map style never serves old tiles.
    const style = sha256(cfg.tileUrl).subarray(0, 4).toString("hex");
    const path = cfg.tileCacheDir ? join(cfg.tileCacheDir, style, String(z), String(x), `${y}.png`) : null;
    if (path) {
      const cached = await readFile(path).catch(() => null);
      if (cached) return png(c, new Uint8Array(cached));
    }
    const url = cfg.tileUrl.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
    let res: Response;
    try {
      res = await s.fetch(url, { headers: { "user-agent": USER_AGENT } });
    } catch (e) {
      throw internal(`tiles: ${(e as Error).message}`);
    }
    if (!res.ok) return c.body(null, 502);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (path)
      void (async () => {
        await mkdir(dirname(path), { recursive: true }).catch(() => {});
        // Now and then: keep the cache below its size.
        if ((await writeFile(path, bytes).then(() => true, () => false)) && Math.random() < 3 / 256) await prune(cfg.tileCacheDir, cfg.tileCacheMb * 1024 * 1024);
      })();
    return png(c, bytes);
  });
}

const normalize = (address: string) => address.split(/\s+/).filter(Boolean).join(" ").toLowerCase();

/** Nominatim allows one request per second. */
let last = 0;
let queue: Promise<unknown> = Promise.resolve();

function encode(s: string): string {
  return Array.from(Buffer.from(s.trim()))
    .map((b) => (/[A-Za-z0-9\-_.~]/.test(String.fromCharCode(b)) && b < 128 ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, "0")}`))
    .join("");
}

/** German postcode in the text ("…, 04159 Leipzig" → "04159"). */
export const postcode = (address: string): string | null => address.split(/[^0-9]/).find((t) => t.length === 5) ?? null;

function nominatim(s: State, q: string): Promise<unknown> {
  const run = async () => {
    const wait = 1100 - (Date.now() - last);
    if (last && wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      const res = await s.fetch(`${s.config.nominatimUrl}/search?${q}&format=jsonv2&limit=1&addressdetails=1`, { headers: { "user-agent": USER_AGENT } });
      last = Date.now();
      return await res.json();
    } catch (e) {
      last = Date.now();
      throw internal(`nominatim: ${(e as Error).message}`);
    }
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

function firstHit(v: unknown): [number, number, string | null] | null {
  const h = Array.isArray(v) ? (v[0] as Record<string, unknown> | undefined) : undefined;
  if (!h) return null;
  const n = (k: string) => (typeof h[k] === "string" && (h[k] as string).trim() !== "" && Number.isFinite(Number(h[k])) ? Number(h[k]) : null);
  const lat = n("lat");
  const lon = n("lon");
  if (lat == null || lon == null) return null;
  const pc = (h.address as Record<string, unknown> | undefined)?.postcode;
  return [lat, lon, typeof pc === "string" ? pc : null];
}

/** Free-text search; with a postcode in the text the hit must lie in that postcode area, else the area itself is used. */
async function resolve(s: State, address: string): Promise<[number, number] | null> {
  const plz = postcode(address);
  const hit = firstHit(await nominatim(s, `q=${encode(address)}`));
  if (hit) {
    const [lat, lng, found] = hit;
    const sameArea = plz == null ? true : found != null && found.slice(0, 3) === plz.slice(0, 3) && found.length >= 3;
    if (sameArea) return [lat, lng];
  }
  if (!plz) return null;
  const h = firstHit(await nominatim(s, `postalcode=${plz}&country=de`));
  return h ? [h[0], h[1]] : null;
}

/** Coordinates for an address or place (cached; at most one Nominatim request per second). */
export async function lookup(s: State, address: string): Promise<[number, number] | null> {
  const q = normalize(address);
  const len = Buffer.byteLength(q);
  if (len < 3 || len > 200) return null;
  const cached = s.db.get<{ lat: number | null; lng: number | null }>("SELECT lat, lng FROM geocache WHERE query = ?", q);
  if (cached) return cached.lat != null && cached.lng != null ? [cached.lat, cached.lng] : null;
  const pos = await resolve(s, address);
  s.db.run("INSERT OR REPLACE INTO geocache (query, lat, lng, created_at) VALUES (?, ?, ?, ?)", q, pos?.[0] ?? null, pos?.[1] ?? null, now());
  return pos;
}

const Geocode = z.object({ address: z.string() });

export function registerMap(api: Hono, s: State) {
  route(api, "get", "/map/key", { summary: "Schlüssel für Kachel-URLs (heute und morgen gültig)" }, (c) => {
    authUser(s, c);
    return c.json({ key: tileKey(secret(s, "tiles"), utcDay()) });
  });
  route(api, "post", "/geocode", { summary: "Adresse → Koordinaten", body: Geocode }, async (c) => {
    authUser(s, c);
    const { address } = await body(c, Geocode);
    if (Buffer.byteLength(address.trim()) < 5) throw badRequest("err.addressShort");
    const pos = await lookup(s, address);
    return c.json({ lat: pos?.[0] ?? null, lng: pos?.[1] ?? null });
  });
}
