// Household overview cards: emergency fund ("Notgroschen"), subscriptions ("Abos")
// and net worth over time ("Vermögen").
import { useMemo, useState } from "react";
import { emergencyFund, netWorth, subscriptions } from "../core";
import { INTERVALS, JOINT, type Project, type Savings } from "../types";
import { fmtDate, money, MONTHS_LONG, ownerName, todayIso } from "../util";
import { MonthChart } from "./Forecast";
import { newSavings } from "./SavingsList";

const monthName = (iso: string) => `${MONTHS_LONG[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/** Notgroschen: three months of expenses as target, progress of the fund. */
export function EmergencyFundCard({ project, onChange }: { project: Project; onChange: (savings: Savings[]) => void }) {
  const f = useMemo(() => emergencyFund(project), [project]);
  if (f.monthlyNeed <= 0) return null;
  const share = f.target > 0 ? Math.min(1, f.current / f.target) : 0;
  const fund = project.savings.find((s) => s.id === f.fund);
  const adopt = () => {
    if (fund) onChange(project.savings.map((s) => (s.id === fund.id ? { ...s, goalAmount: f.target } : s)));
    else onChange([...project.savings, { ...newSavings(project, JOINT), name: "Notgroschen", balance: 0, balanceDate: todayIso(), goalAmount: f.target }]);
  };
  return (
    <div className="card emergency-card">
      <h3>Notgroschen-Ziel</h3>
      <p className="small muted">
        {f.months} Monate Ausgaben: {money(f.monthlyNeed)} im Monat
        {f.actualMonthly !== null && f.actualMonthly > f.plannedMonthly ? " (laut Bank, mehr als geplant)" : " (laut Plan)"}
      </p>
      <div className="result">
        <span>Ziel</span>
        <strong>{money(f.target)}</strong>
      </div>
      {fund ? (
        <>
          <div className="bar">
            <div style={{ width: `${Math.round(share * 100)}%` }} />
          </div>
          <p className="small">
            „{f.fundName}“: {money(f.current)} ({Math.round(share * 100)} %)
            {f.reachedOn
              ? ` · bei ${money(f.monthlyRate)}/Monat erreicht im ${monthName(f.reachedOn)}`
              : share >= 1
                ? " · erreicht 🎉"
                : " · ohne Sparrate noch kein Termin"}
          </p>
          {fund.goalAmount !== f.target && (
            <button type="button" className="small" onClick={adopt}>
              Als Sparziel von „{f.fundName}“ übernehmen
            </button>
          )}
        </>
      ) : (
        <button type="button" className="small" onClick={adopt}>
          Notgroschen mit diesem Ziel anlegen
        </button>
      )}
    </div>
  );
}

/** Abos: all subscriptions with yearly cost, last debit, price changes, notice. */
export function SubscriptionsCard({ project }: { project: Project }) {
  const list = useMemo(() => subscriptions(project), [project]);
  const [open, setOpen] = useState(false);
  if (list.length === 0) return null;
  const yearly = list.reduce((a, s) => a + s.yearly, 0);
  const interval = (i: string) => INTERVALS.find((x) => x.value === i)?.label ?? i;
  const flagged = list.filter((s) => s.silent || s.bookedAverage !== null || s.noticeBy).length;
  return (
    <div className="card subs-card">
      <div className="card-head">
        <h3>Abos & Mitgliedschaften</h3>
        <button type="button" className="link small" onClick={() => setOpen(!open)}>
          {open ? "weniger" : `alle ${list.length}`}
        </button>
      </div>
      <p className="small">
        <strong>{money(yearly)}</strong> im Jahr · {money(yearly / 12)} im Monat
        {flagged > 0 ? ` · ${flagged} mit Hinweis` : ""}
      </p>
      <ul className="small rec-list subs-list">
        {(open ? list : list.filter((s) => s.silent || s.bookedAverage !== null || s.noticeBy).concat(list).slice(0, 5)).map((s, i, arr) =>
          arr.findIndex((x) => x.id === s.id) !== i ? null : (
            <li key={s.id}>
              <strong>{s.name}</strong> · {money(s.amount)} {interval(s.interval).toLowerCase()} · {money(s.yearly)}/Jahr · {ownerName(project, s.owner)}
              {s.lastBooking && <span className="muted"> · zuletzt {fmtDate(s.lastBooking)}</span>}
              {s.silent && <span className="warn-text"> · seit Längerem nicht abgebucht – noch aktiv?</span>}
              {s.bookedAverage !== null && <span className="warn-text"> · abgebucht Ø {money(s.bookedAverage)}</span>}
              {s.noticeBy && <span> · kündbar bis {fmtDate(s.noticeBy)}</span>}
            </li>
          ),
        )}
      </ul>
    </div>
  );
}

/** Vermögen: accounts + savings − debt, last 12 months and the next 12. */
export function NetWorthCard({ project }: { project: Project }) {
  const pts = useMemo(() => netWorth(project, 12, 12), [project]);
  if (pts.length === 0 || pts.every((p) => p.accounts === null && p.savings === 0 && p.debt === 0)) return null;
  const past = pts.filter((p) => !p.future);
  const now = past[past.length - 1];
  const first = pts[0];
  const last = pts[pts.length - 1];
  const lastPast = past.length - 1;
  return (
    <div className="card networth-card">
      <h3>Vermögen</h3>
      <p className="small muted">Konten mit bekanntem Stand + Erspartes − Restschulden{now.accounts === null ? " (noch kein Kontostand eingetragen)" : ""}</p>
      <div className="networth-row">
        <div>
          <div className="muted small">heute</div>
          <strong className="stat-value">{money(now.net)}</strong>
        </div>
        <div>
          <div className="muted small">seit {monthName(first.month)}</div>
          <strong className={now.net >= first.net ? "pos-text" : "warn-text"}>
            {now.net >= first.net ? "+" : "−"}
            {money(Math.abs(now.net - first.net))}
          </strong>
        </div>
        <div>
          <div className="muted small">{monthName(last.month)} (Plan)</div>
          <strong>{money(last.net)}</strong>
        </div>
      </div>
      <MonthChart
        months={pts.map((p) => p.month)}
        series={[
          { label: "bisher", cls: "series-1", values: pts.map((p, i) => (i <= lastPast ? p.net : null)) },
          { label: "laut Plan", cls: "series-2", values: pts.map((p, i) => (i >= lastPast ? p.net : null)) },
        ]}
        title="Vermögen bisher und laut Plan"
      />
    </div>
  );
}
