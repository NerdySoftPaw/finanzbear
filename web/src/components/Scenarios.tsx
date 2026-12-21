// Planning mode ("Planspiel"): scenario menu, banner and the dialog that applies
// selected scenario changes to the real data.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Scenario, ScenarioChange } from "../sync/scenario";
import type { EntityKind } from "../sync/types";
import { fmtDate, money } from "../util";
import { t } from "../i18n";
import { Modal, TextPrompt } from "./Session";

// Labels: w.planning.scenario.kind.<kind> / .field.<field>.
const KINDS = new Set<EntityKind>(["person", "cost", "income", "debt", "saving", "transfer", "budget", "expense", "match", "fuelcard", "vehicle", "fuelup", "account", "booking", "rule"]);
const kindLabel = (k: EntityKind): string => (KINDS.has(k) ? t(`w.planning.scenario.kind.${k}`) : k);

const FIELDS = new Set([
  "name", "amount", "rate", "interval", "startDate", "endDate", "owner", "category", "note",
  "interestRate", "count", "firstDueDate", "currentBalance", "balance", "goalAmount", "goalDate", "provider", "kind",
]);
const MONEY_FIELDS = new Set(["amount", "rate", "currentBalance", "balance", "goalAmount"]);

function fieldLabel(f: string): string {
  if (f.startsWith("extra.")) return t("w.planning.scenario.field.extra", { date: fmtDate(f.slice(6)) });
  if (f.startsWith("overrides.")) return t("w.planning.scenario.field.override", { date: fmtDate(f.slice(10)) });
  if (f.startsWith("tx.")) return t("w.planning.scenario.field.tx");
  if (f.startsWith("doc.")) return t("w.planning.scenario.field.doc");
  return FIELDS.has(f) ? t(`w.planning.scenario.field.${f}`) : f;
}

function fmtValue(field: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "–";
  if (typeof v === "number") return MONEY_FIELDS.has(field) || field.startsWith("extra.") ? money(v) : String(v);
  if (typeof v === "boolean") return v ? t("w.planning.yes") : t("w.planning.no");
  if (typeof v === "string") return /^\d{4}-\d{2}-\d{2}$/.test(v) ? fmtDate(v) : v;
  return t("w.planning.scenario.type.changed");
}

const typeLabel = (type: ScenarioChange["type"]) => t(`w.planning.scenario.type.${type}`);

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
        title={active ? t("w.planning.scenario.buttonTitleActive", { name: active.name }) : t("w.planning.scenario.buttonTitle")}
      >
        {/* The name is in the banner below; the button stays short so the tabs fit. */}
        {active ? `● ${t("w.planning.forecast.scenario")}` : t("w.planning.forecast.scenario")} ▾
      </button>
      {open && (
        <div className="menu">
          {scenarios.length === 0 && <div className="menu-hint muted small">{t("w.planning.scenario.menuHint")}</div>}
          {scenarios.map((s) => item(s.id === active?.id ? `✓ ${s.name}` : s.name, () => onSelect(s.id), s.id === active?.id ? "active" : ""))}
          <div className="menu-sep" />
          {item(t("w.planning.scenario.new"), () => setPrompt("new"))}
          {active && item(t("w.planning.scenario.copy"), () => setPrompt("copy"))}
          {active && item(t("w.planning.scenario.rename"), () => setPrompt("rename"))}
          {active && changes > 0 && item(t("w.planning.scenario.applyN", { n: changes }), onApply)}
          {active && stale > 0 && onCleanup && item(t("w.planning.scenario.cleanup", { n: stale }), onCleanup)}
          {active && item(t("w.planning.scenario.delete"), () => setConfirmDelete(true), "danger-link")}
          {active && <div className="menu-sep" />}
          {active && item(t("w.planning.scenario.exit"), () => onSelect(null))}
        </div>
      )}
      {prompt && (
        <TextPrompt
          title={prompt === "rename" ? t("w.planning.scenario.renameTitle") : prompt === "copy" ? t("w.planning.scenario.copyTitle") : t("w.planning.scenario.newTitle")}
          label={t("w.planning.savings.name")}
          initial={prompt === "rename" ? active?.name : prompt === "copy" ? t("w.planning.scenario.copyName", { name: active?.name ?? "" }) : ""}
          confirm={prompt === "rename" ? t("w.planning.scenario.renameBtn") : t("w.planning.create")}
          onClose={() => setPrompt(null)}
          onSubmit={(name) => {
            if (prompt === "rename" && active) onRename(active, name);
            else onCreate(name, prompt === "copy" ? (active ?? undefined) : undefined);
          }}
        />
      )}
      {confirmDelete && active && (
        <Modal title={t("w.planning.scenario.deleteTitle")} onClose={() => setConfirmDelete(false)}>
          <p>{t("w.planning.scenario.deleteText", { name: active.name })}</p>
          <div className="actions">
            <span />
            <button onClick={() => setConfirmDelete(false)}>{t("w.planning.cancel")}</button>
            <button
              className="primary danger"
              onClick={() => {
                setConfirmDelete(false);
                onDelete(active);
              }}
            >
              {t("w.planning.delete")}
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
        <strong>{t("w.planning.scenario.bannerName", { name: scenario.name })}</strong> · {t("w.planning.scenario.bannerSafe")}
        {changes > 0 ? ` · ${t("w.planning.scenario.changes", { count: changes })}` : ""}
      </span>
      {changes > 0 && <button onClick={onApply}>{t("w.planning.scenario.applyDots")}</button>}
      <button onClick={onExit}>{t("w.planning.scenario.end")}</button>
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
      <Modal title={t("w.planning.scenario.confirmTitle")} onClose={() => setConfirming(false)}>
        <p>{t("w.planning.scenario.confirmText", { count: picked.size, name: scenario.name })}</p>
        <div className="actions">
          <span />
          <button onClick={() => setConfirming(false)}>{t("w.planning.back")}</button>
          <button
            className="primary"
            onClick={() => {
              onApply(picked);
              onClose();
            }}
          >
            {t("w.planning.apply")}
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal sheet scenario-apply" onMouseDown={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <h2>{t("w.planning.scenario.applyTitle")}</h2>
        <p className="muted small">{t("w.planning.scenario.applyHint", { name: scenario.name })}</p>
        <div className="row-buttons">
          <button className="link" onClick={() => setPicked(new Set(applicable.map((c) => c.key)))}>
            {t("w.planning.scenario.selectAll")}
          </button>
          <button className="link" onClick={() => setPicked(new Set())}>
            {t("w.planning.scenario.selectNone")}
          </button>
        </div>
        <ul className="scenario-changes">
          {changes.map((c) => (
            <li key={c.key} className={c.type === "stale" ? "muted" : ""}>
              <label>
                <input type="checkbox" disabled={c.type === "stale"} checked={picked.has(c.key)} onChange={() => toggle(c.key)} />
                <span className="scenario-change-head">
                  <strong>{c.label}</strong> <span className="muted small">{kindLabel(c.kind)}</span>{" "}
                  <span className={`badge change-${c.type}`}>{typeLabel(c.type)}</span>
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
              {c.type === "stale" && <div className="small">{t("w.planning.scenario.staleHint")}</div>}
            </li>
          ))}
        </ul>
        <div className="actions">
          <span />
          <button onClick={onClose}>{t("w.planning.cancel")}</button>
          <button className="primary" disabled={picked.size === 0} onClick={() => setConfirming(true)}>
            {picked.size > 0 ? t("w.planning.scenario.applyCount", { n: picked.size }) : t("w.planning.scenario.applyDots")}
          </button>
        </div>
      </div>
    </div>
  );
}
