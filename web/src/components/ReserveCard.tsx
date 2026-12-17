import { useMemo } from "react";
import { insights } from "../core";
import type { Project, Summary } from "../types";
import { JOINT } from "../types";
import { fmtDate, money, todayIso } from "../util";
import { reservePlan } from "../planning";
import { newSavings } from "./SavingsList";

/** Rare large payments (quarterly … yearly): what to put aside per month, whether the
 * reserve covers it, and savings goals at the pace of the last months. */
export function ReserveCard({ project, summary, onChange }: { project: Project; summary: Summary; onChange: (p: Partial<Project>) => void }) {
  const plan = useMemo(() => reservePlan(project, summary, insights(project).savings, todayIso()), [project, summary]);
  const { items, slower, monthly, needed, reserveBalance, suggestedRate } = plan;
  const reserve = plan.reserve;
  if (items.length === 0 && slower.length === 0) return null;

  const create = () =>
    onChange({
      savings: [
        ...project.savings,
        { ...newSavings(project, JOINT), name: "Rücklage Jahreszahlungen", rate: suggestedRate, note: "Für seltene Zahlungen (Versicherungen, Beiträge …)" },
      ],
    });

  return (
    <div className="card reserve-card" data-tour="reserve">
      {items.length > 0 && (
        <>
          <h3>Rücklage für seltene Zahlungen</h3>
          <p>
            Monatlich zurücklegen: <strong className="mono">{money(monthly)}</strong>
            <span className="muted small"> für {items.length} Zahlungen im Quartal, Halbjahr oder Jahr</span>
          </p>
          {reserveBalance !== null ? (
            <p className={`small ${reserveBalance + 0.5 < needed ? "error" : "pos-text"}`}>
              Auf „{reserve!.name}“: {money(reserveBalance)} · nötig wären jetzt ca. {money(needed)}
              {reserveBalance + 0.5 < needed ? ` – es fehlen ${money(needed - reserveBalance)}` : " ✓"}
            </p>
          ) : (
            <p className="small">
              Nötig wären jetzt ca. {money(needed)}.{" "}
              <button className="link small" onClick={create}>
                Rücklage als Sparkonto einrichten ({money(suggestedRate)}/Monat)
              </button>
            </p>
          )}
          <details className="small">
            <summary>Die Zahlungen</summary>
            {items.map((i) => (
              <div key={i.id} className="settled-row">
                <span>{fmtDate(i.next)}</span>
                <span>{i.name}</span>
                <span className="mono r">{money(i.amount)}</span>
              </div>
            ))}
          </details>
        </>
      )}
      {slower.length > 0 && (
        <>
          <h4 className="form-h">Sparziele im echten Tempo</h4>
          {slower.map((p) => (
            <p key={p.id} className="small">
              <strong>{p.name}</strong>: in den letzten 3 Monaten {money(p.perMonth)}/Monat (geplant {money(p.planned)}) →{" "}
              {p.reachedOnPace ? `Ziel ${fmtDate(p.reachedOnPace).slice(3)}` : "Ziel so nicht erreichbar"} statt {fmtDate(p.reachedOnPlan!).slice(3)}
            </p>
          ))}
        </>
      )}
    </div>
  );
}
