import { useMemo } from "react";
import { insights } from "../core";
import type { Project, Summary } from "../types";
import { JOINT } from "../types";
import { fmtDate, money, todayIso } from "../util";
import { reservePlan } from "../planning";
import { t } from "../i18n";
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
        // The name stays German: reservePlan finds the reserve account by /rücklage/i.
        { ...newSavings(project, JOINT), name: t("w.planning.reserve.name"), rate: suggestedRate, note: t("w.planning.reserve.note") },
      ],
    });

  return (
    <div className="card reserve-card" data-tour="reserve">
      {items.length > 0 && (
        <>
          <h3>{t("w.planning.reserve.title")}</h3>
          <p>
            {t("w.planning.reserve.monthly")} <strong className="mono">{money(monthly)}</strong>
            <span className="muted small"> {t("w.planning.reserve.forItems", { count: items.length })}</span>
          </p>
          {reserveBalance !== null ? (
            <p className={`small ${reserveBalance + 0.5 < needed ? "error" : "pos-text"}`}>
              {t("w.planning.reserve.onAccount", { name: reserve!.name, amount: money(reserveBalance), needed: money(needed) })}
              {reserveBalance + 0.5 < needed ? ` – ${t("w.planning.reserve.missing", { amount: money(needed - reserveBalance) })}` : " ✓"}
            </p>
          ) : (
            <p className="small">
              {t("w.planning.reserve.needed", { amount: money(needed) })}{" "}
              <button className="link small" onClick={create}>
                {t("w.planning.reserve.create", { amount: money(suggestedRate) })}
              </button>
            </p>
          )}
          <details className="small">
            <summary>{t("w.planning.reserve.payments")}</summary>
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
          <h4 className="form-h">{t("w.planning.reserve.pace")}</h4>
          {slower.map((p) => (
            <p key={p.id} className="small">
              <strong>{p.name}</strong>: {t("w.planning.reserve.paceLine", { amount: money(p.perMonth), planned: money(p.planned) })} →{" "}
              {p.reachedOnPace
                ? t("w.planning.reserve.goalOn", { date: fmtDate(p.reachedOnPace).slice(3), plan: fmtDate(p.reachedOnPlan!).slice(3) })
                : t("w.planning.reserve.goalUnreachable", { plan: fmtDate(p.reachedOnPlan!).slice(3) })}
            </p>
          ))}
        </>
      )}
    </div>
  );
}
