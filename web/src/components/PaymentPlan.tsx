import { useMemo, useState } from "react";
import { simulateExtra } from "../core";
import { resetShifts, setOverride, shiftFollowing, type ShiftUnit } from "../debt";
import type { Debt, DebtPlan, Payment } from "../types";
import { fmtDate, money, parseAmount, todayIso } from "../util";
import { t } from "../i18n";

/** t() with the given params shown bold. */
function tb(key: string, params: Record<string, string | number>, bold: string[]) {
  const p: Record<string, string | number> = { ...params };
  bold.forEach((k, i) => (p[k] = `\u0001${i}\u0001`));
  return t(key, p)
    .split("\u0001")
    .map((s, i) => (i % 2 ? <strong key={i}>{params[bold[Number(s)]]}</strong> : s));
}

type PaidState = "auto" | "paid" | "open";

export function PaymentPlan({
  debt,
  plan,
  allowance = null,
  matched,
  onChange,
}: {
  debt: Debt;
  plan: DebtPlan;
  /** Free extra repayment per calendar year (from the contract). */
  allowance?: number | null;
  /** Original due dates confirmed by the bank statement. */
  matched?: Set<string>;
  onChange: (d: Debt) => void;
}) {
  const [shiftFrom, setShiftFrom] = useState<number | null>(null);
  const [amount, setAmount] = useState(1);
  const [unit, setUnit] = useState<ShiftUnit>("months");
  const today = todayIso();
  const isLoan = debt.kind === "loan";
  const hasShifts = plan.payments.some((p) => p.shifted);

  const paidState = (p: Payment): PaidState => (!p.paidManual ? "auto" : p.paid ? "paid" : "open");
  const setPaid = (p: Payment, s: PaidState) =>
    onChange(setOverride(debt, p.originalDate, { paid: s === "auto" ? null : s === "paid" }));

  const status = (p: Payment) => {
    if (p.extra) return <span className="badge kind-extra">{p.paid ? t("w.planning.plan.extraPaid") : t("w.planning.plan.extra")}</span>;
    if (matched?.has(p.originalDate)) return <span className="badge ok" title={t("w.planning.plan.foundInStatement")}>{t("w.planning.plan.account")}</span>;
    if (p.paid) return <span className="badge ok">{t("w.planning.plan.paid")}</span>;
    if (p.date < today) return <span className="badge bad">{t("w.planning.plan.overdue")}</span>;
    return <span className="badge">{t("w.planning.plan.open")}</span>;
  };

  return (
    <div className="plan">
      {plan.warning && <p className="error">{plan.warning}</p>}
      <div className="plan-head">
        <span className="muted small">
          {t("w.planning.plan.hint")}
        </span>
        {hasShifts && (
          <button className="link" onClick={() => onChange(resetShifts(debt))}>
            {t("w.planning.plan.resetShifts")}
          </button>
        )}
      </div>
      {plan.remaining > 0 && <ExtraPayment debt={debt} allowance={allowance} onChange={onChange} />}
      <div className="table-wrap">
        <table className="grid compact">
          <thead>
            <tr>
              <th>{t("w.planning.plan.no")}</th>
              <th>{t("w.planning.plan.due")}</th>
              <th className="r">{t("w.planning.amount")}</th>
              {isLoan && <th className="r">{t("w.planning.plan.interest")}</th>}
              {isLoan && <th className="r">{t("w.planning.plan.principal")}</th>}
              <th className="r">{t("w.planning.plan.restAfter")}</th>
              <th>{t("w.planning.plan.status")}</th>
              <th>{t("w.planning.plan.paidQ")}</th>
              <th>{t("w.planning.note")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {plan.payments.map((p) => (
              <tr key={`${p.originalDate}${p.extra ? "x" : ""}`} className={`${p.paid ? "dim" : ""} ${p.extra ? "extra-row" : ""}`}>
                <td className="c-nr">{p.index}</td>
                <td className="c-due">
                  {p.extra ? (
                    <span className="mono">{fmtDate(p.date)}</span>
                  ) : (
                  <input
                    type="date"
                    value={p.date}
                    onChange={(e) => e.target.value && onChange(setOverride(debt, p.originalDate, { newDate: e.target.value }))}
                  />
                  )}
                  {p.shifted && (
                    <span className="shifted" title={t("w.planning.plan.originally", { date: fmtDate(p.originalDate) })}>
                      {t("w.planning.plan.shifted", { date: fmtDate(p.originalDate) })}
                    </span>
                  )}
                </td>
                <td className="r mono c-amount">{money(p.amount)}</td>
                {isLoan && <td className="r mono c-extra">{money(p.interest)}</td>}
                {isLoan && <td className="r mono c-extra">{money(p.principal)}</td>}
                <td className="r mono c-extra">{money(p.balanceAfter)}</td>
                <td className="c-status">{status(p)}</td>
                <td className="c-paid">
                  {p.extra ? (
                    <span className="muted small">{p.paid ? t("w.planning.plan.paid") : t("w.planning.plan.planned")}</span>
                  ) : (
                  <select value={paidState(p)} onChange={(e) => setPaid(p, e.target.value as PaidState)}>
                    <option value="auto">{t("w.planning.plan.auto")}</option>
                    <option value="paid">{t("w.planning.plan.paid")}</option>
                    <option value="open">{t("w.planning.plan.open")}</option>
                  </select>
                  )}
                </td>
                <td className="c-note">
                  {!p.extra && (
                  <input
                    value={debt.overrides[p.originalDate]?.note ?? ""}
                    placeholder={t("w.planning.note")}
                    onChange={(e) => onChange(setOverride(debt, p.originalDate, { note: e.target.value }))}
                  />
                  )}
                </td>
                <td className="c-action">
                  {p.extra ? (
                    <button className="link danger" onClick={() => onChange(removeExtra(debt, p.originalDate))}>
                      {t("w.planning.plan.remove")}
                    </button>
                  ) : shiftFrom === p.index ? (
                    <span className="shift-box">
                      <input className="tiny" type="number" value={amount} onChange={(e) => setAmount(Math.round(Number(e.target.value)))} />
                      <select value={unit} onChange={(e) => setUnit(e.target.value as ShiftUnit)}>
                        <option value="days">{t("w.planning.plan.days")}</option>
                        <option value="months">{t("w.planning.plan.months")}</option>
                      </select>
                      <button
                        className="primary"
                        onClick={() => {
                          if (amount !== 0) onChange(shiftFollowing(debt, plan.payments, p.index, amount, unit));
                          setShiftFrom(null);
                        }}
                      >
                        {t("w.planning.ok")}
                      </button>
                      <button onClick={() => setShiftFrom(null)}>✕</button>
                    </span>
                  ) : (
                    !p.paid && (
                      <button className="link" onClick={() => setShiftFrom(p.index)} title={t("w.planning.plan.shiftTitle")}>
                        <span className="shift-long">{t("w.planning.plan.shiftFromHere")}</span>
                        <span className="shift-short">{t("w.planning.plan.shift")}</span>
                      </button>
                    )
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function removeExtra(debt: Debt, date: string): Debt {
  const extraPayments = { ...debt.extraPayments };
  delete extraPayments[date];
  return { ...debt, extraPayments };
}

/** Simulate an extra repayment and record it. */
function ExtraPayment({ debt, allowance, onChange }: { debt: Debt; allowance: number | null; onChange: (d: Debt) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const amount = parseAmount(text);
  const [date, setDate] = useState(todayIso());
  const effect = useMemo(() => (amount && amount > 0 && date ? simulateExtra(debt, date, amount) : null), [debt, date, amount]);

  if (!open)
    return (
      <div className="plan-head">
        <button className="link" onClick={() => setOpen(true)}>
          {t("w.planning.plan.simulateExtra")}
        </button>
      </div>
    );
  const isLoan = debt.kind === "loan";
  return (
    <div className="extra-box">
      <div className="form-row">
        <label className="field">
          <span>{t("w.planning.plan.extra")}</span>
          <input inputMode="decimal" className="r" value={text} placeholder={t("w.planning.amount")} onChange={(e) => setText(e.target.value)} />
        </label>
        <label className="field">
          <span>{t("w.planning.savings.at")}</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      {allowance !== null && date && (() => {
        const year = date.slice(0, 4);
        const used = Object.entries(debt.extraPayments ?? {})
          .filter(([d]) => d.startsWith(year))
          .reduce((a, [, v]) => a + v, 0);
        const left = Math.max(0, allowance - used);
        const over = (amount ?? 0) > left + 0.005;
        return (
          <p className={`small ${over ? "error" : "muted"}`}>
            {t("w.planning.plan.allowance", { amount: money(allowance), year, left: money(left) })}
            {over && ` – ${t("w.planning.plan.allowanceOver")}`}
          </p>
        );
      })()}
      {effect && (
        <p className="small">
          {isLoan && (
            <>
              {tb("w.planning.plan.savesInterest", { amount: money(effect.interestSaved) }, ["amount"])} ·{" "}
            </>
          )}
          {effect.paymentsSaved > 0 ? (
            <>
              {tb(
                "w.planning.plan.fewerPayments",
                { count: effect.paymentsSaved, n: effect.paymentsSaved, after: fmtDate(effect.endAfter), before: fmtDate(effect.endBefore) },
                ["n", "after"],
              )}
            </>
          ) : (
            <>{t("w.planning.plan.endStays", { date: fmtDate(effect.endAfter) })}</>
          )}
        </p>
      )}
      <div className="actions">
        <button onClick={() => setOpen(false)}>{t("w.planning.close")}</button>
        <button
          className="primary"
          disabled={!effect}
          onClick={() => {
            onChange({ ...debt, extraPayments: { ...debt.extraPayments, [date]: (debt.extraPayments?.[date] ?? 0) + (amount ?? 0) } });
            setText("");
            setOpen(false);
          }}
        >
          {t("w.planning.plan.commit")}
        </button>
      </div>
    </div>
  );
}
