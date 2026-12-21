import { useMemo, useState } from "react";
import { monthActuals } from "../core";
import { api } from "../sync/http";
import type { Project } from "../types";
import { money, monthsLong, categoryLabel } from "../util";
import { t } from "../i18n";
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
      setMsg(t("w.planning.actuals.sorted", { count: res.length }));
    } catch (e) {
      setMsg(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="card actuals-card" data-tour="actuals">
      <summary>
        <strong>{t("w.planning.actuals.title", { month: monthsLong()[Number(month.slice(5, 7)) - 1] })}</strong>
        <span className="muted small"> – {t("w.planning.actuals.subtitle")}</span>
      </summary>
      {a.rows.map((r) => {
        const limit = r.budget ?? r.plan;
        const ratio = limit > 0 ? r.actual / limit : r.actual > 0 ? 1.2 : 0;
        return (
          <div key={r.category} className="actual-row">
            <span>{categoryLabel(r.category)}</span>
            <div className="bar" title={t(r.budget !== null ? "w.planning.actuals.ofBudget" : "w.planning.actuals.ofPlan", { actual: money(r.actual), limit: money(limit) })}>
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
            {t("w.planning.actuals.uncategorized", { amount: money(a.uncategorized), count: a.uncategorizedCount })}{" "}
            <button className="link small" disabled={busy} onClick={suggest}>
              {busy ? t("w.planning.actuals.sorting") : t("w.planning.actuals.sort")}
            </button>
            <br />
          </>
        )}
        {a.internal > 0 && `${t("w.planning.actuals.internal", { amount: money(a.internal) })} `}
        {missing.length > 0 && t("w.planning.actuals.noData", { accounts: missing.map(name).join(", ") })}
      </p>
      {msg && <p className="small">{msg}</p>}
    </details>
  );
}
