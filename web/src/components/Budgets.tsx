import { useState } from "react";
import type { Budget, BudgetStatus, Project } from "../types";
import { money, newId, categoryLabel } from "../util";
import { t } from "../i18n";
import { AmountInput } from "./Fields";

const level = (b: BudgetStatus) => (b.ratio > 1 ? "over" : b.ratio >= 0.8 ? "near" : "ok");

/** Overview card: spending per category against its monthly budget. */
export function BudgetCard({
  project,
  budgets,
  monthName,
  onChange,
}: {
  project: Project;
  budgets: BudgetStatus[];
  monthName: string;
  onChange: (budgets: Budget[]) => void;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="card budgets" data-tour="budgets">
      <div className="card-head">
        <h3>{t("w.planning.budget.title", { month: monthName })}</h3>
        <button className="link" onClick={() => setEditing(true)}>
          {budgets.length ? t("w.planning.budget.edit") : t("w.planning.budget.add")}
        </button>
      </div>
      {budgets.length === 0 && (
        <p className="muted small">{t("w.planning.budget.empty")}</p>
      )}
      {budgets.map((b) => (
        <div key={b.id} className={`budget-row ${level(b)}`}>
          <div className="budget-line">
            <span>{categoryLabel(b.category)}</span>
            <span className="mono small">
              {money(b.spent)} / {money(b.budget)}
            </span>
          </div>
          <div className="bar">
            <div style={{ width: `${Math.min(100, b.ratio * 100)}%` }} />
          </div>
          <div className="small budget-rest">
            {b.remaining >= 0 ? t("w.planning.budget.left", { amount: money(b.remaining) }) : t("w.planning.budget.over", { amount: money(-b.remaining) })}
          </div>
        </div>
      ))}
      {editing && <BudgetDialog project={project} onClose={() => setEditing(false)} onSave={(b) => (onChange(b), setEditing(false))} />}
    </div>
  );
}

function BudgetDialog({ project, onSave, onClose }: { project: Project; onSave: (b: Budget[]) => void; onClose: () => void }) {
  const [rows, setRows] = useState<Budget[]>(project.budgets.length ? project.budgets : [{ id: newId(), category: "", amount: 0 }]);
  const categories = [...new Set(project.costs.map((c) => c.category.trim()).filter(Boolean))].sort();
  const valid = rows.every((r) => r.category.trim() && r.amount > 0);
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form
        className="modal sheet small-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur();
          if (valid) window.setTimeout(() => onSave(rows.map((r) => ({ ...r, category: r.category.trim() }))), 0);
        }}
      >
        <div className="sheet-handle" />
        <h2>{t("w.planning.budget.dialogTitle")}</h2>
        <p className="muted small">{t("w.planning.budget.dialogHint")}</p>
        {rows.map((r, i) => (
          <div key={r.id} className="budget-edit">
            <input
              list="budget-categories"
              value={r.category}
              placeholder={t("w.planning.budget.categoryPlaceholder")}
              autoFocus={i === rows.length - 1 && !r.category}
              onChange={(e) => setRows(rows.map((x) => (x.id === r.id ? { ...x, category: e.target.value } : x)))}
            />
            <AmountInput value={r.amount} onChange={(v) => setRows(rows.map((x) => (x.id === r.id ? { ...x, amount: v ?? 0 } : x)))} />
            <button type="button" className="icon danger" title={t("w.planning.budget.remove")} onClick={() => setRows(rows.filter((x) => x.id !== r.id))}>
              ✕
            </button>
          </div>
        ))}
        <datalist id="budget-categories">
          {categories.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <button type="button" className="link" onClick={() => setRows([...rows, { id: newId(), category: "", amount: 0 }])}>
          {t("w.planning.budget.another")}
        </button>
        <div className="actions sheet-actions">
          <button type="button" onClick={onClose}>
            {t("w.planning.cancel")}
          </button>
          <button className="primary" type="submit" disabled={!valid}>
            {t("w.planning.save")}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Hint in the cost form: how much of the category's budget is left. */
export function budgetHint(budgets: BudgetStatus[] | undefined, category: string): string | null {
  const b = budgets?.find((x) => x.category.trim().toLowerCase() === category.trim().toLowerCase());
  if (!b) return null;
  return b.remaining >= 0
    ? t("w.planning.budget.hintLeft", { category: b.category, amount: money(b.remaining), budget: money(b.budget) })
    : t("w.planning.budget.hintOver", { category: b.category, amount: money(-b.remaining) });
}
