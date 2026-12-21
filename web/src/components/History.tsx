import { useEffect, useState } from "react";
import { compute } from "../core";
import { api } from "../sync/http";
import type { Amount, Project, Summary } from "../types";
import { t } from "../i18n";
import { categoryLabel, money, monthsLong } from "../util";

interface Snapshot {
  month: string;
  income: number;
  costs: number;
  debt: number;
  savings: number;
  balance: number;
  savingsBalance: number;
  debtRemaining: number;
  categories: Amount[];
}

function prevMonth(m: string) {
  const [y, mm] = m.split("-").map(Number);
  return mm === 1 ? `${y - 1}-12` : `${y}-${String(mm - 1).padStart(2, "0")}`;
}

const monthName = (m: string) => `${monthsLong()[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;

function Delta({ v, inverse = false }: { v: number; inverse?: boolean }) {
  if (Math.abs(v) < 0.005) return <span className="muted">±0</span>;
  // For costs, more is bad (inverse); for the balance, more is good.
  const good = inverse ? v < 0 : v > 0;
  return (
    <span className={good ? "pos-text" : "error"}>
      {v > 0 ? "▲ +" : "▼ "}
      {money(v)}
    </span>
  );
}

/** Reference month vs. the month before (computed live from the plan). */
export function MonthComparison({ project, summary }: { project: Project; summary: Summary }) {
  const [prev, setPrev] = useState<Summary | null>(null);
  const pm = prevMonth(project.referenceMonth);
  useEffect(() => {
    let alive = true;
    compute({ ...project, referenceMonth: pm }).then((s) => alive && setPrev(s));
    return () => {
      alive = false;
    };
  }, [project, pm]);
  if (!prev) return null;

  const out = (s: Summary) => s.totalCosts + s.totalDebt + s.totalSavings;
  const cats = new Map<string, [number, number]>();
  for (const c of prev.categories) cats.set(c.label, [c.amount, 0]);
  for (const c of summary.categories) cats.set(c.label, [cats.get(c.label)?.[0] ?? 0, c.amount]);
  const changes = [...cats.entries()]
    .map(([label, [a, b]]) => ({ label, delta: b - a }))
    .filter((c) => Math.abs(c.delta) >= 0.01)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, 5);

  return (
    <div className="card">
      <h3>{t("w.planning.history.compareTo", { month: monthName(pm) })}</h3>
      <dl>
        <dt>{t("w.planning.history.income")}</dt>
        <dd>
          {money(summary.totalIncome)} <Delta v={summary.totalIncome - prev.totalIncome} />
        </dd>
        <dt>{t("w.planning.history.spendingAll")}</dt>
        <dd>
          {money(out(summary))} <Delta v={out(summary) - out(prev)} inverse />
        </dd>
        <dt>{t("w.planning.history.balance")}</dt>
        <dd>
          {money(summary.balance)} <Delta v={summary.balance - prev.balance} />
        </dd>
      </dl>
      {changes.length > 0 ? (
        <>
          <h4>{t("w.planning.history.biggest")}</h4>
          {changes.map((c) => (
            <div key={c.label} className="kv-row">
              <span>{categoryLabel(c.label)}</span>
              <Delta v={c.delta} inverse />
            </div>
          ))}
        </>
      ) : (
        <p className="muted small">{t("w.planning.history.noChange")}</p>
      )}
    </div>
  );
}

/** Stored month-end snapshots ("Monatsstände"). */
export function SnapshotHistory({ planId }: { planId: string }) {
  const [rows, setRows] = useState<Snapshot[] | null>(null);
  useEffect(() => {
    api<Snapshot[]>(`/api/plans/${planId}/history`)
      .then(setRows)
      .catch(() => setRows(null));
  }, [planId]);
  return (
    <div className="card">
      <h3>{t("w.planning.history.title")}</h3>
      {!rows || rows.length === 0 ? (
        <p className="muted small">{t("w.planning.history.empty")}</p>
      ) : (
        <div className="table-wrap">
          <table className="grid compact">
            <thead>
              <tr>
                <th>{t("w.planning.history.month")}</th>
                <th className="r">{t("w.planning.history.income")}</th>
                <th className="r">{t("w.planning.history.spending")}</th>
                <th className="r">{t("w.planning.history.balance")}</th>
                <th className="r">{t("w.planning.history.savings")}</th>
                <th className="r">{t("w.planning.history.debt")}</th>
              </tr>
            </thead>
            <tbody>
              {[...rows].reverse().map((r) => (
                <tr key={r.month}>
                  <td>{monthName(r.month)}</td>
                  <td className="r mono">{money(r.income)}</td>
                  <td className="r mono">{money(r.costs + r.debt + r.savings)}</td>
                  <td className={`r mono ${r.balance < 0 ? "neg" : ""}`}>{money(r.balance)}</td>
                  <td className="r mono">{money(r.savingsBalance)}</td>
                  <td className="r mono">{money(r.debtRemaining)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
