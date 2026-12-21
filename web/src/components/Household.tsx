// Household overview cards: emergency fund ("Notgroschen"), subscriptions ("Abos")
// and net worth over time ("Vermögen").
import { useMemo, useState } from "react";
import { emergencyFund, netWorth, subscriptions } from "../core";
import { JOINT, type Project, type Savings } from "../types";
import { fmtDate, money, monthsLong, ownerName, todayIso } from "../util";
import { intervalLabel } from "@finanzbear/core";
import { t } from "../i18n";
import { MonthChart } from "./Forecast";
import { newSavings } from "./SavingsList";

const monthName = (iso: string) => `${monthsLong()[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/** Notgroschen: three months of expenses as target, progress of the fund. */
export function EmergencyFundCard({ project, onChange }: { project: Project; onChange: (savings: Savings[]) => void }) {
  const f = useMemo(() => emergencyFund(project), [project]);
  if (f.monthlyNeed <= 0) return null;
  const share = f.target > 0 ? Math.min(1, f.current / f.target) : 0;
  const fund = project.savings.find((s) => s.id === f.fund);
  const adopt = () => {
    if (fund) onChange(project.savings.map((s) => (s.id === fund.id ? { ...s, goalAmount: f.target } : s)));
    // The name stays German: the core finds the emergency fund by its name ("notgroschen", …).
    else onChange([...project.savings, { ...newSavings(project, JOINT), name: t("w.entries.household.fundName"), balance: 0, balanceDate: todayIso(), goalAmount: f.target }]);
  };
  return (
    <div className="card emergency-card">
      <h3>{t("w.entries.household.fundTitle")}</h3>
      <p className="small muted">
        {t(f.actualMonthly !== null && f.actualMonthly > f.plannedMonthly ? "w.entries.household.fundNeedBank" : "w.entries.household.fundNeedPlan", { count: f.months, amount: money(f.monthlyNeed) })}
      </p>
      <div className="result">
        <span>{t("w.entries.household.goal")}</span>
        <strong>{money(f.target)}</strong>
      </div>
      {fund ? (
        <>
          <div className="bar">
            <div style={{ width: `${Math.round(share * 100)}%` }} />
          </div>
          <p className="small">
            {t("w.entries.household.fundProgress", { name: f.fundName, amount: money(f.current), percent: Math.round(share * 100) })}
            {" · "}
            {f.reachedOn
              ? t("w.entries.household.reachedOn", { rate: money(f.monthlyRate), month: monthName(f.reachedOn) })
              : share >= 1
                ? t("w.entries.household.reached")
                : t("w.entries.household.noDate")}
          </p>
          {fund.goalAmount !== f.target && (
            <button type="button" className="small" onClick={adopt}>
              {t("w.entries.household.adoptGoal", { name: f.fundName })}
            </button>
          )}
        </>
      ) : (
        <button type="button" className="small" onClick={adopt}>
          {t("w.entries.household.createFund")}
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
  const flagged = list.filter((s) => s.silent || s.bookedAverage !== null || s.noticeBy).length;
  return (
    <div className="card subs-card">
      <div className="card-head">
        <h3>{t("w.entries.household.subsTitle")}</h3>
        <button type="button" className="link small" onClick={() => setOpen(!open)}>
          {open ? t("w.entries.household.less") : t("w.entries.household.allN", { count: list.length })}
        </button>
      </div>
      <p className="small">
        <strong>{money(yearly)}</strong> {t("w.entries.household.subsYearMonth", { monthly: money(yearly / 12) })}
        {flagged > 0 ? ` · ${t("w.entries.household.flagged", { count: flagged })}` : ""}
      </p>
      <ul className="small rec-list subs-list">
        {(open ? list : list.filter((s) => s.silent || s.bookedAverage !== null || s.noticeBy).concat(list).slice(0, 5)).map((s, i, arr) =>
          arr.findIndex((x) => x.id === s.id) !== i ? null : (
            <li key={s.id}>
              <strong>{s.name}</strong> · {money(s.amount)} {intervalLabel(s.interval).toLowerCase()} · {t("w.entries.household.perYear", { amount: money(s.yearly) })} · {ownerName(project, s.owner)}
              {s.lastBooking && <span className="muted"> · {t("w.entries.household.lastDebit", { date: fmtDate(s.lastBooking) })}</span>}
              {s.silent && <span className="warn-text"> · {t("w.entries.household.silent")}</span>}
              {s.bookedAverage !== null && <span className="warn-text"> · {t("w.entries.household.bookedAverage", { amount: money(s.bookedAverage) })}</span>}
              {s.noticeBy && <span> · {t("w.entries.contract.noticeBy", { date: fmtDate(s.noticeBy) })}</span>}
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
      <h3>{t("w.entries.household.netWorth")}</h3>
      <p className="small muted">{now.accounts === null ? t("w.entries.household.netWorthNoBalance") : t("w.entries.household.netWorthHint")}</p>
      <div className="networth-row">
        <div>
          <div className="muted small">{t("w.entries.household.today")}</div>
          <strong className="stat-value">{money(now.net)}</strong>
        </div>
        <div>
          <div className="muted small">{t("w.entries.household.since", { month: monthName(first.month) })}</div>
          <strong className={now.net >= first.net ? "pos-text" : "warn-text"}>
            {now.net >= first.net ? "+" : "−"}
            {money(Math.abs(now.net - first.net))}
          </strong>
        </div>
        <div>
          <div className="muted small">{t("w.entries.household.planMonth", { month: monthName(last.month) })}</div>
          <strong>{money(last.net)}</strong>
        </div>
      </div>
      <MonthChart
        months={pts.map((p) => p.month)}
        series={[
          { label: t("w.entries.household.past"), cls: "series-1", values: pts.map((p, i) => (i <= lastPast ? p.net : null)) },
          { label: t("w.entries.household.perPlan"), cls: "series-2", values: pts.map((p, i) => (i >= lastPast ? p.net : null)) },
        ]}
        title={t("w.entries.household.chartTitle")}
      />
    </div>
  );
}
