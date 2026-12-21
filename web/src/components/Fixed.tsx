// "Fixkosten": costs and incomes in one area – balance on top, switch Kosten | Einkommen,
// grouped list (desktop: optionally the editable table).
import { useState } from "react";
import type { Entry, Project, Summary } from "../types";
import { useIsMobile } from "../useIsMobile";
import { money } from "../util";
import { EntryTable } from "./EntryTable";
import { t } from "../i18n";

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
                {t("w.entries.fixed.list")}
              </button>
              <button className={view === "table" ? "active" : ""} onClick={() => setView("table")}>
                {t("w.entries.fixed.table")}
              </button>
            </div>
          )}
          <div className="segmented compact">
            <button className={!perYear ? "active" : ""} onClick={() => setPerYear(false)}>
              {t("w.entries.fixed.month")}
            </button>
            <button className={perYear ? "active" : ""} onClick={() => setPerYear(true)}>
              {t("w.entries.fixed.year")}
            </button>
          </div>
        </div>
      </div>

      {s && (
        <div className="balance-card card">
          <div className="legend-row">
            <span className="grow muted">{t("w.entries.home.income")}</span>
            <span className="mono strong pos">+{money(s.totalIncome * k)}</span>
          </div>
          <div className="legend-row">
            <span className="grow muted">{t("w.entries.home.costs")}</span>
            <span className="mono strong">−{money(s.totalCosts * k)}</span>
          </div>
          <div className="legend-row">
            <span className="grow muted">
              {t("w.entries.home.debt")}{" "}
              <button className="link small" onClick={onShowDebts}>
                {t("w.entries.fixed.view")} ›
              </button>
            </span>
            <span className="mono strong">−{money(s.totalDebt * k)}</span>
          </div>
          {s.totalSavings > 0 && (
            <div className="legend-row">
              <span className="grow muted">{t("w.entries.home.savings")}</span>
              <span className="mono strong">−{money(s.totalSavings * k)}</span>
            </div>
          )}
          <div className="legend-row total">
            <span className="grow">{perYear ? t("w.entries.fixed.leftPerYear") : t("w.entries.fixed.leftPerMonth")}</span>
            <span className={`mono big-num ${s.balance < 0 ? "neg" : "pos"}`}>{money(s.balance * k)}</span>
          </div>
        </div>
      )}

      <div className="segmented kind-switch">
        <button className={kind === "costs" ? "active" : ""} onClick={() => onKind("costs")}>
          {t("w.entries.fixed.costsTab", { count: project.costs.length })}
        </button>
        <button className={kind === "incomes" ? "active" : ""} onClick={() => onKind("incomes")}>
          {t("w.entries.fixed.incomesTab", { count: project.incomes.length })}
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
