import { useEffect, useRef, useState, type ReactNode } from "react";
import { AmountInput, AccountField, OwnerSelect } from "../components/Fields";
import { EmptyState } from "../components/Mascot";
import { Sheet } from "../components/SavingsList";
import { confirmDialog } from "../platform";
import type { CardStatus, FuelCard, FuelType, FuelUp, Project, Summary, Vehicle } from "../types";
import { fmtDate, JOINT_OR, money, newId, ownerOptions } from "./util";
import { currentMonth, formatLocale, months, monthsLong } from "../util";
import { t } from "../i18n";
import { locate, monthOf, splitStation, stationKey } from "./api";
import { FuelMap, vehicleColor } from "./FuelMap";
import { Prices } from "./Prices";
import { fuelChecks } from "./checks";
import { toStation } from "./api";
import { usePaperless } from "../paperless";
import { FuelUpDialog, newFuelUp } from "./FuelUpDialog";

const FUELS = (): { value: FuelType; label: string }[] => [
  { value: "e10", label: "Super E10" },
  { value: "e5", label: "Super E5" },
  { value: "diesel", label: "Diesel" },
  { value: "other", label: t("w.fuel.type.other") },
];
/** Long month name of "YYYY-MM" (current language). */
const monthOnly = (ym: string) => monthsLong()[Number(ym.slice(5, 7)) - 1];
/** Short month name of "YYYY-MM" (current language). */
const monthShort = (ym: string) => months()[Number(ym.slice(5, 7)) - 1];
const monthName = (ym: string) => `${monthOnly(ym)} ${ym.slice(0, 4)}`;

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
        {status.limit > 0 && <span className="muted"> {t("w.fuel.card.of", { amount: money(status.limit) })}</span>}
      </div>
      {status.ratio !== null && (
        <div className="bar" role="progressbar" aria-valuenow={Math.round(status.ratio * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div className={over ? "bar-over" : warn ? "bar-warn" : ""} style={{ width: `${Math.min(100, status.ratio * 100)}%` }} />
        </div>
      )}
      <div className="small fuel-meta">
        {status.remaining !== null && (
          <span className={over ? "error" : ""}>{over ? t("w.fuel.card.overLimit", { amount: money(-status.remaining) }) : t("w.fuel.card.left", { amount: money(status.remaining) })}</span>
        )}
        <span className="muted">
          {t("w.fuel.countSpaced", { count: c.count })}{c.missing > 0 && <span className="warn-text"> · {t("w.fuel.missingAmount", { count: c.missing })}</span>}
        </span>
      </div>
      <div className="small muted">
        {t("w.fuel.card.debitAmount", { date: fmtDate(c.debitDate), amount: money(c.spent) })}
        {status.previous.spent > 0 &&
          ` · ${t("w.fuel.card.previous", { month: monthOnly(status.previous.month), amount: money(status.previous.spent), date: fmtDate(status.previous.debitDate) })}`}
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
const FUEL_TABS: FuelTab[] = ["list", "prices", "vehicles"];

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
      {project.vehicles.length === 0 && <p className="muted">{t("w.fuel.vehicles.empty")}</p>}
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
                  {[v.plate, FUELS().find((x) => x.value === v.fuel)?.label, s?.lastOdometer ? `${s.lastOdometer.toLocaleString(formatLocale())} km` : null].filter(Boolean).join(" · ")}
                </span>
              </span>
              <button onClick={() => setVehicle({ v, isNew: false })}>{t("w.fuel.edit")}</button>
            </div>
            <div className="kv-grid">
              <div className="kv">
                <span>{t("w.fuel.vehicles.thisMonth")}</span>
                <strong className="mono">{money(s?.spent ?? 0)}</strong>
              </div>
              <div className="kv">
                <span>{t("w.fuel.vehicles.consumption")}</span>
                <strong className="mono">{s?.consumption ? `${s.consumption.toLocaleString(formatLocale())} l/100 km` : "–"}</strong>
              </div>
              <div className="kv">
                <span>{t("w.fuel.vehicles.costs")}</span>
                <strong className="mono">{s?.costPer100km ? `${money(s.costPer100km)} / 100 km` : "–"}</strong>
              </div>
              <div className="kv">
                <span>{t("w.fuel.vehicles.avgPrice")}</span>
                <strong className="mono">{s?.avgPrice ? `${s.avgPrice.toLocaleString(formatLocale(), { minimumFractionDigits: 3 })} €/l` : "–"}</strong>
              </div>
            </div>
            {s && s.months.some((m) => m.spent > 0) && (
              <div className="month-bars" aria-label={t("w.fuel.vehicles.monthBars")}>
                {s.months.map((m) => (
                  <div key={m.month} className="month-bar" title={`${monthName(m.month)}: ${money(m.spent)}`}>
                    <span className="mono small">{m.spent > 0 ? Math.round(m.spent) : ""}</span>
                    <div style={{ height: `${Math.max(2, (m.spent / max) * 56)}px`, background: vehicleColor(project, v.id) }} />
                    <span className="muted small">{monthShort(m.month)}</span>
                  </div>
                ))}
              </div>
            )}
            {!s?.consumption && <p className="muted small">{t("w.fuel.vehicles.consumptionHint")}</p>}
            {v.priceAlert ? <p className="small">{t("w.fuel.vehicles.priceAlert", { price: v.priceAlert.toLocaleString(formatLocale(), { minimumFractionDigits: 2 }) })}</p> : null}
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
          {project.fuelCards.length <= 1 && <span className="muted small">{t("w.fuel.cardsHint")}</span>}
        </div>
        <span className="actions-inline">
          <button onClick={() => setVehicle({ v: { id: newId(), name: "", plate: "", fuel: "e10", note: "" }, isNew: true })}>{t("w.fuel.addVehicle")}</button>
          <button
            onClick={() =>
              setCard({
                c: { id: newId(), name: "", provider: "", owner: JOINT_OR(project), limit: 0, debitDay: 10, defaultVehicle: project.vehicles[0]?.id ?? null, note: "" },
                isNew: true,
              })
            }
          >
            {t("w.fuel.addCard")}
          </button>
        </span>
      </div>

      {project.fuelCards.length === 0 && (
        <EmptyState pose="coins">{t("w.fuel.emptyCards")}</EmptyState>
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
              const fuel = FUELS().find((x) => x.value === (f.fuel ?? v?.fuel))?.label;
              const docs = Object.keys(f.documents ?? {}).length;
              return (
                <button key={f.id} className="list-row" onClick={() => setFuelUp({ f, isNew: false })}>
                  <span className="date-tile">
                    <strong>{f.date.slice(8, 10)}</strong>
                    <span>{f.time || monthShort(m).toUpperCase()}</span>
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
                      {docs > 0 && <span className="badge">{t("w.fuel.receipt")}</span>}
                    </span>
                  </span>
                  <span className="row-amount">
                    <strong className={`mono ${f.amount ? "" : "warn-text"}`}>{f.amount ? money(f.amount) : t("w.fuel.amountMissing")}</strong>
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
                      <button onClick={() => setCard({ c, isNew: false })}>{t("w.fuel.edit")}</button>
                      <button
                        className="primary"
                        onClick={() => setFuelUp({ f: { ...newFuelUp(project), card: c.id, vehicle: c.defaultVehicle ?? newFuelUp(project).vehicle }, isNew: true })}
                      >
                        {t("w.fuel.addFuelUp")}
                      </button>
                    </>
                  }
                />
              </div>
            )}
            <div className="segmented fuel-tabs" role="tablist">
              {FUEL_TABS.map((id) => (
                <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => chooseTab(id)}>
                  {t(`w.fuel.tab.${id}`)}
                  {id === "list" && fuelChecksList.length > 0 && <span className="step-n">{fuelChecksList.length}</span>}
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
                              {t("w.fuel.open")}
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
                      <strong className="mono">{money(cur.sum)}</strong> · {t("w.fuel.debit", { date: fmtDate(debit(c, now)).slice(0, 6) })}
                    </span>
                  </div>
                  {current.length > 0 ? (
                    rows(current, now)
                  ) : (
                    <div className="empty-month">
                      <span className="muted">{t("w.fuel.emptyMonth", { month: monthOnly(now) })}</span>
                      <button className="soft" onClick={newFuelUpFor}>
                        {t("w.fuel.addFuelUp")}
                      </button>
                    </div>
                  )}
                </div>

                {older.length > 0 && (
                  <div className="entry-group fuel-older">
                    <div className="group-head">
                      <span className="eyebrow">{t("w.fuel.olderMonths")}</span>
                    </div>
                    <div className="list-card">
                      {older.map((m) => {
                        const list = ups.filter((f) => monthOf(f) === m);
                        const tot = totals(list);
                        const open = expanded.has(m);
                        const debitDate = debit(c, m);
                        return (
                          <div key={m} className={`older-month ${open ? "open" : ""}`}>
                            <button className="list-row" onClick={() => toggleMonth(m)} aria-expanded={open}>
                              <span className="grow">
                                <span className="row-title">{monthName(m)}</span>
                                <span className="muted small">
                                  {t("w.fuel.count", { count: list.length })}
                                  {tot.liters > 0 && ` · ${tot.liters.toLocaleString(formatLocale(), { maximumFractionDigits: 1 })} l`} ·{" "}
                                  {t("w.fuel.debit", { date: fmtDate(debitDate).slice(0, 6) })}
                                </span>
                              </span>
                              <span className="row-amount">
                                <strong className="mono">{money(tot.sum)}</strong>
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
            if (await confirmDialog(n ? t("w.fuel.confirm.deleteCardWithUps", { name: card.c.name, count: n }) : t("w.fuel.confirm.deleteCard", { name: card.c.name }))) {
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
            if (await confirmDialog(t("w.fuel.confirm.deleteVehicle", { name: vehicle.v.name }))) {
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
            if (await confirmDialog(t("w.fuel.confirm.deleteFuelUp"))) {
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
    <Sheet title={isNew ? t("w.fuel.cardDlg.new") : t("w.fuel.cardDlg.edit")} submit={isNew ? t("w.fuel.create") : t("w.fuel.save")} valid={c.name.trim() !== ""} onClose={onClose} onSubmit={() => onSave({ ...c, name: c.name.trim() })}>
      <div className="form-row">
        <label className="field">
          <span>{t("w.fuel.name")}</span>
          <input autoFocus={isNew} value={c.name} placeholder={t("w.fuel.cardDlg.namePh")} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          <span>{t("w.fuel.cardDlg.provider")}</span>
          <input value={c.provider} placeholder={t("w.fuel.cardDlg.providerPh")} onChange={(e) => set({ provider: e.target.value })} />
        </label>
      </div>
      <div className="form-row">
        <label className="field">
          <span>{t("w.fuel.cardDlg.limit")}</span>
          <AmountInput allowEmpty value={c.limit || null} onChange={(v) => set({ limit: v ?? 0 })} />
        </label>
        <label className="field">
          <span>{t("w.fuel.cardDlg.debitDay")}</span>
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
          <span>{t("w.fuel.cardDlg.payer")}</span>
          <OwnerSelect value={c.owner} options={ownerOptions(project)} onChange={(owner) => set({ owner })} />
        </label>
        <AccountField project={project} owner={c.owner} value={c.account} onChange={(account) => set({ account })} label={t("w.fuel.cardDlg.account")} />
        <label className="field">
          <span>{t("w.fuel.cardDlg.defaultVehicle")}</span>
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
      <p className="muted small">{t("w.fuel.cardDlg.hint", { day: c.debitDay })}</p>
      {!isNew && (
        <button type="button" className="link danger" onClick={onDelete}>
          {t("w.fuel.cardDlg.delete")}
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
    <Sheet title={isNew ? t("w.fuel.vehicleDlg.new") : t("w.fuel.vehicleDlg.edit")} submit={isNew ? t("w.fuel.create") : t("w.fuel.save")} valid={v.name.trim() !== ""} onClose={onClose} onSubmit={() => onSave({ ...v, name: v.name.trim() })}>
      <div className="form-row">
        <label className="field">
          <span>{t("w.fuel.name")}</span>
          <input autoFocus={isNew} value={v.name} placeholder={t("w.fuel.vehicleDlg.namePh")} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          <span>{t("w.fuel.vehicleDlg.plate")}</span>
          <input value={v.plate} onChange={(e) => set({ plate: e.target.value })} />
        </label>
      </div>
      <label className="field">
        <span>{t("w.fuel.fuel")}</span>
        <select value={v.fuel} onChange={(e) => set({ fuel: e.target.value as FuelType })}>
          {FUELS().map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
      <p className="muted small">{t("w.fuel.vehicleDlg.fuelHint")}</p>
      {!isNew && (
        <button type="button" className="link danger" onClick={onDelete}>
          {t("w.fuel.vehicleDlg.delete")}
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
      <h4 className="form-h">{t("w.fuel.debits.title")}</h4>
      {rows.map(({ card, m }) => (
        <button key={`${card.id}:${m.month}`} className="fuel-row" onClick={onOpen}>
          <span className="fuel-when">{fmtDate(m.debitDate)}</span>
          <span className="fuel-where">
            {card.name} {monthOnly(m.month)}
            <span className="muted small">
              {owner(card.owner)} · {t("w.fuel.countSpaced", { count: m.count })}
              {m.missing > 0 ? ` · ${t("w.fuel.missingAmount", { count: m.missing })}` : ""}
              {m.month === card.current.month ? ` · ${t("w.fuel.debits.running")}` : ""}
            </span>
          </span>
          <span className="mono">{money(m.spent)}</span>
        </button>
      ))}
      <p className="muted small">{t("w.fuel.debits.hint")}</p>
    </section>
  );
}
