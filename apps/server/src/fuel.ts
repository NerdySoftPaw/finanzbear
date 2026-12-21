// Petrol stations nearby with current prices (Tankerkönig, data of the German
// Markttransparenzstelle für Kraftstoffe, CC BY 4.0). The API key stays on the server.
import { fixed, JOINT, type IsoDate, type Lang, type Project, type Reminder } from "@finanzbear/core";
import type { Hono } from "hono";
import { z } from "zod";
import { authUser } from "./auth";
import { badRequest, internal, notFound } from "./error";
import { query, route } from "./http";
import { lookup } from "./map";
import { msg } from "./messages";
import type { State } from "./state";

type J = Record<string, unknown>;

export interface StationInfo {
  id: string;
  name: string;
  brand: string;
  address: string;
  /** km */
  dist: number;
  lat: number | null;
  lng: number | null;
  isOpen: boolean;
  e5: number | null;
  e10: number | null;
  diesel: number | null;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" ? v : null);
const price = (v: unknown) => (typeof v === "number" && v > 0 ? v : null);
const trimCommaSpace = (s: string) => s.replace(/^[, ]+|[, ]+$/g, "");

export function parseList(v: J): StationInfo[] {
  if (!Array.isArray(v.stations)) return [];
  return (v.stations as J[]).flatMap((s) => {
    if (typeof s?.id !== "string") return [];
    const street = [str(s.street), str(s.houseNumber)].join(" ");
    const pc = typeof s.postCode === "number" && Number.isInteger(s.postCode) ? String(s.postCode).padStart(5, "0") : "";
    const place = [pc, str(s.place)].join(" ");
    return [
      {
        id: s.id,
        name: str(s.name).trim(),
        brand: str(s.brand).trim(),
        address: trimCommaSpace(`${street.trim()}, ${place.trim()}`),
        dist: num(s.dist) ?? 0,
        lat: num(s.lat),
        lng: num(s.lng),
        isOpen: s.isOpen === true,
        e5: price(s.e5),
        e10: price(s.e10),
        diesel: price(s.diesel),
      },
    ];
  });
}

/** Current prices of a station (Tankerkönig prices.php). */
export interface LivePrice {
  open: boolean;
  e5: number | null;
  e10: number | null;
  diesel: number | null;
}

const priceOf = (p: LivePrice, fuel: string) => (fuel === "e5" ? p.e5 : fuel === "e10" ? p.e10 : fuel === "diesel" ? p.diesel : null);

export function parsePrices(v: J): Record<string, LivePrice> {
  const out: Record<string, LivePrice> = {};
  if (!v.prices || typeof v.prices !== "object" || Array.isArray(v.prices)) return out;
  for (const [id, p] of Object.entries(v.prices as Record<string, J>)) {
    if (p?.status === "no prices") continue;
    out[id] = { open: p?.status === "open", e5: price(p?.e5), e10: price(p?.e10), diesel: price(p?.diesel) };
  }
  return out;
}

/** Prices are cached for five minutes (Tankerkönig asks not to poll more often). */
const PRICES = new Map<string, [number, LivePrice]>();
const PRICE_TTL = 300_000;
const validId = (id: string) => id !== "" && /^[0-9A-Fa-f-]+$/.test(id);

async function getJson(s: State, url: string): Promise<J> {
  try {
    return (await (await s.fetch(url)).json()) as J;
  } catch (e) {
    throw internal(`tankerkoenig: ${(e as Error).message}`);
  }
}

export async function fetchPrices(s: State, ids: string[]): Promise<Record<string, LivePrice>> {
  const out: Record<string, LivePrice> = {};
  const missing: string[] = [];
  for (const id of ids.filter(validId)) {
    const hit = PRICES.get(id);
    if (hit && Date.now() - hit[0] < PRICE_TTL) out[id] = hit[1];
    else missing.push(id);
  }
  if (!s.config.tankerkoenigKey) return out;
  const todo = [...new Set(missing)].sort();
  for (let i = 0; i < todo.length; i += 10) {
    const v = await getJson(s, `${s.config.tankerkoenigUrl}/prices.php?ids=${todo.slice(i, i + 10).join(",")}&apikey=${s.config.tankerkoenigKey}`);
    if (v.ok !== true) {
      console.error(`tankerkoenig prices: ${JSON.stringify(v.message)}`);
      continue;
    }
    for (const [id, p] of Object.entries(parsePrices(v))) {
      PRICES.set(id, [Date.now(), p]);
      out[id] = p;
    }
  }
  return out;
}

/** Usual stations (with Tankerkönig id) of a vehicle, most used first. */
export function usualStations(p: Project, vehicle: string, limit: number): [string, string][] {
  const count = new Map<string, [string, number]>();
  for (const f of p.fuelUps.filter((f) => f.vehicle === vehicle && (f.station?.id ?? "") !== "")) {
    const e = count.get(f.station.id);
    if (e) e[1]++;
    else count.set(f.station.id, [f.station.name ?? "", 1]);
  }
  return [...count.entries()]
    .sort((a, b) => b[1][1] - a[1][1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, limit)
    .map(([id, [name]]) => [id, name]);
}

/** Price alarms: a usual station of a vehicle is at or below its alarm price (once per vehicle and day). */
export function priceAlarms(p: Project, prices: Record<string, LivePrice>, today: IsoDate, lang: Lang = "de"): Reminder[] {
  const out: Reminder[] = [];
  const fmt = (x: number) => (lang === "en" ? fixed(x, 3) : fixed(x, 3).replace(".", ","));
  for (const v of p.vehicles) {
    const limit = v.priceAlert;
    if (limit == null || !(limit > 0)) continue;
    let best: [number, string] | null = null;
    for (const [id, name] of usualStations(p, v.id, 5)) {
      const lp = prices[id];
      const pr = lp?.open ? priceOf(lp, v.fuel) : null;
      if (pr != null && (!best || pr < best[0])) best = [pr, name];
    }
    if (best && best[0] <= limit)
      out.push({
        key: `price:${v.id}:${today}`,
        kind: "price",
        owner: JOINT,
        title: msg(lang, "push.price.title", { price: fmt(best[0]), vehicle: v.name }),
        body: msg(lang, "push.price.body", { station: best[1], price: fmt(best[0]), limit: fmt(limit) }),
        date: today,
        amount: null,
      });
  }
  return out;
}

/** Splits "Q1 Leipzig" / "Aral 76437 Rastatt" into (name words, place) candidates. */
export function placeCandidates(q: string): [string[], string][] {
  const words = q
    .split(/[ ,]/)
    .map((w) => w.trim())
    .filter(Boolean);
  const out: [string[], string][] = [];
  for (let k = 1; k < words.length; k++) out.push([words.slice(0, k), words.slice(k).join(" ")]);
  out.push([[], words.join(" ")]);
  return out.slice(0, 3);
}

const score = (s: StationInfo, words: string[]) => {
  const hay = `${s.name} ${s.brand} ${s.address}`.toLowerCase();
  return words.filter((w) => hay.includes(w.toLowerCase())).length;
};

const Near = z.object({ lat: z.coerce.number(), lng: z.coerce.number(), rad: z.coerce.number().optional() });
const Prices = z.object({ ids: z.string() });
const Search = z.object({ q: z.string() });
const round3 = (x: number) => Math.round(x * 1000) / 1000;

export function registerFuel(api: Hono, s: State) {
  const cfg = s.config;
  route(api, "get", "/fuel/config", { summary: "Ob die Tankstellen-Suche verfügbar ist" }, (c) => {
    authUser(s, c);
    return c.json({ stations: !!cfg.tankerkoenigKey });
  });

  route(api, "get", "/fuel/prices", { summary: "Aktuelle Preise dieser Tankstellen (max. 20)", query: Prices }, async (c) => {
    authUser(s, c);
    const ids = query(c, Prices)
      .ids.split(",")
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 20);
    return c.json(await fetchPrices(s, ids));
  });

  route(api, "get", "/fuel/stations", { summary: "Tankstellen in der Nähe, nach Entfernung", query: Near }, async (c) => {
    authUser(s, c);
    if (!cfg.tankerkoenigKey) throw badRequest("err.fuelOff");
    const q = query(c, Near);
    if (!(q.lat >= -90 && q.lat <= 90) || !(q.lng >= -180 && q.lng <= 180)) throw badRequest("err.location");
    const rad = Math.min(Math.max(q.rad ?? 5, 1), 25);
    // ~100 m precision is plenty and keeps the exact position private.
    const v = await getJson(s, `${cfg.tankerkoenigUrl}/list.php?lat=${round3(q.lat)}&lng=${round3(q.lng)}&rad=${rad}&sort=dist&type=all&apikey=${cfg.tankerkoenigKey}`);
    if (v.ok !== true) {
      console.error(`tankerkoenig: ${JSON.stringify(v.message)}`);
      throw badRequest("err.fuelDown");
    }
    return c.json(parseList(v).slice(0, 25));
  });

  route(api, "get", "/fuel/station/:id", { summary: "Koordinaten einer Tankstelle" }, async (c) => {
    authUser(s, c);
    const id = c.req.param("id")!;
    if (!cfg.tankerkoenigKey || !/^[0-9A-Fa-f-]*$/.test(id)) throw notFound();
    const v = await getJson(s, `${cfg.tankerkoenigUrl}/detail.php?id=${id}&apikey=${cfg.tankerkoenigKey}`);
    const st = (v.station ?? {}) as J;
    return c.json({ lat: num(st.lat), lng: num(st.lng) });
  });

  route(api, "get", "/fuel/search", { summary: "Tankstellen nach Name und Ort", query: Search }, async (c) => {
    authUser(s, c);
    if (!cfg.tankerkoenigKey) throw badRequest("err.fuelOff");
    const q = query(c, Search).q;
    if (Buffer.byteLength(q.trim()) < 3) return c.json([]);
    for (const [name, place] of placeCandidates(q)) {
      const pos = await lookup(s, place);
      if (!pos) continue;
      const v = await getJson(s, `${cfg.tankerkoenigUrl}/list.php?lat=${pos[0]}&lng=${pos[1]}&rad=10&sort=dist&type=all&apikey=${cfg.tankerkoenigKey}`);
      let list = parseList(v);
      if (name.length) list = list.filter((x) => score(x, name) > 0).sort((a, b) => score(b, name) - score(a, name) || a.dist - b.dist);
      if (list.length) return c.json(list.slice(0, 15));
    }
    return c.json([]);
  });
}
