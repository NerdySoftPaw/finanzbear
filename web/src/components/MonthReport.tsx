// "Monatsbericht": the month at a glance for both partners – plan vs. actual, debt
// paid off, savings, plan health. Opened from the monthly push or the overview.
import { useMemo } from "react";
import { monthReport } from "../core";
import type { Project } from "../types";
import { money, MONTHS_LONG } from "../util";
import { Mascot } from "./Mascot";

export function MonthReport({ project, month, onClose, onCloseMonth }: { project: Project; month: string; onClose: () => void; onCloseMonth?: () => void }) {
  const r = useMemo(() => monthReport(project, month), [project, month]);
  const name = `${MONTHS_LONG[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
  const diff = r.plannedSpent - r.actualSpent;
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal sheet month-report" onMouseDown={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <h2>Monatsbericht</h2>
        <div className="page-hero report-hero">
          <div className="eyebrow">{name}</div>
          <div className={`page-hero-value mono ${r.planRest < 0 ? "neg" : "pos"}`}>
            {r.planRest < 0 ? "−" : "+"}
            {money(Math.abs(r.planRest))}
          </div>
          <div className="muted">
            übrig laut Plan
            {r.hasBankData && ` · ${diff >= 0 ? `${money(diff)} weniger ausgegeben als geplant` : `${money(-diff)} mehr ausgegeben als geplant`}`}
          </div>
        </div>
        <div className="cards stat-row">
          <div className="card stat-tile">
            <div className="muted small">Übrig laut Plan</div>
            <strong className="stat-value">{money(r.planRest)}</strong>
            <div className="small muted">{r.persons.map(([n, v]) => `${n} ${money(v)}`).join(" · ")}</div>
          </div>
          <div className="card stat-tile">
            <div className="muted small">Ausgegeben laut Bank</div>
            <strong className="stat-value">{r.hasBankData ? money(r.actualSpent) : "–"}</strong>
            {r.hasBankData && (
              <div className={`small stat-delta ${diff >= 0 ? "pos" : "neg"}`}>
                {diff >= 0 ? `${money(diff)} unter Plan` : `${money(-diff)} über Plan`} ({money(r.plannedSpent)} geplant)
              </div>
            )}
          </div>
          <div className="card stat-tile">
            <div className="muted small">Schulden abgebaut</div>
            <strong className="stat-value">{money(r.debtPaid)}</strong>
            <div className="small muted">
              noch {money(r.debtEnd)} · {money(r.interestPaid)} Zinsen
            </div>
          </div>
          {project.savings.length > 0 && (
          <div className="card stat-tile">
            <div className="muted small">Erspartes</div>
            <strong className="stat-value">{money(r.savingsEnd)}</strong>
            <div className={`small stat-delta ${r.savingsEnd >= r.savingsStart ? "pos" : "neg"}`}>
              {r.savingsEnd >= r.savingsStart ? "+" : "−"}
              {money(Math.abs(r.savingsEnd - r.savingsStart))} im Monat
            </div>
          </div>
          )}
        </div>
        {r.finished.length > 0 && (
          <div className="mascot-row">
            <Mascot pose="celebrate" size={48} />
            <p>
              <strong>Abbezahlt:</strong> {r.finished.join(", ")} 🎉
            </p>
          </div>
        )}
        {r.deviations.length > 0 && (
          <>
            <h4 className="form-h">Mehr ausgegeben als geplant</h4>
            <ul className="small rec-list">
              {r.deviations.map((d) => (
                <li key={d.category}>
                  {d.category}: {money(d.actual)} statt {money(d.plan)} (+{money(d.actual - d.plan)})
                </li>
              ))}
            </ul>
          </>
        )}
        {r.hasBankData && (
          <p className="small">
            Plan-Gesundheit: {Math.round(r.healthRatio * 100)} % der Buchungen zugeordnet
            {r.openItems > 0 ? ` · ${r.openItems} offene Punkte` : " · alles erledigt"}
          </p>
        )}
        <div className="actions">
          <span />
          {r.openItems > 0 && onCloseMonth && (
            <button type="button" onClick={onCloseMonth}>
              Monat abschließen
            </button>
          )}
          <button type="button" className="primary" onClick={onClose}>
            Schließen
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
