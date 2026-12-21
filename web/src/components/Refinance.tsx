// "Umschuldung prüfen": a new loan pays off selected debts. Live comparison (monthly
// burden, total cost, break-even) and "Als Planspiel anlegen".
import { useContext, useMemo, useState } from "react";
import { refinance } from "../core";
import { PlanContext } from "../paperless";
import type { Debt, Entry, Project, RefinanceInput } from "../types";
import { addMonths, fmtDate, money, monthsLong, newId, todayIso, formatLocale } from "../util";
import { t } from "../i18n";
import { AmountInput, DateInput } from "./Fields";
import { MonthChart } from "./Forecast";

const monthName = (m: string | null) => (m ? `${monthsLong()[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}` : t("w.planning.refi.never"));

export function Refinance({ project, summaryRemaining, onClose }: { project: Project; summaryRemaining: Map<string, number>; onClose: () => void }) {
  const createScenarioFrom = useContext(PlanContext)?.createScenarioFrom;
  const candidates = project.debts.filter((d) => (d.kind === "loan" || d.kind === "installments") && (summaryRemaining.get(d.id) ?? 0) > 0.005);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [payout, setPayout] = useState(() => addMonths(todayIso().slice(0, 8) + "01", 1));
  const [interest, setInterest] = useState<number | null>(6.0);
  const [mode, setMode] = useState<"months" | "rate">("months");
  const [months, setMonths] = useState<number | null>(48);
  const [rate, setRate] = useState<number | null>(null);
  const [fee, setFee] = useState<number | null>(0);
  const [feeFinanced, setFeeFinanced] = useState(true);
  const [penalties, setPenalties] = useState<Record<string, number | null>>({});
  const defaultName = t("w.planning.refi.defaultName");
  const [name, setName] = useState(defaultName);

  const input: RefinanceInput | null =
    picked.size > 0 && interest !== null && (mode === "rate" ? !!rate : !!months)
      ? {
          debts: [...picked],
          payoutDate: payout,
          interestRate: interest,
          rate: mode === "rate" ? rate : null,
          months: mode === "months" ? months : null,
          fee: fee ?? 0,
          feeFinanced,
          penalties: Object.fromEntries(Object.entries(penalties).filter(([id, v]) => picked.has(id) && v)) as Record<string, number>,
          name,
        }
      : null;
  const r = useMemo(() => (input ? refinance(project, input) : null), [project, JSON.stringify(input)]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const create = () => {
    if (!r || !createScenarioFrom) return;
    const debts: Debt[] = project.debts.map((d) => {
      const o = r.old.find((x) => x.id === d.id);
      if (!o || o.balance <= 0) return d;
      const extraPayments = { ...(d.extraPayments ?? {}) };
      extraPayments[payout] = Math.round(((extraPayments[payout] ?? 0) + o.balance) * 100) / 100;
      return { ...d, extraPayments };
    });
    debts.push({ ...r.newDebt, id: newId(), name: name.trim() || defaultName });
    let costs: Entry[] = project.costs;
    if (r.cashFee > 0) {
      costs = [
        ...costs,
        { id: newId(), name: t("w.planning.refi.feeName", { name: name.trim() || defaultName }), amount: r.cashFee, interval: "once", startDate: payout, endDate: null, owner: r.newDebt.owner, category: "Kredite & Raten", note: "" },
      ];
    }
    createScenarioFrom(name.trim() || defaultName, { ...project, debts, costs });
    onClose();
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal sheet refinance" onMouseDown={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <h2>{t("w.planning.refi.title")}</h2>
        <p className="muted small">{t("w.planning.refi.intro")}</p>

        <h4 className="form-h">{t("w.planning.refi.payOff")}</h4>
        {candidates.length === 0 && <p className="muted">{t("w.planning.refi.noCandidates")}</p>}
        <ul className="refi-debts">
          {candidates.map((d) => (
            <li key={d.id}>
              <label className="inline-check">
                <input type="checkbox" checked={picked.has(d.id)} onChange={() => toggle(d.id)} /> {d.name}{" "}
                <span className="muted small">
                  {d.provider} · {t("w.planning.refi.rest", { amount: money(summaryRemaining.get(d.id) ?? 0) })}
                  {d.kind === "loan" ? ` · ${d.interestRate.toLocaleString(formatLocale())} %` : ` · ${t("w.planning.refi.instalmentPurchase")}`}
                </span>
              </label>
              {picked.has(d.id) && (
                <label className="field refi-penalty">
                  <span>{t("w.planning.refi.penalty")}</span>
                  <AmountInput allowEmpty value={penalties[d.id] ?? null} onChange={(v) => setPenalties({ ...penalties, [d.id]: v })} />
                </label>
              )}
            </li>
          ))}
        </ul>

        <h4 className="form-h">{t("w.planning.refi.newLoan")}</h4>
        <div className="form-row">
          <label className="field">
            <span>{t("w.planning.debt.name")}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>{t("w.planning.refi.payoutOn")}</span>
            <DateInput value={payout} onChange={(v) => v && setPayout(v)} />
          </label>
        </div>
        <div className="form-row">
          <label className="field">
            <span>{t("w.planning.debt.interestRate")}</span>
            <AmountInput allowEmpty value={interest} onChange={setInterest} />
          </label>
          <label className="field">
            <span>
              <select className="inline-select" value={mode} onChange={(e) => setMode(e.target.value as "months" | "rate")}>
                <option value="months">{t("w.planning.refi.termMonths")}</option>
                <option value="rate">{t("w.planning.refi.monthlyRate")}</option>
              </select>
            </span>
            {mode === "months" ? (
              <input type="number" min={1} max={240} value={months ?? ""} onChange={(e) => setMonths(e.target.value ? Number(e.target.value) : null)} />
            ) : (
              <AmountInput allowEmpty value={rate} onChange={setRate} />
            )}
          </label>
        </div>
        <div className="form-row">
          <label className="field">
            <span>{t("w.planning.refi.fee")}</span>
            <AmountInput allowEmpty value={fee} onChange={setFee} />
          </label>
          <label className="inline-check small refi-fee">
            <input type="checkbox" checked={feeFinanced} onChange={(e) => setFeeFinanced(e.target.checked)} /> {t("w.planning.refi.financeFee")}
          </label>
        </div>

        {r && (
          <>
            <div className="cards stat-row">
              <div className="card stat-tile">
                <div className="muted small">{t("w.planning.refi.monthly")}</div>
                <strong className="stat-value">{money(r.monthlyNew)}</strong>
                <div className={`small stat-delta ${r.monthlyNew < r.monthlyOld ? "pos" : r.monthlyNew > r.monthlyOld ? "neg" : ""}`}>{t("w.planning.refi.insteadOf", { amount: money(r.monthlyOld) })}</div>
              </div>
              <div className="card stat-tile">
                <div className="muted small">{t("w.planning.refi.stillToPay")}</div>
                <strong className="stat-value">{money(r.newTotal)}</strong>
                <div className={`small stat-delta ${r.saving > 0 ? "pos" : "neg"}`}>
                  {r.saving >= 0
                    ? t("w.planning.refi.cheaper", { amount: money(r.saving), old: money(r.oldTotal) })
                    : t("w.planning.refi.dearer", { amount: money(-r.saving), old: money(r.oldTotal) })}
                </div>
              </div>
              <div className="card stat-tile">
                <div className="muted small">{r.breakEven ? t("w.planning.refi.paysOffFrom") : t("w.planning.refi.paysOff")}</div>
                <strong className="stat-value">{r.breakEven ? monthName(r.breakEven) : t("w.planning.refi.notOverall")}</strong>
                {!r.breakEven && r.monthlyNew < r.monthlyOld && (
                  <div className="small muted">{t("w.planning.refi.butLess", { amount: money(r.monthlyOld - r.monthlyNew) })}</div>
                )}
                <div className="small muted">
                  {t("w.planning.refi.newLoanSummary", { amount: money(r.newDebt.amount), end: r.newPlanEnd ? fmtDate(r.newPlanEnd) : "–" })}
                </div>
              </div>
            </div>
            {r.warnings.length > 0 && (
              <div className="warnings small">
                {r.warnings.map((w) => (
                  <div key={w}>{w}</div>
                ))}
              </div>
            )}
            <div className="table-scroll">
            <table className="forecast-table small">
              <thead>
                <tr>
                  <th>{t("w.planning.refi.colPaidOff")}</th>
                  <th className="num">{t("w.planning.forecast.debt")}</th>
                  <th className="num">{t("w.planning.refi.colDropped")}</th>
                  <th className="num">{t("w.planning.refi.colInterest")}</th>
                  <th>{t("w.planning.refi.colWouldEnd")}</th>
                </tr>
              </thead>
              <tbody>
                {r.old.map((o) => (
                  <tr key={o.id}>
                    <td>{o.name}</td>
                    <td className="num">{money(o.balance)}</td>
                    <td className="num">{money(o.futurePayments)}</td>
                    <td className="num">{money(o.futureInterest)}</td>
                    <td>{o.endDate ? fmtDate(o.endDate) : "–"}</td>
                  </tr>
                ))}
                <tr>
                  <td>
                    <strong>{name || defaultName}</strong>
                  </td>
                  <td className="num">{money(r.newDebt.amount)}</td>
                  <td className="num">{money(r.newPayments)}</td>
                  <td className="num">{money(r.newInterest)}</td>
                  <td>{r.newPlanEnd ? fmtDate(r.newPlanEnd) : "–"}</td>
                </tr>
              </tbody>
            </table>
            </div>
            <MonthChart
              months={r.months.map((m) => m.month)}
              series={[
                { label: t("w.planning.refi.without"), cls: "series-1", values: r.months.map((m) => m.old) },
                { label: t("w.planning.refi.with"), cls: "series-2", values: r.months.map((m) => m.new) },
              ]}
              title={t("w.planning.refi.chartTitle")}
            />
          </>
        )}

        <div className="actions">
          <span />
          <button type="button" onClick={onClose}>
            {t("w.planning.close")}
          </button>
          <button type="button" className="primary" disabled={!r || !createScenarioFrom} onClick={create}>
            {t("w.planning.refi.createScenario")}
          </button>
        </div>
      </div>
    </div>
  );
}
