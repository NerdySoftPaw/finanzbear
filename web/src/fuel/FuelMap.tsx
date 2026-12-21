// Where was fuelled: one point per station and vehicle (colour = vehicle, size = how
// often), filters for vehicle and period, price comparison per station.
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FuelType, FuelUp, Project } from "../types";
import { fmtDate, money, formatLocale } from "../util";
import { mapKey, stationKey } from "./api";
import { t } from "../i18n";

/** Categorical palette (PACE brand colours, distinguishable on the dark map). */
const SERIES = ["#00ccf0", "#ff9601", "#86cb28", "#ffda01", "#ff5c8a", "#9085e9"];
const OTHER = "#7b8893";

/** Colour of a vehicle – the same on the map and in the list of fill-ups. */
export function vehicleColor(project: Project, id: string | null | undefined): string {
  const i = project.vehicles.findIndex((v) => v.id === id);
  return i >= 0 ? (SERIES[i] ?? OTHER) : OTHER;
}

type Period = "month" | "3m" | "year" | "all";
const PERIODS: Period[] = ["month", "3m", "year", "all"];

function since(p: Period): string {
  const d = new Date();
  if (p === "month") return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
  if (p === "all") return "0000";
  d.setMonth(d.getMonth() - (p === "3m" ? 3 : 12));
  return d.toISOString().slice(0, 10);
}

const perLiter = (f: FuelUp) => (f.amount && f.liters ? f.amount / f.liters : null);
const fmtPrice = (v: number) => `${v.toLocaleString(formatLocale(), { minimumFractionDigits: 3, maximumFractionDigits: 3 })} €/l`;

interface StationGroup {
  key: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  ups: FuelUp[];
}

const fuelLabel = (f: FuelType): string => (f === "other" ? t("w.fuel.type.otherShort") : { e10: "E10", e5: "E5", diesel: "Diesel" }[f]);

interface PriceRow {
  station: StationGroup;
  fuel: FuelType;
  count: number;
  avg: number;
}

export function FuelMap({ project, card, onFix }: { project: Project; card: string | null; onFix?: (f: FuelUp) => void }) {
  const [vehicle, setVehicle] = useState<string>("all");
  const [period, setPeriod] = useState<Period>("3m");
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const [tilesOk, setTilesOk] = useState(true);

  const colorOf = (id: string | null | undefined) => vehicleColor(project, id);
  const vname = (id: string | null | undefined) => project.vehicles.find((v) => v.id === id)?.name ?? t("w.fuel.map.noVehicle");

  const ups = useMemo(() => {
    const from = since(period);
    return project.fuelUps.filter(
      (f) => (!card || f.card === card) && (vehicle === "all" || f.vehicle === vehicle) && f.date >= from,
    );
  }, [project.fuelUps, card, vehicle, period]);

  const stations = useMemo(() => {
    const m = new Map<string, StationGroup>();
    for (const f of ups) {
      if (f.station.lat == null || f.station.lng == null) continue;
      const k = stationKey(f.station);
      const g: StationGroup = m.get(k) ?? { key: k, name: f.station.name, address: f.station.address, lat: f.station.lat, lng: f.station.lng, ups: [] };
      g.ups.push(f);
      m.set(k, g);
    }
    return [...m.values()];
  }, [ups]);
  const unplaced = ups.filter((f) => f.station.lat == null);
  const withoutPlace = unplaced.length;
  const fuelOf = (f: FuelUp): FuelType => f.fuel ?? project.vehicles.find((v) => v.id === f.vehicle)?.fuel ?? "other";

  // Prices only compare within one fuel (E10 vs. Diesel would be meaningless).
  const prices = useMemo(() => {
    const rows: PriceRow[] = [];
    for (const g of stations) {
      const byFuel = new Map<FuelType, FuelUp[]>();
      for (const f of g.ups.filter((f) => perLiter(f) !== null)) byFuel.set(fuelOf(f), [...(byFuel.get(fuelOf(f)) ?? []), f]);
      for (const [fuel, list] of byFuel) {
        const liters = list.reduce((a, f) => a + (f.liters ?? 0), 0);
        rows.push({ station: g, fuel, count: list.length, avg: list.reduce((a, f) => a + (f.amount ?? 0), 0) / liters });
      }
    }
    return rows.sort((a, b) => a.fuel.localeCompare(b.fuel) || a.avg - b.avg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stations, project.vehicles]);
  const best = new Map<FuelType, PriceRow>();
  for (const r of prices) if (!best.has(r.fuel)) best.set(r.fuel, r);
  const fuels = [...best.keys()];
  // Ring only where there is something to compare (≥ 2 stations with that fuel).
  const cheapestKeys = new Set(fuels.filter((f) => prices.filter((r) => r.fuel === f).length > 1).map((f) => best.get(f)!.station.key));
  const avgOf = (g: StationGroup) => prices.filter((r) => r.station.key === g.key);

  // Create the map once.
  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: true, attributionControl: true, scrollWheelZoom: false });
    m.attributionControl.setPrefix(false);
    m.setView([51.1, 10.4], 6);
    map.current = m;
    layer.current = L.layerGroup().addTo(m);
    mapKey()
      .then((k) => {
        // The map may already be gone (re-mount): nothing to do, and no error message.
        if (map.current !== m) return;
        L.tileLayer(`/tiles/{z}/{x}/{y}.png?k=${k}`, {
          maxZoom: 19,
          attribution:
            t("w.fuel.map.osm", { link: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }),
        }).addTo(m);
        setTilesOk(true);
      })
      .catch(() => setTilesOk(false));
    // Wheel zoom only after a click into the map (no scroll trap on the page).
    m.on("click", () => m.scrollWheelZoom.enable());
    m.on("mouseout", () => m.scrollWheelZoom.disable());
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);

  // Markers.
  useEffect(() => {
    const m = map.current;
    const lg = layer.current;
    if (!m || !lg) return;
    lg.clearLayers();
    const points: L.LatLngExpression[] = [];
    const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    for (const g of stations) {
      // One point per station: a ring split by vehicle (share = number of fill-ups).
      const byVehicle = new Map<string, FuelUp[]>();
      for (const f of g.ups) byVehicle.set(f.vehicle ?? "", [...(byVehicle.get(f.vehicle ?? "") ?? []), f]);
      const entries = [...byVehicle.entries()].sort((a, b) => b[1].length - a[1].length);
      let acc = 0;
      const stops = entries
        .map(([vid, list]) => {
          const from = (acc / g.ups.length) * 360;
          acc += list.length;
          const to = (acc / g.ups.length) * 360;
          return `${colorOf(vid || null)} ${from}deg ${to}deg`;
        })
        .join(", ");
      const best = cheapestKeys.has(g.key);
      const size = Math.round(14 + 6 * Math.sqrt(g.ups.length));
      const icon = L.divIcon({
        className: "",
        html: `<div class="map-pin${best ? " best" : ""}" style="width:${size}px;height:${size}px;background:conic-gradient(${stops})"></div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
      const pos: L.LatLngExpression = [g.lat, g.lng];
      points.push(pos);
      const vehicles = entries
        .map(([vid, list]) => {
          const rows = list
            .sort((a, b) => b.date.localeCompare(a.date))
            .slice(0, 6)
            .map((f) => {
              const pl = perLiter(f);
              return `<tr><td>${fmtDate(f.date)}</td><td>${f.liters ? `${f.liters.toLocaleString(formatLocale())} l` : ""}</td><td class="r">${f.amount ? money(f.amount) : "–"}</td><td class="r muted">${pl ? fmtPrice(pl) : ""}</td></tr>`;
            })
            .join("");
          return `<div class="map-pop-sub"><span class="map-dot" style="background:${colorOf(vid || null)}"></span><strong>${esc(vname(vid || null))}</strong> · ${esc(t("w.fuel.count", { count: list.length }))}</div><table>${rows}</table>`;
        })
        .join("");
      const avg = avgOf(g);
      L.marker(pos, { icon, title: `${g.name} · ${g.ups.length}×`, riseOnHover: true })
        .bindPopup(
          `<div class="map-pop"><strong>${esc(g.name)}</strong>${best ? ` <span class="map-best">★ ${esc(t("w.fuel.cheapest"))}</span>` : ""}<div class="muted">${esc(g.address)}</div>` +
            (avg.length ? `<div class="muted">${esc(t("w.fuel.map.avgHere", { prices: avg.map((r) => `${fuelLabel(r.fuel)} ${fmtPrice(r.avg)}`).join(" · ") }))}</div>` : "") +
            vehicles +
            `</div>`,
          { maxWidth: 320 },
        )
        .bindTooltip(`${g.name} · ${entries.map(([vid, l]) => `${vname(vid || null)} ${l.length}×`).join(", ")}`, { direction: "top", offset: [0, -size / 2] })
        .addTo(lg);
    }
    if (points.length === 1) m.setView(points[0], 13);
    else if (points.length > 1) m.fitBounds(L.latLngBounds(points), { padding: [28, 28], maxZoom: 14 });
    // The container may have been hidden (tab switch): recompute the size.
    window.setTimeout(() => m.invalidateSize(), 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stations, prices]);

  const showLegend = project.vehicles.length > 1 && vehicle === "all";
  return (
    <section className="fuel-map" data-tour="fuel-map">
      <div className="card-head">
        <h3>{t("w.fuel.map.title")}</h3>
        <span className="actions-inline">
          <select value={period} onChange={(e) => setPeriod(e.target.value as Period)} aria-label={t("w.fuel.map.period")}>
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                {t(`w.fuel.map.${p}`)}
              </option>
            ))}
          </select>
        </span>
      </div>
      {project.vehicles.length > 1 && (
        <div className="chips">
          <button className={`chip ${vehicle === "all" ? "active" : ""}`} onClick={() => setVehicle("all")}>
            {t("w.fuel.map.allVehicles")}
          </button>
          {project.vehicles.map((v) => (
            <button key={v.id} className={`chip ${vehicle === v.id ? "active" : ""}`} onClick={() => setVehicle(v.id)}>
              <span className="map-dot" style={{ background: colorOf(v.id) }} /> {v.name}
            </button>
          ))}
        </div>
      )}
      <div ref={el} className="map-box" role="region" aria-label={t("w.fuel.map.aria")} />
      {!tilesOk && <p className="muted small">{t("w.fuel.map.noTiles")}</p>}
      <div className="map-foot small muted">
        {showLegend &&
          project.vehicles.map((v) => (
            <span key={v.id} className="map-legend">
              <span className="map-dot" style={{ background: colorOf(v.id) }} /> {v.name}
            </span>
          ))}
        <span>{t("w.fuel.map.legend")}</span>
        {cheapestKeys.size > 0 && (
          <span className="map-legend">
            <span className="map-dot best" /> {t("w.fuel.map.cheapestStation")}
          </span>
        )}
        {withoutPlace > 0 && (
          <button className="link small" onClick={() => onFix?.(unplaced[0])}>
            {t("w.fuel.map.unplaced", { count: withoutPlace })}
          </button>
        )}
        {stations.length === 0 && withoutPlace === 0 && <span>{t("w.fuel.map.nothing")}</span>}
      </div>

      {prices.length > 0 && (
        <div className="price-list">
          <div className="group-head">
            <span className="eyebrow">{t("w.fuel.map.priceCompare")}</span>
            <span className="muted small">{t("w.fuel.map.priceFormula")}</span>
          </div>
          <div className="list-card">
            {prices.map((r) => {
              const top = best.get(r.fuel)!;
              const isTop = top === r && prices.filter((x) => x.fuel === r.fuel).length > 1;
              return (
                <div key={`${r.station.key}:${r.fuel}`} className="list-row">
                  <span className="grow">
                    <span className="row-title">
                      {r.station.name}
                      {isTop && <span className="badge ok best-badge">{t("w.fuel.cheapest")}</span>}
                    </span>
                    <span className="muted small">
                      {[r.station.address, fuels.length > 1 ? fuelLabel(r.fuel) : null, t("w.fuel.count", { count: r.count })].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="row-amount">
                    <strong className="mono">{fmtPrice(r.avg)}</strong>
                    {top !== r && (
                      <span className="small mono warn-text">+{((r.avg - top.avg) * 100).toLocaleString(formatLocale(), { maximumFractionDigits: 1 })} ct/l</span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
