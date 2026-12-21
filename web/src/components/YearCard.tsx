import { useRef, useState } from "react";
import { isReturnPair } from "../import/returns";
import { saveFile } from "../platform";
import { api } from "../sync/http";
import type { Booking, Project } from "../types";
import { money } from "../util";
import { accountName as accountLabel } from "../util";
import { t } from "../i18n";

const BATCH = 200;
// Moved between own accounts, or a returned debit and its return (no spending, nothing for taxes).
const internal = (b: Booking) => b.category === "Umbuchung" || !!b.matched?.startsWith("transfer:") || isReturnPair(b.matched);

const csvCell = (v: string | number) => {
  const s = typeof v === "number" ? v.toFixed(2).replace(".", ",") : v;
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** CSV for Excel (semicolon, decimal comma, UTF-8 BOM). */
const toCsv = (rows: (string | number)[][]) => new TextEncoder().encode("﻿" + rows.map((r) => r.map(csvCell).join(";")).join("\r\n") + "\r\n");

/** Year view of the bookings: tax-relevant ones (checked by Taler) and CSV exports. */
export function YearCard({ planId, project, year, onChange }: { planId: string; project: Project; year: number; onChange: (p: Project) => void }) {
  const latest = useRef(project);
  latest.current = project;
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const inYear = project.bookings.filter((b) => b.date.startsWith(String(year)));
  if (inYear.length === 0) return null;
  const outgoing = inYear.filter((b) => b.amount < 0 && !internal(b));
  const unchecked = outgoing.filter((b) => b.tax === undefined || b.tax === null);
  const relevant = outgoing.filter((b) => b.tax);
  const totals = new Map<string, number>();
  for (const b of relevant) totals.set(b.tax!, (totals.get(b.tax!) ?? 0) + -b.amount);

  const accountName = (id: string) => accountLabel(project, id);
  const planName = (b: Booking) => {
    const [kind, rest = ""] = (b.matched ?? "").split(/:(.*)/s);
    const id = rest.replace(/:[^:]*$/, "");
    const list = kind === "cost" ? project.costs : kind === "income" ? project.incomes : kind === "debt" ? project.debts : [];
    return list.find((e) => e.id === id)?.name ?? (kind === "transfer" ? t("w.planning.year.transferJoint") : kind === "expense" ? t("w.planning.scenario.kind.expense") : "");
  };
  const category = (b: Booking) => {
    if (b.category) return b.category;
    const [kind, rest = ""] = (b.matched ?? "").split(/:(.*)/s);
    const id = rest.replace(/:[^:]*$/, "");
    return kind === "cost" ? project.costs.find((e) => e.id === id)?.category ?? "" : kind === "debt" ? "Kredite & Raten" : "";
  };

  const check = async () => {
    const todo = unchecked.slice();
    const result = new Map<string, string>();
    try {
      for (let i = 0; i < todo.length; i += BATCH) {
        setBusy(t("w.planning.year.checking", { done: Math.min(i + BATCH, todo.length), total: todo.length }));
        const batch = todo.slice(i, i + BATCH);
        const res = await api<{ booking: string; tax: string }[]>(`/api/plans/${planId}/bank/tax`, {
          method: "POST",
          body: { bookings: batch.map((b) => ({ id: b.id, date: b.date, amount: b.amount, payee: b.payee, purpose: b.purpose })) },
        });
        for (const r of res) result.set(r.booking, r.tax);
      }
      setMsg(t("w.planning.year.checked", { count: result.size, relevant: [...result.values()].filter(Boolean).length }));
    } catch (e) {
      setMsg(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(null);
      if (result.size > 0) {
        const p = latest.current;
        onChange({ ...p, bookings: p.bookings.map((b) => (result.has(b.id) ? { ...b, tax: result.get(b.id)! } : b)) });
      }
    }
  };

  const exportAll = () =>
    saveFile(
      toCsv([
        [
          t("w.planning.date"),
          t("w.planning.year.col.account"),
          t("w.planning.year.col.payeePayer"),
          t("w.planning.year.col.purpose"),
          t("w.planning.amount"),
          t("w.planning.scenario.field.category"),
          t("w.planning.year.col.planEntry"),
          t("w.planning.year.col.source"),
          t("w.planning.year.col.tax"),
        ],
        ...inYear
          .slice()
          .sort((a, b) => a.date.localeCompare(b.date))
          .map((b) => [b.date, accountName(b.account), b.payee, b.purpose, b.amount, category(b), planName(b), b.source, b.tax ?? ""]),
      ]),
      t("w.planning.year.fileAll", { year }),
      "text/csv",
    );
  const exportTax = () =>
    saveFile(
      toCsv([
        [
          t("w.planning.year.col.taxCategory"),
          t("w.planning.date"),
          t("w.planning.year.col.account"),
          t("w.planning.year.col.payee"),
          t("w.planning.year.col.purpose"),
          t("w.planning.amount"),
        ],
        ...relevant
          .slice()
          .sort((a, b) => (a.tax ?? "").localeCompare(b.tax ?? "") || a.date.localeCompare(b.date))
          .map((b) => [b.tax ?? "", b.date, accountName(b.account), b.payee, b.purpose, -b.amount]),
      ]),
      t("w.planning.year.fileTax", { year }),
      "text/csv",
    );

  return (
    <details className="card year-card" data-tour="year">
      <summary>
        <strong>{t("w.planning.year.title", { year })}</strong>
        <span className="muted small"> – {t("w.planning.year.bookings", { count: inYear.length })}</span>
      </summary>
      <h4 className="form-h">{t("w.planning.year.forTax")}</h4>
      {totals.size === 0 ? (
        <p className="muted small">{t("w.planning.year.nothingMarked")}</p>
      ) : (
        [...totals.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => (
            <div key={k} className="settled-row small">
              <span>{k}</span>
              <span className="muted">{relevant.filter((b) => b.tax === k).length}×</span>
              <span className="mono r">{money(v)}</span>
            </div>
          ))
      )}
      <div className="actions">
        {unchecked.length > 0 && (
          <button disabled={!!busy} onClick={check} title={t("w.planning.year.checkTitle")}>
            {busy ?? t("w.planning.year.check", { count: unchecked.length })}
          </button>
        )}
        {relevant.length > 0 && <button onClick={exportTax}>{t("w.planning.year.exportTax")}</button>}
        <button onClick={exportAll}>{t("w.planning.year.exportAll", { year })}</button>
      </div>
      <p className="muted small">
        {t("w.planning.year.footer")}
      </p>
      {msg && <p className="small">{msg}</p>}
    </details>
  );
}
