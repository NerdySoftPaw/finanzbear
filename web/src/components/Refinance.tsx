// "Umschuldung prüfen": a new loan pays off selected debts. Live comparison (monthly
// burden, total cost, break-even) and "Als Planspiel anlegen".
import { useContext, useMemo, useState } from "react";
import { refinance } from "../core";
import { PlanContext } from "../paperless";
import type { Debt, Entry, Project, RefinanceInput } from "../types";
import { addMonths, fmtDate, money, MONTHS_LONG, newId, todayIso, formatLocale } from "../util";
import { AmountInput, DateInput } from "./Fields";
import { MonthChart } from "./Forecast";

const monthName = (m: string | null) => (m ? `${MONTHS_LONG[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}` : "nie");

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
  const [name, setName] = useState("Umschuldung");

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
    debts.push({ ...r.newDebt, id: newId(), name: name.trim() || "Umschuldung" });
    let costs: Entry[] = project.costs;
    if (r.cashFee > 0) {
      costs = [
        ...costs,
        { id: newId(), name: `Gebühr ${name.trim() || "Umschuldung"}`, amount: r.cashFee, interval: "once", startDate: payout, endDate: null, owner: r.newDebt.owner, category: "Kredite & Raten", note: "" },
      ];
    }
    createScenarioFrom(name.trim() || "Umschuldung", { ...project, debts, costs });
    onClose();
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal sheet refinance" onMouseDown={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <h2>Umschuldung prüfen</h2>
        <p className="muted small">Ein neuer Kredit löst die gewählten Raten zum Stichtag ab. Nichts wird geändert, bis du es als Planspiel anlegst.</p>

        <h4 className="form-h">Ablösen</h4>
        {candidates.length === 0 && <p className="muted">Keine laufenden Kredite oder Raten.</p>}
        <ul className="refi-debts">
          {candidates.map((d) => (
            <li key={d.id}>
              <label className="inline-check">
                <input type="checkbox" checked={picked.has(d.id)} onChange={() => toggle(d.id)} /> {d.name}{" "}
                <span className="muted small">
                  {d.provider} · Rest {money(summaryRemaining.get(d.id) ?? 0)}
                  {d.kind === "loan" ? ` · ${d.interestRate.toLocaleString(formatLocale())} %` : " · Ratenkauf"}
                </span>
              </label>
              {picked.has(d.id) && (
                <label className="field refi-penalty">
                  <span>Vorfälligkeit (falls bekannt)</span>
                  <AmountInput allowEmpty value={penalties[d.id] ?? null} onChange={(v) => setPenalties({ ...penalties, [d.id]: v })} />
                </label>
              )}
            </li>
          ))}
        </ul>

        <h4 className="form-h">Neuer Kredit</h4>
        <div className="form-row">
          <label className="field">
            <span>Bezeichnung</span>
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>Auszahlung / Ablösung am</span>
            <DateInput value={payout} onChange={(v) => v && setPayout(v)} />
          </label>
        </div>
        <div className="form-row">
          <label className="field">
            <span>Sollzins % p. a.</span>
            <AmountInput allowEmpty value={interest} onChange={setInterest} />
          </label>
          <label className="field">
            <span>
              <select className="inline-select" value={mode} onChange={(e) => setMode(e.target.value as "months" | "rate")}>
                <option value="months">Laufzeit (Monate)</option>
                <option value="rate">Monatsrate</option>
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
            <span>Gebühr</span>
            <AmountInput allowEmpty value={fee} onChange={setFee} />
          </label>
          <label className="inline-check small refi-fee">
            <input type="checkbox" checked={feeFinanced} onChange={(e) => setFeeFinanced(e.target.checked)} /> mitfinanzieren
          </label>
        </div>

        {r && (
          <>
            <div className="cards stat-row">
              <div className="card stat-tile">
                <div className="muted small">Monatlich</div>
                <strong className="stat-value">{money(r.monthlyNew)}</strong>
                <div className={`small stat-delta ${r.monthlyNew < r.monthlyOld ? "pos" : r.monthlyNew > r.monthlyOld ? "neg" : ""}`}>statt {money(r.monthlyOld)}</div>
              </div>
              <div className="card stat-tile">
                <div className="muted small">Noch zu zahlen</div>
                <strong className="stat-value">{money(r.newTotal)}</strong>
                <div className={`small stat-delta ${r.saving > 0 ? "pos" : "neg"}`}>
                  {r.saving >= 0 ? `${money(r.saving)} günstiger` : `${money(-r.saving)} teurer`} (statt {money(r.oldTotal)})
                </div>
              </div>
              <div className="card stat-tile">
                <div className="muted small">{r.breakEven ? "Lohnt sich ab" : "Lohnt sich"}</div>
                <strong className="stat-value">{r.breakEven ? monthName(r.breakEven) : "insgesamt nicht"}</strong>
                {!r.breakEven && r.monthlyNew < r.monthlyOld && (
                  <div className="small muted">dafür {money(r.monthlyOld - r.monthlyNew)} weniger im Monat</div>
                )}
                <div className="small muted">
                  neuer Kredit: {money(r.newDebt.amount)}, fertig {r.newPlanEnd ? fmtDate(r.newPlanEnd) : "–"}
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
                  <th>Abgelöst</th>
                  <th className="num">Restschuld</th>
                  <th className="num">entfällt</th>
                  <th className="num">davon Zinsen</th>
                  <th>wäre fertig</th>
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
                    <strong>{name || "Umschuldung"}</strong>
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
                { label: "Ohne Umschuldung", cls: "series-1", values: r.months.map((m) => m.old) },
                { label: "Mit Umschuldung", cls: "series-2", values: r.months.map((m) => m.new) },
              ]}
              title="Monatliche Raten mit und ohne Umschuldung"
            />
          </>
        )}

        <div className="actions">
          <span />
          <button type="button" onClick={onClose}>
            Schließen
          </button>
          <button type="button" className="primary" disabled={!r || !createScenarioFrom} onClick={create}>
            Als Planspiel anlegen
          </button>
        </div>
      </div>
    </div>
  );
}
