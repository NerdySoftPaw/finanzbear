// Petrol stations nearby (Tankerkönig via the server) and fuel delivery notes.
import { api } from "../sync/http";
import type { FuelType, FuelUp, Project, Station } from "../types";

export interface StationInfo {
  id: string;
  name: string;
  brand: string;
  address: string;
  dist: number;
  lat: number | null;
  lng: number | null;
  isOpen: boolean;
  e5: number | null;
  e10: number | null;
  diesel: number | null;
}

let configPromise: Promise<{ stations: boolean }> | null = null;
export const fuelConfig = () =>
  (configPromise ??= api<{ stations: boolean }>("/api/fuel/config").catch((e) => {
    configPromise = null;
    throw e;
  }));

function position(): Promise<GeolocationPosition> {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error("Standort wird von diesem Gerät nicht unterstützt."));
    navigator.geolocation.getCurrentPosition(res, (e) => rej(new Error(e.code === 1 ? "Standort nicht freigegeben." : "Standort nicht verfügbar.")), {
      enableHighAccuracy: false,
      timeout: 15_000,
      maximumAge: 120_000,
    });
  });
}

export async function nearbyStations(): Promise<StationInfo[]> {
  const pos = await position();
  return api<StationInfo[]>(`/api/fuel/stations?lat=${pos.coords.latitude}&lng=${pos.coords.longitude}&rad=5`);
}

export const priceFor = (s: StationInfo | null | undefined, fuel: FuelType | undefined): number | null =>
  !s || !fuel || fuel === "other" ? null : s[fuel];

export const stationLabel = (s: Pick<StationInfo, "brand" | "name">) => (s.brand && !s.name.toLowerCase().includes(s.brand.toLowerCase()) ? `${s.brand} ${s.name}` : s.name);

/** Stations used before, most frequent first. */
export function recentStations(p: Project, limit = 5): Station[] {
  const count = new Map<string, { s: Station; n: number; last: string }>();
  for (const f of p.fuelUps) {
    if (!f.station.name) continue;
    const key = f.station.id || f.station.name.toLowerCase();
    const e = count.get(key) ?? { s: f.station, n: 0, last: "" };
    e.n++;
    if (f.date > e.last) e.last = f.date;
    count.set(key, e);
  }
  return [...count.values()].sort((a, b) => b.n - a.n || b.last.localeCompare(a.last)).slice(0, limit).map((e) => e.s);
}

/** Simple name match between a delivery note and the nearby list. */
export function matchStation(name: string, address: string, list: StationInfo[]): StationInfo | null {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9äöüß]/g, "");
  const n = norm(name);
  const a = norm(address);
  return (
    list.find((s) => a && norm(s.address).slice(0, 12) && a.includes(norm(s.address).slice(0, 12))) ??
    list.find((s) => n && (norm(s.name).includes(n) || n.includes(norm(s.name)))) ??
    null
  );
}

export const monthOf = (f: FuelUp) => f.date.slice(0, 7);

export const toStation = (s: StationInfo): Station => ({ id: s.id, name: stationLabel(s), address: s.address, lat: s.lat, lng: s.lng });

let keyPromise: Promise<string> | null = null;
/** Signed key for tile URLs (rotates daily; refetched after a reload). */
export const mapKey = () =>
  (keyPromise ??= api<{ key: string }>("/api/map/key")
    .then((r) => r.key)
    .catch((e) => {
      keyPromise = null;
      throw e;
    }));

/** Coordinates for a station: Tankerkönig id first, then the address. */
export async function locate(s: Station): Promise<{ lat: number; lng: number } | null> {
  type Pos = { lat: number | null; lng: number | null };
  const ok = (r: Pos | null) => (r && r.lat != null && r.lng != null ? { lat: r.lat, lng: r.lng } : null);
  if (s.id) {
    const r = ok(await api<Pos>(`/api/fuel/station/${encodeURIComponent(s.id)}`).catch(() => null));
    if (r) return r;
  }
  // Typed by hand: only a name ("Shell Rastatt") – Nominatim finds many of those too.
  const geo = (address: string) => api<Pos>("/api/geocode", { method: "POST", body: { address } }).catch(() => null);
  const q = s.address.trim() || s.name.trim();
  if (q.length < 5) return null;
  const hit = ok(await geo(q));
  if (hit) return hit;
  // Typo in the town ("Leizig"): street + postcode is enough.
  const m = q.match(/^(.*\b\d{5})\b/);
  return m && m[1] !== q ? ok(await geo(m[1])) : null;
}

export const stationKey = (s: Station) => s.id || `${s.name}|${s.address}`.toLowerCase();

export const searchStations = (q: string) => api<StationInfo[]>(`/api/fuel/search?q=${encodeURIComponent(q)}`);

/** "Q1 Tankstelle, Georg-Schumann-Str. 270, 04159 Leipzig" → name + address. */
export function splitStation(text: string): Station {
  const t = text.trim();
  const m = t.match(/^(.+?),\s*(.*\b\d{5}\b.*)$/);
  return m ? { id: "", name: m[1].trim(), address: m[2].trim() } : { id: "", name: t, address: "" };
}
