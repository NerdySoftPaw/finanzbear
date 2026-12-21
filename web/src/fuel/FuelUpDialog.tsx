import { useEffect, useRef, useState } from "react";
import { AmountInput, DateInput } from "../components/Fields";
import { Sheet } from "../components/SavingsList";
import { usePaperless } from "../paperless";
import { sendReceipt } from "../quick/receipt";
import type { FuelType, FuelUp, Project, Station } from "../types";
import { fmtDate, money, newId, todayIso, formatLocale } from "../util";
import { t } from "../i18n";
import { fuelConfig, matchStation, nearbyStations, priceFor, recentStations, searchStations, splitStation, stationLabel, toStation, type StationInfo } from "./api";

const nowTime = () => new Date().toTimeString().slice(0, 5);

const FUELS = (): { value: FuelType; label: string }[] => [
  { value: "e10", label: "E10" },
  { value: "e5", label: "E5" },
  { value: "diesel", label: "Diesel" },
  { value: "other", label: t("w.fuel.type.otherShort") },
];

/** "Super E10", "SuperPlus", "Diesel", … from a delivery note. */
function fuelFromProduct(product: string): FuelType | null {
  const p = product.toLowerCase();
  if (/diesel/.test(p)) return "diesel";
  if (/e\s*10/.test(p)) return "e10";
  if (/super|e\s*5|benzin|plus|95|98/.test(p)) return "e5";
  return p.trim() ? "other" : null;
}

export function newFuelUp(project: Project): FuelUp {
  // The most used card first (or the only one); its default vehicle, or the only vehicle.
  const uses = (id: string) => project.fuelUps.filter((f) => f.card === id).length;
  const card = [...project.fuelCards].sort((a, b) => uses(b.id) - uses(a.id))[0];
  const vehicle = card?.defaultVehicle && project.vehicles.some((v) => v.id === card.defaultVehicle) ? card.defaultVehicle : project.vehicles.length === 1 ? project.vehicles[0].id : null;
  return {
    id: newId(),
    card: card?.id ?? "",
    vehicle,
    date: todayIso(),
    time: nowTime(),
    amount: null,
    liters: null,
    fuel: project.vehicles.find((v) => v.id === vehicle)?.fuel ?? null,
    station: { id: "", name: "", address: "" },
    note: "",
    documents: {},
  };
}

/** Record or edit a fill-up paid with a fuel card. */
export function FuelUpDialog({
  project,
  initial,
  isNew,
  onSave,
  onDelete,
  onClose,
}: {
  project: Project;
  initial: FuelUp;
  isNew: boolean;
  onSave: (f: FuelUp) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [f, setF] = useState(initial);
  const set = (patch: Partial<FuelUp>) => setF((x) => ({ ...x, ...patch }));
  const [stations, setStations] = useState<StationInfo[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [canSearch, setCanSearch] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<StationInfo[] | null>(null);
  const [finding, setFinding] = useState(false);
  const shown = hits ?? stations;

  // Search by name and place (past fill-ups away from home).
  useEffect(() => {
    const q = query.trim();
    if (!canSearch || q.length < 3) {
      setHits(null);
      return;
    }
    let alive = true;
    const t = window.setTimeout(async () => {
      setFinding(true);
      try {
        const r = await searchStations(q);
        if (alive) setHits(r);
      } catch {
        if (alive) setHits([]);
      } finally {
        if (alive) setFinding(false);
      }
    }, 600);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [query, canSearch]);
  const [reading, setReading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const paperless = usePaperless();
  const vehicle = project.vehicles.find((v) => v.id === f.vehicle);
  const fuel = f.fuel ?? vehicle?.fuel;
  const picked = stations?.find((s) => s.id && s.id === f.station.id) ?? null;
  const price = priceFor(picked, fuel);
  const suggestion = price && f.liters ? Math.round(price * f.liters * 100) / 100 : null;
  const recent = recentStations(project);

  useEffect(() => {
    fuelConfig()
      .then((c) => setCanSearch(c.stations))
      .catch(() => setCanSearch(false));
  }, []);

  const search = async () => {
    setSearching(true);
    setMsg(null);
    try {
      const list = await nearbyStations();
      setStations(list);
      if (list.length === 0) setMsg(t("w.fuel.up.noStations"));
      return list;
    } catch (e) {
      setMsg((e as Error).message);
      return [];
    } finally {
      setSearching(false);
    }
  };
  const pick = (s: StationInfo) => set({ station: toStation(s) });

  const readSlip = async (file: File) => {
    if (!paperless) return;
    setReading(true);
    setMsg(null);
    try {
      const r = await sendReceipt(paperless.planId, file, [], "fuel");
      const v = (r.values ?? {}) as Record<string, string | number | null>;
      const patch: Partial<FuelUp> = {};
      if (typeof v.liters === "number" && v.liters > 0) patch.liters = v.liters;
      if (typeof v.amount === "number" && v.amount > 0) patch.amount = v.amount;
      if (typeof v.odometer === "number" && v.odometer > 0) patch.odometer = Math.round(v.odometer);
      if (typeof v.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.date)) patch.date = v.date;
      if (typeof v.time === "string" && /^\d{1,2}:\d{2}/.test(v.time)) patch.time = v.time.padStart(5, "0").slice(0, 5);
      const read = typeof v.product === "string" ? fuelFromProduct(v.product) : null;
      if (read) patch.fuel = read;
      if (r.doc) patch.documents = { ...f.documents, [String(r.doc.id)]: { title: r.doc.title || "Lieferschein", added: todayIso() } };
      const name = typeof v.station === "string" ? v.station : "";
      const address = typeof v.address === "string" ? v.address : "";
      if (name || address) {
        // Find it nearby to get the current price (only if location was allowed before).
        const allowed = await navigator.permissions?.query({ name: "geolocation" }).then((p) => p.state === "granted").catch(() => false);
        const list = stations ?? (canSearch && allowed ? await search() : []);
        const m = matchStation(name, address, list);
        patch.station = m ? toStation(m) : { id: "", name, address };
      }
      set(patch);
      setMsg(r.warnings.length ? r.warnings.join(" ") : t("w.fuel.up.slipRead"));
    } catch (e) {
      setMsg(t("w.fuel.up.slipError", { error: (e as Error).message }));
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const valid = !!f.card && ((f.amount ?? 0) > 0 || (f.liters ?? 0) > 0);
  // Last reading of this vehicle before this fill-up (hint and plausibility check).
  const lastKm =
    project.fuelUps
      .filter((x) => x.id !== f.id && x.vehicle && x.vehicle === f.vehicle && x.odometer && `${x.date} ${x.time}` <= `${f.date} ${f.time}`)
      .reduce<number | null>((m, x) => Math.max(m ?? 0, x.odometer!), null) ?? null;
  const docCount = Object.keys(f.documents ?? {}).length;

  return (
    <Sheet title={isNew ? t("w.fuel.up.new") : t("w.fuel.up.edit")} submit={t("w.fuel.save")} valid={valid} onClose={onClose} onSubmit={() => onSave(f)}>
      {project.fuelCards.length > 1 && (
        <label className="field">
          <span>{t("w.fuel.up.card")}</span>
          <select value={f.card} onChange={(e) => set({ card: e.target.value, vehicle: project.fuelCards.find((c) => c.id === e.target.value)?.defaultVehicle ?? f.vehicle })}>
            {project.fuelCards.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {project.vehicles.length > 1 && (
        <div className="quick-chips">
          {project.vehicles.map((v) => (
            <button type="button" key={v.id} className={`chip ${f.vehicle === v.id ? "active" : ""}`} onClick={() => set({ vehicle: v.id, fuel: v.fuel })}>
              {v.name}
            </button>
          ))}
        </div>
      )}

      <div className="segmented" role="radiogroup" aria-label={t("w.fuel.fuel")}>
        {FUELS().map((x) => (
          <button type="button" key={x.value} role="radio" aria-checked={fuel === x.value} className={fuel === x.value ? "active" : ""} onClick={() => set({ fuel: x.value })}>
            {x.label}
          </button>
        ))}
      </div>

      <div className="field">
        <span>{t("w.fuel.up.station")}</span>
        {f.station.name ? (
          <div className="station-edit">
            <div className="form-row">
              <input
                aria-label={t("w.fuel.up.stationName")}
                value={f.station.name}
                onChange={(e) => set({ station: { ...f.station, name: e.target.value, id: "", lat: null, lng: null } })}
              />
              <input
                aria-label={t("w.fuel.up.stationAddress")}
                placeholder={t("w.fuel.up.addressPh")}
                value={f.station.address}
                onChange={(e) => set({ station: { ...f.station, address: e.target.value, id: "", lat: null, lng: null } })}
              />
            </div>
            <span className="muted small">
              {f.station.lat != null ? t("w.fuel.up.onMap") : t("w.fuel.up.byAddress")} ·{" "}
              <button type="button" className="link small" onClick={() => set({ station: { id: "", name: "", address: "" } })}>
                {t("w.fuel.up.otherStation")}
              </button>
            </span>
          </div>
        ) : (
          <>
            <div className="quick-chips">
              {canSearch && (
                <button type="button" className="chip" disabled={searching} onClick={search}>
                  {searching ? t("w.fuel.searching") : t("w.fuel.up.nearby")}
                </button>
              )}
              {recent.map((s: Station) => (
                <button type="button" key={s.id || s.name} className="chip" onClick={() => set({ station: s })}>
                  {s.name}
                </button>
              ))}
            </div>
            <input
              placeholder={canSearch ? t("w.fuel.up.searchPh") : t("w.fuel.up.stationName")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
            />
            {finding && <span className="muted small">{t("w.fuel.searching")}</span>}
            {query.trim().length >= 2 && !finding && (
              <button type="button" className="link small" onClick={() => set({ station: splitStation(query) })}>
                {t("w.fuel.up.useTyped", { query: query.trim() })}
              </button>
            )}
          </>
        )}
        {shown && !f.station.name && shown.length > 0 && (
          <div className="station-list">
            {shown.map((s) => {
              const p = priceFor(s, fuel);
              const all = !fuel
                ? [s.e10 && `E10 ${s.e10.toFixed(3)}`, s.e5 && `E5 ${s.e5.toFixed(3)}`, s.diesel && `Diesel ${s.diesel.toFixed(3)}`].filter(Boolean).join(" · ")
                : null;
              return (
                <button type="button" key={s.id} className="station-row" onClick={() => pick(s)}>
                  <span>
                    <strong>{stationLabel(s)}</strong>
                    <span className="muted small">
                      {s.address}
                      {hits ? "" : ` · ${s.dist.toLocaleString(formatLocale())} km${s.isOpen ? "" : ` · ${t("w.fuel.closed")}`}`}
                    </span>
                  </span>
                  {p && <span className="mono">{p.toLocaleString(formatLocale(), { minimumFractionDigits: 3 })} €</span>}
                  {all && <span className="mono small muted">{all.replace(/\./g, ",")}</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="form-row">
        <label className="field">
          <span>{t("w.fuel.up.amount")}</span>
          <AmountInput allowEmpty value={f.amount ?? null} placeholder={t("w.fuel.up.amountPh")} onChange={(v) => set({ amount: v })} />
        </label>
        <label className="field">
          <span>{t("w.fuel.up.liters")}</span>
          <AmountInput allowEmpty value={f.liters ?? null} onChange={(v) => set({ liters: v })} />
        </label>
      </div>
      {suggestion && !f.amount && (
        <p className="hint">
          {t("w.fuel.up.suggestion", { amount: money(suggestion), price: price!.toLocaleString(formatLocale(), { minimumFractionDigits: 3 }) })}{" "}
          <button type="button" className="link" onClick={() => set({ amount: suggestion })}>
            {t("w.fuel.up.apply")}
          </button>
        </p>
      )}
      {!f.amount && !suggestion && (f.liters ?? 0) > 0 && <p className="muted small">{t("w.fuel.up.noAmount")}</p>}

      <label className="field">
        <span>{t("w.fuel.up.odometer")}</span>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={f.odometer ?? ""}
          placeholder={lastKm ? t("w.fuel.up.odometerLast", { km: lastKm.toLocaleString(formatLocale()) }) : t("w.fuel.up.odometerPh")}
          onChange={(e) => set({ odometer: e.target.value === "" ? null : Math.round(Number(e.target.value)) })}
        />
      </label>
      {f.odometer != null && lastKm != null && f.odometer < lastKm && (
        <p className="hint">{t("w.fuel.up.odometerLower", { km: lastKm.toLocaleString(formatLocale()) })}</p>
      )}

      <div className="form-row">
        <label className="field">
          <span>{t("w.fuel.up.date")}</span>
          <DateInput value={f.date} onChange={(v) => v && set({ date: v })} />
        </label>
        <label className="field">
          <span>{t("w.fuel.up.time")}</span>
          <input type="time" value={f.time} onChange={(e) => set({ time: e.target.value })} />
        </label>
      </div>

      {paperless && (
        <>
          <input ref={fileRef} type="file" accept="image/*,application/pdf" hidden onChange={(e) => e.target.files?.[0] && readSlip(e.target.files[0])} />
          <button type="button" className="upload-btn" disabled={reading} onClick={() => fileRef.current?.click()}>
            {reading ? t("w.fuel.up.reading") : docCount ? t("w.fuel.up.slipLinked") : t("w.fuel.up.slipButton")}
          </button>
        </>
      )}
      {msg && <p className="muted small">{msg}</p>}
      {!isNew && onDelete && (
        <button type="button" className="link danger" onClick={onDelete}>
          {t("w.fuel.up.delete")}
        </button>
      )}
      {!isNew && <p className="muted small">{t("w.fuel.up.booked", { month: fmtDate(f.date).slice(3) })}</p>}
    </Sheet>
  );
}
