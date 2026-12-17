// Planning mode ("Planspiel"): scenario menu, banner and the dialog that applies
// selected scenario changes to the real data.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Scenario, ScenarioChange } from "../sync/scenario";
import type { EntityKind } from "../sync/types";
import { fmtDate, money } from "../util";
import { Modal, TextPrompt } from "./Session";

const KIND_LABELS: Partial<Record<EntityKind, string>> = {
  person: "Person",
  cost: "Kosten",
  income: "Einkommen",
  debt: "Kredit / Rate",
  saving: "Sparen",
  transfer: "Überweisung",
  budget: "Budget",
  expense: "Auslage",
  match: "Zuordnung",
  fuelcard: "Tankkarte",
  vehicle: "Fahrzeug",
  fuelup: "Tankfüllung",
  account: "Konto",
  booking: "Buchung",
  rule: "Zuordnungsregel",
};

const FIELD_LABELS: Record<string, string> = {
  name: "Bezeichnung",
  amount: "Betrag",
  rate: "Rate",
  interval: "Intervall",
  startDate: "Beginn",
  endDate: "Ende",
  owner: "Zuordnung",
  category: "Kategorie",
  note: "Notiz",
  interestRate: "Zinssatz",
  count: "Anzahl Raten",
  firstDueDate: "Erste Rate",
  currentBalance: "Restschuld",
  balance: "Kontostand",
  goalAmount: "Sparziel",
  goalDate: "Zieldatum",
  provider: "Anbieter",
  kind: "Art",
};
const MONEY_FIELDS = new Set(["amount", "rate", "currentBalance", "balance", "goalAmount"]);

function fieldLabel(f: string): string {
  if (f.startsWith("extra.")) return `Sondertilgung ${fmtDate(f.slice(6))}`;
  if (f.startsWith("overrides.")) return `Rate vom ${fmtDate(f.slice(10))}`;
  if (f.startsWith("tx.")) return "Ein-/Auszahlung";
  if (f.startsWith("doc.")) return "Dokument";
  return FIELD_LABELS[f] ?? f;
}

function fmtValue(field: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "–";
  if (typeof v === "number") return MONEY_FIELDS.has(field) || field.startsWith("extra.") ? money(v) : String(v);
  if (typeof v === "boolean") return v ? "ja" : "nein";
  if (typeof v === "string") return /^\d{4}-\d{2}-\d{2}$/.test(v) ? fmtDate(v) : v;
  return "geändert";
}

const TYPE_LABELS: Record<ScenarioChange["type"], string> = {
  new: "neu",
  del: "gelöscht",
  changed: "geändert",
  stale: "veraltet",
};

/** Topbar button + menu: choose, create, copy, rename, delete scenarios; leave planning mode. */
export function ScenarioMenu({
  scenarios,
  active,
  changes,
  onSelect,
  onCreate,
  onRename,
  onDelete,
  onApply,
  stale = 0,
  onCleanup,
}: {
  scenarios: Scenario[];
  active: Scenario | null;
  changes: number;
  /** Deviations of entities that no longer exist in reality. */
  stale?: number;
  onCleanup?: () => void;
  onSelect: (id: string | null) => void;
  onCreate: (name: string, copyOf?: Scenario) => void;
  onRename: (sc: Scenario, name: string) => void;
  onDelete: (sc: Scenario) => void;
  onApply: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState<"new" | "copy" | "rename" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  const item = (label: string, action: () => void, extra = "") => (
    <button
      key={label}
      className={`menu-item ${extra}`}
      onClick={() => {
        setOpen(false);
        action();
      }}
    >
      {label}
    </button>
  );

  return (
    <div className="plan-switcher scenario-switcher" ref={ref}>
      <button
        className={`scenario-button ${active ? "on" : ""}`}
        onClick={() => setOpen((o) => !o)}
        title={active ? `Planspiel „${active.name}“ – echte Daten bleiben unverändert` : "Planspiel: ausprobieren, ohne die echten Daten zu ändern"}
      >
        {/* The name is in the banner below; the button stays short so the tabs fit. */}
        {active ? "● Planspiel" : "Planspiel"} ▾
      </button>
      {open && (
        <div className="menu">
          {scenarios.length === 0 && <div className="menu-hint muted small">Probiere Änderungen aus, ohne die echten Daten anzufassen.</div>}
          {scenarios.map((s) => item(s.id === active?.id ? `✓ ${s.name}` : s.name, () => onSelect(s.id), s.id === active?.id ? "active" : ""))}
          <div className="menu-sep" />
          {item("Neues Planspiel …", () => setPrompt("new"))}
          {active && item("Kopie dieses Planspiels …", () => setPrompt("copy"))}
          {active && item("Umbenennen …", () => setPrompt("rename"))}
          {active && changes > 0 && item(`Änderungen übernehmen (${changes}) …`, onApply)}
          {active && stale > 0 && onCleanup && item(`Veraltete Einträge entfernen (${stale})`, onCleanup)}
          {active && item("Planspiel löschen …", () => setConfirmDelete(true), "danger-link")}
          {active && <div className="menu-sep" />}
          {active && item("Planmodus beenden (echte Daten)", () => onSelect(null))}
        </div>
      )}
      {prompt && (
        <TextPrompt
          title={prompt === "rename" ? "Planspiel umbenennen" : prompt === "copy" ? "Planspiel kopieren" : "Neues Planspiel"}
          label="Name"
          initial={prompt === "rename" ? active?.name : prompt === "copy" ? `${active?.name} (Kopie)` : ""}
          confirm={prompt === "rename" ? "Umbenennen" : "Anlegen"}
          onClose={() => setPrompt(null)}
          onSubmit={(name) => {
            if (prompt === "rename" && active) onRename(active, name);
            else onCreate(name, prompt === "copy" ? (active ?? undefined) : undefined);
          }}
        />
      )}
      {confirmDelete && active && (
        <Modal title="Planspiel löschen?" onClose={() => setConfirmDelete(false)}>
          <p>
            „{active.name}“ wird für alle gelöscht. Die echten Daten bleiben unverändert.
          </p>
          <div className="actions">
            <span />
            <button onClick={() => setConfirmDelete(false)}>Abbrechen</button>
            <button
              className="primary danger"
              onClick={() => {
                setConfirmDelete(false);
                onDelete(active);
              }}
            >
              Löschen
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function ScenarioBanner({ scenario, changes, onApply, onExit }: { scenario: Scenario; changes: number; onApply: () => void; onExit: () => void }) {
  return (
    <div className="banner scenario-banner" role="status">
      <span>
        <strong>Planspiel: {scenario.name}</strong> · echte Daten bleiben unverändert
        {changes > 0 ? ` · ${changes} ${changes === 1 ? "Änderung" : "Änderungen"}` : ""}
      </span>
      {changes > 0 && <button onClick={onApply}>Übernehmen …</button>}
      <button onClick={onExit}>Beenden</button>
    </div>
  );
}

/** Pick scenario changes and write them to the real data (with a confirmation step). */
export function ScenarioApply({
  scenario,
  changes,
  onApply,
  onClose,
}: {
  scenario: Scenario;
  changes: ScenarioChange[];
  onApply: (keys: Set<string>) => void;
  onClose: () => void;
}) {
  const applicable = useMemo(() => changes.filter((c) => c.type !== "stale"), [changes]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const toggle = (k: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  if (confirming) {
    return (
      <Modal title="In die echten Daten übernehmen?" onClose={() => setConfirming(false)}>
        <p>
          {picked.size} {picked.size === 1 ? "Änderung wird" : "Änderungen werden"} aus „{scenario.name}“ in deinen echten Plan geschrieben und
          sind dann für alle sichtbar. Im Planspiel bleiben nur die übrigen Änderungen.
        </p>
        <div className="actions">
          <span />
          <button onClick={() => setConfirming(false)}>Zurück</button>
          <button
            className="primary"
            onClick={() => {
              onApply(picked);
              onClose();
            }}
          >
            Übernehmen
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal sheet scenario-apply" onMouseDown={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <h2>Änderungen übernehmen</h2>
        <p className="muted small">Wähle aus, was aus „{scenario.name}“ in die echten Daten soll.</p>
        <div className="row-buttons">
          <button className="link" onClick={() => setPicked(new Set(applicable.map((c) => c.key)))}>
            Alle auswählen
          </button>
          <button className="link" onClick={() => setPicked(new Set())}>
            Keine
          </button>
        </div>
        <ul className="scenario-changes">
          {changes.map((c) => (
            <li key={c.key} className={c.type === "stale" ? "muted" : ""}>
              <label>
                <input type="checkbox" disabled={c.type === "stale"} checked={picked.has(c.key)} onChange={() => toggle(c.key)} />
                <span className="scenario-change-head">
                  <strong>{c.label}</strong> <span className="muted small">{KIND_LABELS[c.kind] ?? c.kind}</span>{" "}
                  <span className={`badge change-${c.type}`}>{TYPE_LABELS[c.type]}</span>
                </span>
              </label>
              {c.type === "changed" && (
                <ul className="scenario-fields small">
                  {c.fields.map((f) => (
                    <li key={f.field}>
                      {fieldLabel(f.field)}: <span className="muted">{fmtValue(f.field, f.before)}</span> → {fmtValue(f.field, f.after)}
                    </li>
                  ))}
                </ul>
              )}
              {c.type === "stale" && <div className="small">Gibt es in den echten Daten nicht mehr.</div>}
            </li>
          ))}
        </ul>
        <div className="actions">
          <span />
          <button onClick={onClose}>Abbrechen</button>
          <button className="primary" disabled={picked.size === 0} onClick={() => setConfirming(true)}>
            {picked.size > 0 ? `${picked.size} übernehmen …` : "Übernehmen …"}
          </button>
        </div>
      </div>
    </div>
  );
}
