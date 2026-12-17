import { useMemo, useState } from "react";
import { monthActuals } from "../core";
import { api } from "../sync/http";
import type { Project } from "../types";
import { money, MONTHS_LONG } from "../util";
import { uncategorized } from "../import/internal";
import { accountName, accountOptions, isMainAccount } from "../util";

/** Actual spending per category (bank bookings) next to the plan and the budget. */
export function ActualsCard({
  planId,
  project,
  month,
  onChange,
}: {
  planId: string;
  project: Project;
  month: string;
  onChange: (p: Project) => void;
}) {
  const a = useMemo(() => monthActuals(project, month), [project, month]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  if (a.accountsWithData.length === 0) return null;
  // Main accounts without bookings this month (further accounts may simply be unused).
  const missing = accountOptions(project)
    .map((o) => o.value)
    .filter((id) => isMainAccount(project, id) && !a.accountsWithData.includes(id));
  const name = (id: string) => accountName(project, id);

  const suggest = async () => {
    const open = uncategorized(project, month).slice(0, 250);
    const categories = [...new Set([...project.costs.map((c) => c.category), ...project.budgets.map((b) => b.category)].map((c) => c.trim()).filter(Boolean))];
    setBusy(true);
    setMsg(null);
    try {
      const res = await api<{ booking: string; category: string }[]>(`/api/plans/${planId}/bank/categorize`, {
        method: "POST",
        body: { bookings: open.map((b) => ({ id: b.id, date: b.date, amount: b.amount, payee: b.payee, purpose: b.purpose })), categories },
      });
      const byId = new Map(res.map((r) => [r.booking, r.category]));
      onChange({ ...project, bookings: project.bookings.map((b) => (byId.has(b.id) ? { ...b, category: byId.get(b.id)! } : b)) });
      setMsg(`${res.length} Buchung${res.length === 1 ? "" : "en"} einsortiert – ändern lässt sich die Kategorie an jeder Buchung.`);
    } catch (e) {
      setMsg(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="card actuals-card" data-tour="actuals">
      <summary>
        <strong>Ist vs. Plan · {MONTHS_LONG[Number(month.slice(5, 7)) - 1]}</strong>
        <span className="muted small"> – was laut Bank wirklich ausgegeben wurde</span>
      </summary>
      {a.rows.map((r) => {
        const limit = r.budget ?? r.plan;
        const ratio = limit > 0 ? r.actual / limit : r.actual > 0 ? 1.2 : 0;
        return (
          <div key={r.category} className="actual-row">
            <span>{r.category}</span>
            <div className="bar" title={`${money(r.actual)} von ${money(limit)}${r.budget !== null ? " Budget" : " laut Plan"}`}>
              <div className={ratio > 1.05 ? "bar-over" : ratio > 0.9 ? "bar-warn" : "bar-ok"} style={{ width: `${Math.min(1, ratio) * 100}%` }} />
            </div>
            <span className="mono">
              {money(r.actual)} <span className="muted">/ {money(limit)}</span>
            </span>
          </div>
        );
      })}
      <p className="muted small">
        {a.uncategorizedCount > 0 && (
          <>
            Ohne Kategorie: {money(a.uncategorized)} ({a.uncategorizedCount} Buchung{a.uncategorizedCount === 1 ? "" : "en"}){" "}
            <button className="link small" disabled={busy} onClick={suggest}>
              {busy ? "Taler sortiert …" : "Taler sortiert ein"}
            </button>
            <br />
          </>
        )}
        {a.internal > 0 && `Zwischen euren Konten verschoben (nicht gezählt): ${money(a.internal)}. `}
        {missing.length > 0 && `Ohne Bankdaten in diesem Monat: ${missing.map(name).join(", ")}.`}
      </p>
      {msg && <p className="small">{msg}</p>}
    </details>
  );
}
