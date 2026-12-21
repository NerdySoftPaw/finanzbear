import { useEffect, useRef, useState, type ReactNode } from "react";
import { AmountInput, AccountField, OwnerSelect } from "../components/Fields";
import { EmptyState } from "../components/Mascot";
import { Sheet } from "../components/SavingsList";
import { confirmDialog } from "../platform";
import type { CardStatus, FuelCard, FuelType, FuelUp, Project, Summary, Vehicle } from "../types";
import { fmtDate, JOINT_OR, money, newId, ownerOptions } from "./util";
import { currentMonth, formatLocale } from "../util";
import { locate, monthOf, splitStation, stationKey } from "./api";
import { FuelMap, vehicleColor } from "./FuelMap";
import { Prices } from "./Prices";
import { fuelChecks } from "./checks";
import { toStation } from "./api";
import { usePaperless } from "../paperless";
import { FuelUpDialog, newFuelUp } from "./FuelUpDialog";

const FUELS: { value: FuelType; label: string }[] = [
  { value: "e10", label: "Super E10" },
  { value: "e5", label: "Super E5" },
  { value: "diesel", label: "Diesel" },
  { value: "other", label: "Sonstiges" },
];
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const monthName = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** Limit bar and next debit of a fuel card (also used on the overview). */
export function CardTile({ status, onClick, actions }: { status: CardStatus; onClick?: () => void; actions?: ReactNode }) {
  const c = status.current;
  const over = status.ratio !== null && status.ratio > 1;
  const warn = status.ratio !== null && status.ratio > 0.85;
  return (
    <div className={`card fuel-card ${onClick ? "clickable" : ""}`} onClick={onClick}>
      <div className="fuel-card-head">
        <span className="grow">
          <strong>{status.name}</strong>
          <span className="muted small">{monthName(c.month)}</span>
        </span>
        {actions && (
          <span className="actions-inline tile-actions top" onClick={(e) => e.stopPropagation()}>
            {actions}
          </span>
        )}
      </div>
      <div className="fuel-amount">
        <strong className="mono">{money(c.spent)}</strong>
        {status.limit > 0 && <span className="muted"> von {money(status.limit)}</span>}
      </div>
      {status.ratio !== null && (
        <div className="bar" role="progressbar" aria-valuenow={Math.round(status.ratio * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div className={over ? "bar-over" : warn ? "bar-warn" : ""} style={{ width: `${Math.min(100, status.ratio * 100)}%` }} />
        </div>
      )}
      <div className="small fuel-meta">
        {status.remaining !== null && (
          <span className={over ? "error" : ""}>{over ? `${money(-status.remaining)} über dem Limit` : `noch ${money(status.remaining)} frei`}</span>
        )}
        <span className="muted">
          {c.count} × getankt{c.missing > 0 && <span className="warn-text"> · {c.missing} ohne Betrag</span>}
        </span>
      </div>
      <div className="small muted">
        Abbuchung {fmtDate(c.debitDate)}: {money(c.spent)}
        {status.previous.spent > 0 && ` · ${MONTHS[Number(status.previous.month.slice(5)) - 1]}: ${money(status.previous.spent)} am ${fmtDate(status.previous.debitDate)}`}
      </div>
      {actions && (
        <span className="actions-inline tile-actions bottom" onClick={(e) => e.stopPropagation()}>
          {actions}
        </span>
      )}
    </div>
  );
}

type FuelTab = "list" | "prices" | "vehicles";
const TAB_KEY = "finanzbear.fuel.tab";
const FUEL_TABS: { id: FuelTab; label: string }[] = [
  { id: "list", label: "Tankvorgänge" },
  { id: "prices", label: "Preise" },
  { id: "vehicles", label: "Fahrzeuge" },
];

export function FuelView({ project, summary, onChange }: { project: Project; summary: Summary | null; onChange: (p: Project) => void }) {
  const [card, setCard] = useState<{ c: FuelCard; isNew: boolean } | null>(null);
  const [vehicle, setVehicle] = useState<{ v: Vehicle; isNew: boolean } | null>(null);
  const [fuelUp, setFuelUp] = useState<{ f: FuelUp; isNew: boolean } | null>(null);
  const [openCard, setOpenCard] = useState<string | null>(project.fuelCards[0]?.id ?? null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState<FuelTab>(() => {
    try {
      const t = localStorage.getItem(TAB_KEY);
      return t === "prices" || t === "vehicles" ? t : "list";
    } catch {
      return "list";
    }
  });
  const chooseTab = (t: FuelTab) => {
    setTab(t);
    try {
      localStorage.setItem(TAB_KEY, t);
    } catch {
      /* ignore */
    }
  };
  const paperless = usePaperless();
  const toggleMonth = (m: string) =>
    setExpanded((x) => {
      const n = new Set(x);
      if (n.has(m)) n.delete(m);
      else n.add(m);
      return n;
    });
  const status = new Map(summary?.fuelCards.map((s) => [s.id, s]) ?? []);
  const vstatus = new Map(summary?.vehicles.map((s) => [s.id, s]) ?? []);

  // Older fill-ups (delivery note, typed by hand) get coordinates once, one station at a time.
  const tried = useRef(new Set<string>());
  const latest = useRef(project);
  latest.current = project;
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  useEffect(() => {
    // Missing position – or found by address before the postcode check (could be a namesake street elsewhere).
    const needs = (s: (typeof project.fuelUps)[number]["station"]) => !!s.name && (s.lat == null || (!s.id && (s.geo ?? 0) < 2));
    const todo = [...new Map(project.fuelUps.filter((f) => needs(f.station)).map((f) => [stationKey(f.station), f.station])).entries()].filter(
      ([key]) => !tried.current.has(key),
    );
    if (todo.length === 0) return;
    todo.forEach(([key]) => tried.current.add(key));
    // Not cancelled by re-renders (each hit changes the project) – only by leaving the tab.
    void (async () => {
      // One after another (the server spaces address lookups anyway); not found = skipped.
      for (const [key, station] of todo) {
        // Typed as "Name, Straße, PLZ Ort": split so the address can be found.
        const split = !station.address.trim() ? splitStation(station.name) : station;
        const pos = await locate(split);
        if (!mounted.current) return;
        if (!pos && split.address === station.address && station.lat == null) continue;
        const p = latest.current;
        // Not found: better no point than a wrong one ("ohne Ort – korrigieren").
        const place = pos ? { ...pos, geo: station.id ? 0 : 2 } : { lat: null, lng: null, geo: 2 };
        onChange({
          ...p,
          fuelUps: p.fuelUps.map((f) =>
            stationKey(f.station) === key && needs(f.station) ? { ...f, station: { ...f.station, name: split.name, address: split.address, ...place } } : f,
          ),
        });
      }
    })();
  }, [project.fuelUps, onChange]);

  const saveCard = (c: FuelCard) => {
    const exists = project.fuelCards.some((x) => x.id === c.id);
    onChange({ ...project, fuelCards: exists ? project.fuelCards.map((x) => (x.id === c.id ? c : x)) : [...project.fuelCards, c] });
    setCard(null);
  };
  const saveVehicle = (v: Vehicle) => {
    const exists = project.vehicles.some((x) => x.id === v.id);
    onChange({ ...project, vehicles: exists ? project.vehicles.map((x) => (x.id === v.id ? v : x)) : [...project.vehicles, v] });
    setVehicle(null);
  };
  const saveFuelUp = (f: FuelUp) => {
    const exists = project.fuelUps.some((x) => x.id === f.id);
    onChange({ ...project, fuelUps: exists ? project.fuelUps.map((x) => (x.id === f.id ? f : x)) : [...project.fuelUps, f] });
    setFuelUp(null);
  };

  const selected = openCard ?? project.fuelCards[0]?.id ?? null;
  const vehicles = (
    <div className="vehicle-list">
      {project.vehicles.length === 0 && <p className="muted">Noch kein Fahrzeug – leg eins an, dann siehst du Kosten und Verbrauch pro Auto.</p>}
      {project.vehicles.map((v) => {
        const s = vstatus.get(v.id);
        const max = Math.max(1, ...(s?.months ?? []).map((m) => m.spent));
        return (
          <div key={v.id} className="card vehicle-card">
            <div className="vehicle-head">
              <span className="grow">
                <strong className="vehicle-tag">
                  <span className="dot" style={{ background: vehicleColor(project, v.id) }} />
                  {v.name}
                </strong>
                <span className="muted small">
                  {[v.plate, FUELS.find((x) => x.value === v.fuel)?.label, s?.lastOdometer ? `${s.lastOdometer.toLocaleString(formatLocale())} km` : null].filter(Boolean).join(" · ")}
                </span>
              </span>
              <button onClick={() => setVehicle({ v, isNew: false })}>Bearbeiten</button>
            </div>
            <div className="kv-grid">
              <div className="kv">
                <span>Diesen Monat</span>
                <strong className="mono">{money(s?.spent ?? 0)}</strong>
              </div>
              <div className="kv">
                <span>Verbrauch</span>
                <strong className="mono">{s?.consumption ? `${s.consumption.toLocaleString(formatLocale())} l/100 km` : "–"}</strong>
              </div>
              <div className="kv">
                <span>Kosten</span>
                <strong className="mono">{s?.costPer100km ? `${money(s.costPer100km)} / 100 km` : "–"}</strong>
              </div>
              <div className="kv">
                <span>Ø Preis</span>
                <strong className="mono">{s?.avgPrice ? `${s.avgPrice.toLocaleString(formatLocale(), { minimumFractionDigits: 3 })} €/l` : "–"}</strong>
              </div>
            </div>
            {s && s.months.some((m) => m.spent > 0) && (
              <div className="month-bars" aria-label="Tankkosten der letzten sechs Monate">
                {s.months.map((m) => (
                  <div key={m.month} className="month-bar" title={`${monthName(m.month)}: ${money(m.spent)}`}>
                    <span className="mono small">{m.spent > 0 ? Math.round(m.spent) : ""}</span>
                    <div style={{ height: `${Math.max(2, (m.spent / max) * 56)}px`, background: vehicleColor(project, v.id) }} />
                    <span className="muted small">{monthName(m.month).slice(0, 3)}</span>
                  </div>
                ))}
              </div>
            )}
            {!s?.consumption && <p className="muted small">Für den Verbrauch beim Tanken den Kilometerstand eintragen (mindestens zweimal).</p>}
            {v.priceAlert ? <p className="small">Preis-Alarm: höchstens {v.priceAlert.toLocaleString(formatLocale(), { minimumFractionDigits: 2 })} €/l</p> : null}
          </div>
        );
      })}
    </div>
  );
  const fuelChecksList = fuelChecks(project, summary, !!paperless);

  return (
    <div className="panel fuel-view">
      <div className="panel-head" data-tour="fuel-add">
        <div className="chips">
          {project.fuelCards.length > 1 &&
            project.fuelCards.map((c) => (
              <button key={c.id} className={`chip ${selected === c.id ? "active" : ""}`} onClick={() => setOpenCard(c.id)}>
                {c.name}
              </button>
            ))}
          {project.fuelCards.length <= 1 && <span className="muted small">Tankkarten werden einmal im Monat gesammelt abgebucht.</span>}
        </div>
        <span className="actions-inline">
          <button onClick={() => setVehicle({ v: { id: newId(), name: "", plate: "", fuel: "e10", note: "" }, isNew: true })}>+ Fahrzeug</button>
          <button
            onClick={() =>
              setCard({
                c: { id: newId(), name: "", provider: "", owner: JOINT_OR(project), limit: 0, debitDay: 10, defaultVehicle: project.vehicles[0]?.id ?? null, note: "" },
                isNew: true,
              })
            }
          >
            + Tankkarte
          </button>
        </span>
      </div>

      {project.fuelCards.length === 0 && (
        <EmptyState pose="coins">Noch keine Tankkarte. Leg z. B. deine Hoyer Card mit Limit und Abbuchungstag an – Fahrzeuge kannst du danach zuordnen.</EmptyState>
      )}

      {project.fuelCards.map((c) => {
        if (selected !== c.id) return null;
        const s = status.get(c.id);
        const ups = project.fuelUps.filter((f) => f.card === c.id).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
        const now = currentMonth();
        const older = [...new Set(ups.map(monthOf))].filter((m) => m < now);
        const newFuelUpFor = () => setFuelUp({ f: { ...newFuelUp(project), card: c.id, vehicle: c.defaultVehicle ?? newFuelUp(project).vehicle }, isNew: true });
        const rows = (list: FuelUp[], m: string) => (
          <div className="list-card">
            {list.map((f) => {
              const v = project.vehicles.find((x) => x.id === f.vehicle);
              const fuel = FUELS.find((x) => x.value === (f.fuel ?? v?.fuel))?.label;
              const docs = Object.keys(f.documents ?? {}).length;
              return (
                <button key={f.id} className="list-row" onClick={() => setFuelUp({ f, isNew: false })}>
                  <span className="date-tile">
                    <strong>{f.date.slice(8, 10)}</strong>
                    <span>{f.time || monthName(m).slice(0, 3).toUpperCase()}</span>
                  </span>
                  <span className="grow">
                    <span className="row-title">{f.station.name || "–"}</span>
                    <span className="muted small fuel-sub">
                      {v && (
                        <span className="vehicle-tag">
                          <span className="dot" style={{ background: vehicleColor(project, v.id) }} />
                          {v.name}
                        </span>
                      )}
                      {[f.liters ? `${f.liters.toLocaleString(formatLocale())} l` : null, fuel].filter(Boolean).join(" · ")}
                      {docs > 0 && <span className="badge">Beleg</span>}
                    </span>
                  </span>
                  <span className="row-amount">
                    <strong className={`mono ${f.amount ? "" : "warn-text"}`}>{f.amount ? money(f.amount) : "Betrag fehlt"}</strong>
                    {f.amount && f.liters ? (
                      <span className="muted small mono">
                        {(f.amount / f.liters).toLocaleString(formatLocale(), { minimumFractionDigits: 3, maximumFractionDigits: 3 })} €/l
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        );
        const totals = (list: FuelUp[]) => ({
          sum: list.reduce((a, f) => a + (f.amount ?? 0), 0),
          liters: list.reduce((a, f) => a + (f.liters ?? 0), 0),
        });
        const current = ups.filter((f) => monthOf(f) === now);
        const cur = totals(current);
        return (
          <div key={c.id} className="fuel-layout">
            {s && (
              <div data-tour="fuel-cards">
                <CardTile
                  status={s}
                  actions={
                    <>
                      <button onClick={() => setCard({ c, isNew: false })}>Bearbeiten</button>
                      <button
                        className="primary"
                        onClick={() => setFuelUp({ f: { ...newFuelUp(project), card: c.id, vehicle: c.defaultVehicle ?? newFuelUp(project).vehicle }, isNew: true })}
                      >
                        + Getankt
                      </button>
                    </>
                  }
                />
              </div>
            )}
            <div className="segmented fuel-tabs" role="tablist">
              {FUEL_TABS.map((t) => (
                <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "active" : ""} onClick={() => chooseTab(t.id)}>
                  {t.label}
                  {t.id === "list" && fuelChecksList.length > 0 && <span className="step-n">{fuelChecksList.length}</span>}
                </button>
              ))}
            </div>
            {tab === "list" && (
              <section className="fuel-list">
                {fuelChecksList.length > 0 && (
                  <div className="todo-list fuel-checks">
                    {fuelChecksList.map((k) => (
                      <div key={k.key} className="todo">
                        <div className="todo-row">
                          <span className={`tone-tile tone-${k.tone}`}>!</span>
                          <span className="grow">
                            <strong>{k.title}</strong>
                            <span className="muted small">{k.sub}</span>
                          </span>
                          {k.fuelUps[0] && (
                            <button className="soft" onClick={() => setFuelUp({ f: k.fuelUps[0], isNew: false })}>
                              Öffnen
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <div className="entry-group fuel-month-group">
                  <div className="group-head">
                    <span className="eyebrow accent-text">{monthName(now)}</span>
                    <span className="muted small">
                      {cur.liters > 0 && `${cur.liters.toLocaleString(formatLocale(), { maximumFractionDigits: 1 })} l · `}
                      <strong className="mono">{money(cur.sum)}</strong> · Abbuchung {fmtDate(debit(c, now)).slice(0, 6)}
                    </span>
                  </div>
                  {current.length > 0 ? (
                    rows(current, now)
                  ) : (
                    <div className="empty-month">
                      <span className="muted">Im {monthName(now).split(" ")[0]} noch nicht getankt.</span>
                      <button className="soft" onClick={newFuelUpFor}>
                        + Getankt
                      </button>
                    </div>
                  )}
                </div>

                {older.length > 0 && (
                  <div className="entry-group fuel-older">
                    <div className="group-head">
                      <span className="eyebrow">Frühere Monate</span>
                    </div>
                    <div className="list-card">
                      {older.map((m) => {
                        const list = ups.filter((f) => monthOf(f) === m);
                        const t = totals(list);
                        const open = expanded.has(m);
                        const debitDate = debit(c, m);
                        return (
                          <div key={m} className={`older-month ${open ? "open" : ""}`}>
                            <button className="list-row" onClick={() => toggleMonth(m)} aria-expanded={open}>
                              <span className="grow">
                                <span className="row-title">{monthName(m)}</span>
                                <span className="muted small">
                                  {list.length}× getankt{t.liters > 0 && ` · ${t.liters.toLocaleString(formatLocale(), { maximumFractionDigits: 1 })} l`} ·{" "}
                                  {`Abbuchung ${fmtDate(debitDate).slice(0, 6)}`}
                                </span>
                              </span>
                              <span className="row-amount">
                                <strong className="mono">{money(t.sum)}</strong>
                              </span>
                              <span className="chev">{open ? "▾" : "›"}</span>
                            </button>
                            {open && <div className="older-rows">{rows(list, m)}</div>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                            </section>
            )}
            {tab === "prices" && (
              <section className="fuel-prices">
                <Prices
                  project={project}
                  onTanken={(st) =>
                    setFuelUp({ f: { ...newFuelUp(project), card: c.id, vehicle: c.defaultVehicle ?? newFuelUp(project).vehicle, station: toStation(st) }, isNew: true })
                  }
                  onVehicle={saveVehicle}
                />
                {project.fuelUps.length > 0 && <FuelMap project={project} card={selected} onFix={(f) => setFuelUp({ f, isNew: false })} />}
              </section>
            )}
            {tab === "vehicles" && vehicles}
          </div>
        );
      })}
      {project.fuelCards.length === 0 && project.vehicles.length > 0 && vehicles}

      {card && (
        <CardDialog
          project={project}
          initial={card.c}
          isNew={card.isNew}
          onSave={saveCard}
          onClose={() => setCard(null)}
          onDelete={async () => {
            const n = project.fuelUps.filter((f) => f.card === card.c.id).length;
            if (await confirmDialog(`„${card.c.name}“ löschen?${n ? ` Die ${n} Tankvorgänge werden mit gelöscht.` : ""}`)) {
              onChange({ ...project, fuelCards: project.fuelCards.filter((x) => x.id !== card.c.id), fuelUps: project.fuelUps.filter((f) => f.card !== card.c.id) });
              setCard(null);
            }
          }}
        />
      )}
      {vehicle && (
        <VehicleDialog
          initial={vehicle.v}
          isNew={vehicle.isNew}
          onSave={saveVehicle}
          onClose={() => setVehicle(null)}
          onDelete={async () => {
            if (await confirmDialog(`„${vehicle.v.name}“ löschen? Tankvorgänge bleiben erhalten.`)) {
              onChange({
                ...project,
                vehicles: project.vehicles.filter((x) => x.id !== vehicle.v.id),
                fuelUps: project.fuelUps.map((f) => (f.vehicle === vehicle.v.id ? { ...f, vehicle: null } : f)),
              });
              setVehicle(null);
            }
          }}
        />
      )}
      {fuelUp && (
        <FuelUpDialog
          project={project}
          initial={fuelUp.f}
          isNew={fuelUp.isNew}
          onSave={saveFuelUp}
          onClose={() => setFuelUp(null)}
          onDelete={async () => {
            if (await confirmDialog("Tankvorgang löschen?")) {
              onChange({ ...project, fuelUps: project.fuelUps.filter((x) => x.id !== fuelUp.f.id) });
              setFuelUp(null);
            }
          }}
        />
      )}
    </div>
  );
}

function debit(c: FuelCard, ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const last = new Date(ny, nm, 0).getDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(Math.max(1, c.debitDay), last)).padStart(2, "0")}`;
}

function CardDialog({
  project,
  initial,
  isNew,
  onSave,
  onDelete,
  onClose,
}: {
  project: Project;
  initial: FuelCard;
  isNew: boolean;
  onSave: (c: FuelCard) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [c, setC] = useState(initial);
  const set = (patch: Partial<FuelCard>) => setC((x) => ({ ...x, ...patch }));
  return (
    <Sheet title={isNew ? "Tankkarte anlegen" : "Tankkarte bearbeiten"} submit={isNew ? "Anlegen" : "Speichern"} valid={c.name.trim() !== ""} onClose={onClose} onSubmit={() => onSave({ ...c, name: c.name.trim() })}>
      <div className="form-row">
        <label className="field">
          <span>Name</span>
          <input autoFocus={isNew} value={c.name} placeholder="z. B. Hoyer Card" onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          <span>Name auf dem Kontoauszug</span>
          <input value={c.provider} placeholder="z. B. Hoyer" onChange={(e) => set({ provider: e.target.value })} />
        </label>
      </div>
      <div className="form-row">
        <label className="field">
          <span>Limit pro Monat (optional)</span>
          <AmountInput allowEmpty value={c.limit || null} onChange={(v) => set({ limit: v ?? 0 })} />
        </label>
        <label className="field">
          <span>Abbuchung am … des Folgemonats</span>
          <input
            inputMode="numeric"
            value={c.debitDay}
            onChange={(e) => {
              const n = parseInt(e.target.value, 10);
              set({ debitDay: Number.isFinite(n) ? Math.min(31, Math.max(1, n)) : 1 });
            }}
          />
        </label>
      </div>
      <div className="form-row">
        <label className="field">
          <span>Wer zahlt</span>
          <OwnerSelect value={c.owner} options={ownerOptions(project)} onChange={(owner) => set({ owner })} />
        </label>
        <AccountField project={project} owner={c.owner} value={c.account} onChange={(account) => set({ account })} label="Abgebucht von" />
        <label className="field">
          <span>Standard-Fahrzeug</span>
          <select value={c.defaultVehicle ?? ""} onChange={(e) => set({ defaultVehicle: e.target.value || null })}>
            <option value="">–</option>
            {project.vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="muted small">Alles vom 1. bis zum Monatsletzten wird zusammen am {c.debitDay}. des Folgemonats abgebucht – so steht es auch im Plan und im Kontoabgleich.</p>
      {!isNew && (
        <button type="button" className="link danger" onClick={onDelete}>
          Tankkarte löschen
        </button>
      )}
    </Sheet>
  );
}

function VehicleDialog({
  initial,
  isNew,
  onSave,
  onDelete,
  onClose,
}: {
  initial: Vehicle;
  isNew: boolean;
  onSave: (v: Vehicle) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [v, setV] = useState(initial);
  const set = (patch: Partial<Vehicle>) => setV((x) => ({ ...x, ...patch }));
  return (
    <Sheet title={isNew ? "Fahrzeug anlegen" : "Fahrzeug bearbeiten"} submit={isNew ? "Anlegen" : "Speichern"} valid={v.name.trim() !== ""} onClose={onClose} onSubmit={() => onSave({ ...v, name: v.name.trim() })}>
      <div className="form-row">
        <label className="field">
          <span>Name</span>
          <input autoFocus={isNew} value={v.name} placeholder="z. B. Golf" onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          <span>Kennzeichen (optional)</span>
          <input value={v.plate} onChange={(e) => set({ plate: e.target.value })} />
        </label>
      </div>
      <label className="field">
        <span>Kraftstoff</span>
        <select value={v.fuel} onChange={(e) => set({ fuel: e.target.value as FuelType })}>
          {FUELS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
      <p className="muted small">Der Kraftstoff bestimmt, welcher Preis beim Tanken vorgeschlagen wird.</p>
      {!isNew && (
        <button type="button" className="link danger" onClick={onDelete}>
          Fahrzeug löschen
        </button>
      )}
    </Sheet>
  );
}

/** Pending/next debits of the fuel cards (shown on the costs tab). */
export function FuelDebits({ project, summary, onOpen }: { project: Project; summary: Summary | null; onOpen?: () => void }) {
  const rows = (summary?.fuelCards ?? []).flatMap((c) =>
    [c.previous, c.current].filter((m) => m.spent > 0 || m.count > 0).map((m) => ({ card: c, m })),
  );
  if (rows.length === 0) return null;
  const owner = (id: string) => ownerOptions(project).find((o) => o.value === id)?.label ?? id;
  return (
    <section className="fuel-debits">
      <h4 className="form-h">Tankkarten-Abbuchungen</h4>
      {rows.map(({ card, m }) => (
        <button key={`${card.id}:${m.month}`} className="fuel-row" onClick={onOpen}>
          <span className="fuel-when">{fmtDate(m.debitDate)}</span>
          <span className="fuel-where">
            {card.name} {MONTHS[Number(m.month.slice(5, 7)) - 1]}
            <span className="muted small">
              {owner(card.owner)} · {m.count} × getankt{m.missing > 0 ? ` · ${m.missing} ohne Betrag` : ""}
              {m.month === card.current.month ? " · läuft noch" : ""}
            </span>
          </span>
          <span className="mono">{money(m.spent)}</span>
        </button>
      ))}
      <p className="muted small">Sammelabbuchung im Folgemonat – sie zählt im Plan im Monat der Abbuchung.</p>
    </section>
  );
}
