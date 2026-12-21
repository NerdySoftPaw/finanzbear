// "Preise" on the fuel page: live prices of the usual stations, cheapest stations nearby
// right now and a price alarm per vehicle (push from the server).
import { useEffect, useMemo, useState } from "react";
import { api } from "../sync/http";
import type { FuelType, Project, Station, Vehicle } from "../types";
import { AmountInput } from "../components/Fields";
import { fuelConfig, nearbyStations, priceFor, recentStations, stationLabel, type StationInfo } from "./api";
import { formatLocale } from "../util";
import { t } from "../i18n";

interface LivePrice {
  open: boolean;
  e5: number | null;
  e10: number | null;
  diesel: number | null;
}

const fuelLabel = (f: FuelType): string => (f === "other" ? t("w.fuel.type.otherShort") : { e10: "E10", e5: "E5", diesel: "Diesel" }[f]);
const fmt = (v: number) => `${v.toLocaleString(formatLocale(), { minimumFractionDigits: 3, maximumFractionDigits: 3 })} €/l`;
const ct = (v: number) => `${v > 0 ? "+" : "−"}${Math.abs(v * 100).toLocaleString(formatLocale(), { maximumFractionDigits: 1 })} ct`;

/** Own average price per liter at a station (fill-ups with amount and liters). */
function ownAverage(project: Project, station: Station, fuel: FuelType): number | null {
  const ups = project.fuelUps.filter(
    (f) => (station.id ? f.station.id === station.id : f.station.name === station.name) && f.amount && f.liters && (f.fuel ?? project.vehicles.find((v) => v.id === f.vehicle)?.fuel) === fuel,
  );
  const l = ups.reduce((a, f) => a + (f.liters ?? 0), 0);
  return l > 0 ? ups.reduce((a, f) => a + (f.amount ?? 0), 0) / l : null;
}

export function Prices({
  project,
  onTanken,
  onVehicle,
}: {
  project: Project;
  /** Start a fill-up at this station. */
  onTanken: (s: StationInfo) => void;
  onVehicle: (v: Vehicle) => void;
}) {
  const fuels = useMemo(() => [...new Set(project.vehicles.map((v) => v.fuel).filter((f) => f !== "other"))], [project.vehicles]);
  const [fuel, setFuel] = useState<FuelType>(fuels[0] ?? "e10");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const usual = useMemo(() => recentStations(project, 8).filter((s) => s.id).slice(0, 5), [project]);
  const [live, setLive] = useState<Record<string, LivePrice> | null>(null);
  const [near, setNear] = useState<StationInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fuelConfig()
      .then((c) => setEnabled(c.stations))
      .catch(() => setEnabled(false));
  }, []);
  const ids = usual.map((s) => s.id).join(",");
  useEffect(() => {
    if (!enabled || !ids) return;
    api<Record<string, LivePrice>>(`/api/fuel/prices?ids=${encodeURIComponent(ids)}`)
      .then(setLive)
      .catch(() => setLive({}));
  }, [enabled, ids]);

  const findNear = async () => {
    setBusy(true);
    setError(null);
    try {
      setNear(await nearbyStations());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const nearSorted = (near ?? [])
    .filter((s) => s.isOpen && priceFor(s, fuel) !== null)
    .sort((a, b) => priceFor(a, fuel)! - priceFor(b, fuel)! || a.dist - b.dist)
    .slice(0, 8);
  const usualRows = usual
    .map((s) => ({ s, p: live?.[s.id], avg: ownAverage(project, s, fuel) }))
    .map((r) => ({ ...r, price: r.p && r.p.open ? (fuel === "other" ? null : r.p[fuel]) : null }));
  const bestUsual = Math.min(...usualRows.map((r) => r.price ?? Infinity));

  return (
    <div className="prices">
      {fuels.length > 1 && (
        <div className="chips">
          {fuels.map((f) => (
            <button key={f} className={`chip ${fuel === f ? "active" : ""}`} onClick={() => setFuel(f)}>
              {fuelLabel(f)}
            </button>
          ))}
        </div>
      )}
      {enabled === false && <p className="hint">{t("w.fuel.prices.noLive")}</p>}

      <section className="entry-group">
        <div className="group-head">
          <span className="eyebrow">{t("w.fuel.prices.usual")}</span>
          <span className="muted small">{fuelLabel(fuel)}</span>
        </div>
        {usual.length === 0 ? (
          <p className="muted small">{t("w.fuel.prices.usualEmpty")}</p>
        ) : (
          <div className="list-card">
            {usualRows.map(({ s, p, price, avg }) => (
              <div key={s.id} className="list-row">
                <span className="grow">
                  <span className="row-title">
                    {s.name}
                    {price !== null && price === bestUsual && usualRows.length > 1 && <span className="badge ok best-badge">{t("w.fuel.cheapest")}</span>}
                  </span>
                  <span className="muted small">
                    {[s.address, p && !p.open ? t("w.fuel.closed") : null, avg !== null ? t("w.fuel.prices.yourAvg", { price: fmt(avg) }) : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="row-amount">
                  <strong className="mono">{price !== null ? fmt(price) : live ? "–" : "…"}</strong>
                  {price !== null && avg !== null && Math.abs(price - avg) >= 0.005 && (
                    <span className={`small mono ${price < avg ? "pos-text" : "warn-text"}`}>{t("w.fuel.prices.vsAvg", { diff: ct(price - avg) })}</span>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="entry-group">
        <div className="group-head">
          <span className="eyebrow">{t("w.fuel.prices.near")}</span>
          {near && <span className="muted small">{t("w.fuel.prices.nearRadius")}</span>}
        </div>
        {!near ? (
          <div className="empty-month">
            <span className="muted">{t("w.fuel.prices.nearIntro")}</span>
            <button className="soft" onClick={findNear} disabled={busy || enabled === false}>
              {busy ? t("w.fuel.prices.searching") : t("w.fuel.prices.useLocation")}
            </button>
          </div>
        ) : nearSorted.length === 0 ? (
          <p className="muted small">{t("w.fuel.prices.nearEmpty", { fuel: fuelLabel(fuel) })}</p>
        ) : (
          <div className="list-card">
            {nearSorted.map((s, i) => (
              <button key={s.id} className="list-row" onClick={() => onTanken(s)}>
                <span className="grow">
                  <span className="row-title">
                    {stationLabel(s)}
                    {i === 0 && <span className="badge ok best-badge">{t("w.fuel.cheapest")}</span>}
                  </span>
                  <span className="muted small">
                    {s.address} · {s.dist.toLocaleString(formatLocale(), { maximumFractionDigits: 1 })} km
                  </span>
                </span>
                <span className="row-amount">
                  <strong className="mono">{fmt(priceFor(s, fuel)!)}</strong>
                  {i > 0 && <span className="small mono warn-text">{ct(priceFor(s, fuel)! - priceFor(nearSorted[0], fuel)!)}</span>}
                </span>
              </button>
            ))}
          </div>
        )}
        {error && <p className="error small">{error}</p>}
      </section>

      {project.vehicles.length > 0 && (
        <section className="entry-group">
          <div className="group-head">
            <span className="eyebrow">{t("w.fuel.prices.alert")}</span>
            <span className="muted small">{t("w.fuel.prices.alertSub")}</span>
          </div>
          <div className="list-card">
            {project.vehicles.map((v) => (
              <PriceAlert key={v.id} vehicle={v} onSave={onVehicle} />
            ))}
          </div>
          <p className="muted small">{t("w.fuel.prices.alertHint")}</p>
        </section>
      )}
    </div>
  );
}

function PriceAlert({ vehicle, onSave }: { vehicle: Vehicle; onSave: (v: Vehicle) => void }) {
  const [value, setValue] = useState<number | null>(vehicle.priceAlert ?? null);
  useEffect(() => setValue(vehicle.priceAlert ?? null), [vehicle.priceAlert]);
  const dirty = (value ?? null) !== (vehicle.priceAlert ?? null);
  return (
    <div className="list-row alert-row">
      <span className="grow">
        <span className="row-title">{vehicle.name}</span>
        <span className="muted small">{vehicle.fuel === "other" ? t("w.fuel.prices.noLivePrice") : t("w.fuel.prices.atMost", { fuel: fuelLabel(vehicle.fuel) })}</span>
      </span>
      <span className="alert-input">
        <AmountInput allowEmpty value={value} placeholder={t("w.fuel.prices.alertPh", { value: (1.65).toLocaleString(formatLocale()) })} onChange={setValue} />
        <span className="muted small">€/l</span>
      </span>
      {dirty && (
        <button className="soft" onClick={() => onSave({ ...vehicle, priceAlert: value && value > 0 ? value : null })}>
          {value ? t("w.fuel.save") : t("w.fuel.prices.off")}
        </button>
      )}
    </div>
  );
}
