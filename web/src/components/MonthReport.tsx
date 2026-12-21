// "Monatsbericht": the month at a glance for both partners – plan vs. actual, debt
// paid off, savings, plan health. Opened from the monthly push or the overview.
import { useMemo } from "react";
import { monthReport } from "../core";
import type { Project } from "../types";
import { money, monthsLong, categoryLabel } from "../util";
import { t } from "../i18n";
import { Mascot } from "./Mascot";

export function MonthReport({ project, month, onClose, onCloseMonth }: { project: Project; month: string; onClose: () => void; onCloseMonth?: () => void }) {
  const r = useMemo(() => monthReport(project, month), [project, month]);
  const name = `${monthsLong()[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
  const diff = r.plannedSpent - r.actualSpent;
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal sheet month-report" onMouseDown={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <h2>{t("w.planning.report.title")}</h2>
        <div className="page-hero report-hero">
          <div className="eyebrow">{name}</div>
          <div className={`page-hero-value mono ${r.planRest < 0 ? "neg" : "pos"}`}>
            {r.planRest < 0 ? "−" : "+"}
            {money(Math.abs(r.planRest))}
          </div>
          <div className="muted">
            {t("w.planning.report.leftPerPlan")}
            {r.hasBankData && ` · ${diff >= 0 ? t("w.planning.report.spentLess", { amount: money(diff) }) : t("w.planning.report.spentMore", { amount: money(-diff) })}`}
          </div>
        </div>
        <div className="cards stat-row">
          <div className="card stat-tile">
            <div className="muted small">{t("w.planning.report.leftPerPlanTile")}</div>
            <strong className="stat-value">{money(r.planRest)}</strong>
            <div className="small muted">{r.persons.map(([n, v]) => `${n} ${money(v)}`).join(" · ")}</div>
          </div>
          <div className="card stat-tile">
            <div className="muted small">{t("w.planning.report.spentPerBank")}</div>
            <strong className="stat-value">{r.hasBankData ? money(r.actualSpent) : "–"}</strong>
            {r.hasBankData && (
              <div className={`small stat-delta ${diff >= 0 ? "pos" : "neg"}`}>
                {diff >= 0
                  ? t("w.planning.report.underPlan", { amount: money(diff), planned: money(r.plannedSpent) })
                  : t("w.planning.report.overPlan", { amount: money(-diff), planned: money(r.plannedSpent) })}
              </div>
            )}
          </div>
          <div className="card stat-tile">
            <div className="muted small">{t("w.planning.report.debtPaid")}</div>
            <strong className="stat-value">{money(r.debtPaid)}</strong>
            <div className="small muted">
              {t("w.planning.report.debtLeft", { amount: money(r.debtEnd), interest: money(r.interestPaid) })}
            </div>
          </div>
          {project.savings.length > 0 && (
          <div className="card stat-tile">
            <div className="muted small">{t("w.planning.forecast.saved2")}</div>
            <strong className="stat-value">{money(r.savingsEnd)}</strong>
            <div className={`small stat-delta ${r.savingsEnd >= r.savingsStart ? "pos" : "neg"}`}>
              {r.savingsEnd >= r.savingsStart ? "+" : "−"}
              {t("w.planning.report.inMonth", { amount: money(Math.abs(r.savingsEnd - r.savingsStart)) })}
            </div>
          </div>
          )}
        </div>
        {r.finished.length > 0 && (
          <div className="mascot-row">
            <Mascot pose="celebrate" size={48} />
            <p>
              <strong>{t("w.planning.report.paidOff")}</strong> {r.finished.join(", ")} 🎉
            </p>
          </div>
        )}
        {r.deviations.length > 0 && (
          <>
            <h4 className="form-h">{t("w.planning.report.moreThanPlanned")}</h4>
            <ul className="small rec-list">
              {r.deviations.map((d) => (
                <li key={d.category}>
                  {t("w.planning.report.deviation", { category: categoryLabel(d.category), actual: money(d.actual), plan: money(d.plan), diff: money(d.actual - d.plan) })}
                </li>
              ))}
            </ul>
          </>
        )}
        {r.hasBankData && (
          <p className="small">
            {t("w.planning.report.health", { pct: Math.round(r.healthRatio * 100) })}
            {r.openItems > 0 ? ` · ${t("w.planning.report.openItems", { count: r.openItems })}` : ` · ${t("w.planning.report.allDone")}`}
          </p>
        )}
        <div className="actions">
          <span />
          {r.openItems > 0 && onCloseMonth && (
            <button type="button" onClick={onCloseMonth}>
              {t("w.planning.report.closeMonth")}
            </button>
          )}
          <button type="button" className="primary" onClick={onClose}>
            {t("w.planning.close")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** `?bericht=YYYY-MM` from the monthly push (read once, removed from the URL). */
export function takeReportParam(): string | null {
  const q = new URLSearchParams(window.location.search);
  const m = q.get("bericht");
  if (!m || !/^\d{4}-\d{2}$/.test(m)) return null;
  q.delete("bericht");
  const rest = q.toString();
  window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash);
  return m;
}
