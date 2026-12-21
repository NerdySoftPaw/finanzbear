import { useMemo, useState } from "react";
import { expectedPayments } from "../core";
import { setOverride } from "../debt";
import type { Transaction } from "../import/csv";
import { reconcile, toBankMatch, type Candidate } from "../import/reconcile";
import { storeStatement } from "../import/bookings";
import type { Expected, Project } from "../types";
import { t } from "../i18n";
import { fmtDate, money } from "../util";

const KIND = { cost: "w.accounts.kind.cost", income: "w.accounts.kind.income", debt: "w.accounts.kind.debt" } as const;
const key = (e: Expected) => `${e.kind}:${e.entity}:${e.due}`;
const addDays = (d: string, n: number) =>
  new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);

/** Bank statement ↔ plan: confirm payments, find missing ones and different amounts. */
export function ReconcilePanel({
  project,
  txs,
  storeOn,
  onApply,
  onClose,
}: {
  project: Project;
  txs: Transaction[];
  /** Account to keep the bookings on (null = only confirm payments). */
  storeOn: string | null;
  onApply: (project: Project, summary: string) => void;
  onClose: () => void;
}) {
  const result = useMemo(() => {
    const dates = txs.map((t) => t.date).sort();
    if (dates.length === 0) return null;
    const expected = expectedPayments(
      project,
      addDays(dates[0], -10),
      addDays(dates[dates.length - 1], 10),
    );
    return reconcile(txs, expected, project.matches);
    // Recompute only for a new statement, not on every remote change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txs]);
  const [chosen, setChosen] = useState<Set<string>>(
    () =>
      new Set(
        result?.matches
          .filter((m) => m.confidence === "sure")
          .map((m) => key(m.expected)),
      ),
  );
  const [adopt, setAdopt] = useState<Set<string>>(new Set());
  const [markOpen, setMarkOpen] = useState<Set<string>>(
    () => new Set(result?.missing.filter((e) => e.kind === "debt").map(key)),
  );
  if (!result) return <p className="muted">{t("w.accounts.reconcile.empty")}</p>;

  const toggle = (
    set: Set<string>,
    setter: (s: Set<string>) => void,
    k: string,
  ) => {
    const n = new Set(set);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    setter(n);
  };
  const sure = result.matches.filter((m) => m.confidence === "sure");
  const check = result.matches.filter((m) => m.confidence === "check");

  const apply = () => {
    let p: Project = { ...project };
    const picked = result.matches.filter((m) => chosen.has(key(m.expected)));
    p.matches = [
      ...p.matches,
      ...picked.map((m) => toBankMatch(m, m.confidence === "sure")),
    ];
    for (const m of picked) {
      const e = m.expected;
      if (e.kind === "debt")
        p.debts = p.debts.map((d) =>
          d.id === e.entity ? setOverride(d, e.due, { paid: true }) : d,
        );
      if (adopt.has(key(e)) && e.kind !== "debt") {
        const amount = Math.round(Math.abs(m.tx.amount) * 100) / 100;
        const list = e.kind === "cost" ? "costs" : "incomes";
        p = {
          ...p,
          [list]: p[list].map((x) =>
            x.id === e.entity ? { ...x, amount } : x,
          ),
        };
      }
    }
    const open = result.missing.filter(
      (e) => e.kind === "debt" && markOpen.has(key(e)),
    );
    for (const e of open)
      p.debts = p.debts.map((d) =>
        d.id === e.entity ? setOverride(d, e.due, { paid: false }) : d,
      );
    if (storeOn) p = storeStatement(p, storeOn, txs, new Map(picked.map((m) => [m.tx, key(m.expected)])));
    const parts = [t("w.accounts.reconcile.confirmed", { count: picked.length })];
    if (open.length) parts.push(t("w.accounts.reconcile.markedOpen", { count: open.length }));
    if (storeOn) parts.push(t("w.accounts.reconcile.stored", { count: txs.length }));
    onApply(p, parts.join(", "));
  };

  const row = (m: Candidate) => {
    const e = m.expected;
    const k = key(e);
    return (
      <div key={k} className={`rec-row ${chosen.has(k) ? "" : "off"}`}>
        <input
          type="checkbox"
          checked={chosen.has(k)}
          onChange={() => toggle(chosen, setChosen, k)}
        />
        <div className="rec-main">
          <strong>{e.name}</strong>{" "}
          <span className={`badge kind-${e.kind}`}>{t(KIND[e.kind])}</span>
          <span className="muted small">
            {t("w.accounts.reconcile.due", { date: fmtDate(e.date), amount: money(e.amount) })}
          </span>
          <span className="small">
            ↔ {fmtDate(m.tx.date)} {m.tx.payee || m.tx.purpose}{" "}
            <strong className="mono">{money(Math.abs(m.tx.amount))}</strong>
            <span className="muted"> · {m.reasons.join(", ")}</span>
          </span>
          {m.amountDiffers && (
            <span className="small warn-text">
              {t("w.accounts.reconcile.amountDiffers", { actual: money(Math.abs(m.tx.amount)), planned: money(e.amount) })}
              {e.kind !== "debt" && chosen.has(k) && (
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={adopt.has(k)}
                    onChange={() => toggle(adopt, setAdopt, k)}
                  />{" "}
                  {t("w.accounts.reconcile.adopt")}
                </label>
              )}
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="reconcile">
      <p className="small">
        {t("w.accounts.reconcile.period", { from: fmtDate(result.from), to: fmtDate(result.to) })} · {t("w.accounts.bookings", { count: txs.length })} ·{" "}
        {t("w.accounts.reconcile.assigned", { count: result.matches.length })}
      </p>
      {sure.length > 0 && (
        <section>
          <h4 className="form-h">{t("w.accounts.reconcile.sure", { count: sure.length })}</h4>
          {sure.map(row)}
        </section>
      )}
      {check.length > 0 && (
        <section>
          <h4 className="form-h">{t("w.accounts.reconcile.check", { count: check.length })}</h4>
          {check.map(row)}
        </section>
      )}
      {result.missing.length > 0 && (
        <section>
          <h4 className="form-h">
            {t("w.accounts.reconcile.missing", { count: result.missing.length })}
          </h4>
          {result.missing.map((e) => (
            <div key={key(e)} className="rec-row missing">
              <span className="warn-text">!</span>
              <div className="rec-main">
                <strong>{e.name}</strong>{" "}
                <span className={`badge kind-${e.kind}`}>{t(KIND[e.kind])}</span>
                <span className="muted small">
                  {t("w.accounts.reconcile.dueOtherAccount", { date: fmtDate(e.date), amount: money(e.amount) })}
                </span>
                {e.kind === "debt" && (
                  <label className="inline-check small">
                    <input
                      type="checkbox"
                      checked={markOpen.has(key(e))}
                      onChange={() => toggle(markOpen, setMarkOpen, key(e))}
                    />{" "}
                    {t("w.accounts.reconcile.markOpen")}
                  </label>
                )}
              </div>
            </div>
          ))}
        </section>
      )}
      {result.matches.length === 0 && result.missing.length === 0 && (
        <p className="muted">
          {t("w.accounts.reconcile.nothingExpected")}
        </p>
      )}
      <div className="actions sheet-actions">
        <button onClick={onClose}>{t("w.accounts.cancel")}</button>
        <button
          className="primary"
          disabled={chosen.size === 0 && markOpen.size === 0 && !storeOn}
          onClick={apply}
        >
          {t("w.accounts.reconcile.apply")}
        </button>
      </div>
    </div>
  );
}
