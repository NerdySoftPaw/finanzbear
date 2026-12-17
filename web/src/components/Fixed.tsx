// "Fixkosten": costs and incomes in one area – balance on top, switch Kosten | Einkommen,
// grouped list (desktop: optionally the editable table).
import { useState } from "react";
import type { Entry, Project, Summary } from "../types";
import { useIsMobile } from "../useIsMobile";
import { money } from "../util";
import { EntryTable } from "./EntryTable";

export type FixedKind = "costs" | "incomes";
const VIEW_KEY = "finanzbear.fixed.view";

function loadView(): "list" | "table" {
  try {
    return localStorage.getItem(VIEW_KEY) === "table" ? "table" : "list";
  } catch {
    return "list";
  }
}

export function Fixed({
  project,
  summary,
  kind,
  onKind,
  onChange,
  onConvert,
  onImport,
  onShowFuel,
  onShowDebts,
}: {
  project: Project;
  summary: Summary | null;
  kind: FixedKind;
  onKind: (k: FixedKind) => void;
  onChange: (kind: FixedKind, entries: Entry[]) => void;
  onConvert: (e: Entry) => void;
  onImport: () => void;
  onShowFuel: () => void;
  onShowDebts: () => void;
}) {
  const isMobile = useIsMobile();
  const [view, setViewState] = useState(loadView);
  const [perYear, setPerYear] = useState(false);
  const setView = (v: "list" | "table") => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* ignore */
    }
  };
  const k = perYear ? 12 : 1;
  const s = summary;

  return (
    <div className="panel fixed-view">
      <div className="page-head">
        <div className="head-controls">
          {!isMobile && (
            <div className="segmented compact">
              <button className={view === "list" ? "active" : ""} onClick={() => setView("list")}>
                Liste
              </button>
              <button className={view === "table" ? "active" : ""} onClick={() => setView("table")}>
                Tabelle
              </button>
            </div>
          )}
          <div className="segmented compact">
            <button className={!perYear ? "active" : ""} onClick={() => setPerYear(false)}>
              Monat
            </button>
            <button className={perYear ? "active" : ""} onClick={() => setPerYear(true)}>
              Jahr
            </button>
          </div>
        </div>
      </div>

      {s && (
        <div className="balance-card card">
          <div className="legend-row">
            <span className="grow muted">Einkommen</span>
            <span className="mono strong pos">+{money(s.totalIncome * k)}</span>
          </div>
          <div className="legend-row">
            <span className="grow muted">Kosten</span>
            <span className="mono strong">−{money(s.totalCosts * k)}</span>
          </div>
          <div className="legend-row">
            <span className="grow muted">
              Raten &amp; Kredite{" "}
              <button className="link small" onClick={onShowDebts}>
                ansehen ›
              </button>
            </span>
            <span className="mono strong">−{money(s.totalDebt * k)}</span>
          </div>
          {s.totalSavings > 0 && (
            <div className="legend-row">
              <span className="grow muted">Sparen</span>
              <span className="mono strong">−{money(s.totalSavings * k)}</span>
            </div>
          )}
          <div className="legend-row total">
            <span className="grow">Bleibt {perYear ? "pro Jahr" : "pro Monat"}</span>
            <span className={`mono big-num ${s.balance < 0 ? "neg" : "pos"}`}>{money(s.balance * k)}</span>
          </div>
        </div>
      )}

      <div className="segmented kind-switch">
        <button className={kind === "costs" ? "active" : ""} onClick={() => onKind("costs")}>
          Kosten · {project.costs.length}
        </button>
        <button className={kind === "incomes" ? "active" : ""} onClick={() => onKind("incomes")}>
          Einkommen · {project.incomes.length}
        </button>
      </div>

      <EntryTable
        key={kind}
        kind={kind}
        project={project}
        summary={summary}
        view={view}
        perYear={perYear}
        onChange={(entries) => onChange(kind, entries)}
        onConvert={kind === "costs" ? onConvert : undefined}
        onImport={onImport}
        onShowFuel={kind === "costs" ? onShowFuel : undefined}
      />
    </div>
  );
}
