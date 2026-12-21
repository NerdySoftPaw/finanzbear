// "Auswertung": the detailed breakdown per person, analyses and charts of a reference month.
import { JOINT_NAME, type Project, type Summary } from "../types";
import { fmtDate, months, monthsLong, money, percent, formatLocale, categoryLabel, jointLabel } from "../util";
import { t } from "../i18n";
import { useContext } from "react";
import { PlanContext } from "../paperless";
import { BudgetCard } from "./Budgets";
import { BalanceChart, OutlookChart } from "./Charts";
import { Mascot } from "./Mascot";
import { MonthComparison, SnapshotHistory } from "./History";
import { NetWorthCard, SubscriptionsCard } from "./Household";
import { TransferStatus, transferHandlers } from "./Transfer";

export function Analysis({
  planId,
  project,
  summary,
  onChange,
  onReconcile,
}: {
  planId: string;
  project: Project;
  summary: Summary | null;
  onChange: (patch: Partial<Project>) => void;
  onReconcile: () => void;
}) {
  const [ry, rm] = project.referenceMonth.split("-").map(Number);
  const thisYear = new Date().getFullYear();
  const years = [...new Set([thisYear - 1, thisYear, thisYear + 1, thisYear + 2, ry, project.year])].sort();
  const setRef = (y: number, m: number) => onChange({ referenceMonth: `${y}-${String(m).padStart(2, "0")}` });
  const planning = !!useContext(PlanContext)?.planning;
  const handlers = transferHandlers(project, onChange);

  if (!summary) return <div className="panel">{t("w.planning.calculating")}</div>;
  const s = summary;
  const maxCat = Math.max(1, ...s.categories.map((c) => c.amount));

  const owners = [...project.persons.map((p) => p.name), jointLabel()];
  const monthly = (owner: string | null, kinds: string[]) =>
    Array.from({ length: 12 }, (_, m) =>
      s.planRows
        .filter((r) => (owner === null || r.ownerName === owner) && kinds.includes(r.kind))
        .reduce((a, r) => a + r.months[m], 0),
    );

  return (
    <div className="overview analysis">
      <div className="toolbar-row" data-tour="ref-month">
        <label className="inline">
          {t("w.planning.analysis.refMonth")}
          <select value={rm} onChange={(e) => setRef(ry, Number(e.target.value))}>
            {monthsLong().map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
          <select value={ry} onChange={(e) => setRef(Number(e.target.value), rm)}>
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </label>
        <span className="muted small">
          {t("w.planning.analysis.refMonthHint", { month: monthsLong()[rm - 1] })}
        </span>
      </div>

      {s.warnings.length > 0 && (
        <div className="warnings">
          {s.warnings.map((w) => (
            <div key={w}>⚠ {w}</div>
          ))}
        </div>
      )}

      <div className="cards">
        {s.persons.map((p, i) => (
          <div key={p.id} className="card person" data-tour={i === 0 ? "person-card" : undefined}>
            <h3>{p.name}</h3>
            <dl>
              <dt>{t("w.planning.income")}</dt>
              <dd>{money(p.income)}</dd>
              <dt>
                {t("w.planning.analysis.jointShare")}
                <span className="small muted block">{t("w.planning.analysis.jointShareHint")}</span>
              </dt>
              <dd title={t("w.planning.analysis.shareTitle", { income: money(p.income), total: money(s.persons.reduce((a, x) => a + x.income, 0)) })}>{percent(p.share)}</dd>
              <dt>{t("w.planning.analysis.transferJoint")}{p.carryOver !== 0 && <span className="small"> {t("w.planning.analysis.inclCarry", { amount: money(p.carryOver) })}</span>}</dt>
              <dd>{money(p.transferDue)}</dd>
              <dt>{t("w.planning.analysis.ownCosts")}</dt>
              <dd>{money(p.ownCosts)}</dd>
              <dt>{t("w.planning.analysis.ownDebt")}</dt>
              <dd>{money(p.ownDebt)}</dd>
              <dt>{t("w.planning.analysis.ownSavings")}</dt>
              <dd>{money(p.ownSavings)}</dd>
            </dl>
            <div className={`result ${p.rest < 0 ? "neg" : "pos"}`}>
              <span>{p.rest < 0 ? t("w.planning.analysis.planFails") : t("w.planning.analysis.leftOver")}</span>
              <strong>{p.rest < 0 ? `−${money(-p.rest)}` : money(p.rest)}</strong>
            </div>
            {p.rest < 0 && (
              <div className="muted small">
                {t("w.planning.analysis.overspend", { name: p.name, amount: money(-p.rest) })}
              </div>
            )}
            {(p.debtRemaining > 0 || p.savingsBalance > 0) && (
              <div className="muted small">
                {[p.savingsBalance > 0 && t("w.planning.analysis.savingsBalanceOf", { amount: money(p.savingsBalance) }), p.debtRemaining > 0 && t("w.planning.analysis.debtRemainingOf", { amount: money(p.debtRemaining) })]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            )}
          </div>
        ))}

        <div className="card joint" data-tour="joint">
          <h3>{t("w.planning.jointAccount")}</h3>
          <dl>
            <dt>{t("w.planning.analysis.jointCosts")}</dt>
            <dd>{money(s.joint.costs)}</dd>
            <dt>{t("w.planning.analysis.jointDebt")}</dt>
            <dd>{money(s.joint.debt)}</dd>
            <dt>{t("w.planning.analysis.jointSavings")}</dt>
            <dd>{money(s.joint.savings)}</dd>
            <dt>{t("w.planning.analysis.jointIncome")}</dt>
            <dd>{money(s.joint.income)}</dd>
          </dl>
          <div className="result">
            <span>{t("w.planning.analysis.payInMonthly")}</span>
            <strong>{money(s.joint.net)}</strong>
          </div>
          <div className="split">
            {s.persons.map((p) => {
              // Bar = how much of this month's transfer has arrived.
              const paid = p.transferDone?.amount ?? 0;
              const ratio = p.transferDue > 0 ? Math.min(1, paid / p.transferDue) : paid > 0 ? 1 : 0;
              return (
              <div key={p.id} className="split-block">
                <div className="split-row">
                  <span>{p.name}</span>
                  <div className="bar" title={t("w.planning.analysis.transferredOf", { paid: money(paid), due: money(p.transferDue) })}>
                    <div className={ratio >= 0.999 ? "bar-ok" : ""} style={{ width: `${ratio * 100}%` }} />
                  </div>
                  <span className="mono" title={t("w.planning.analysis.shareOfJointIncome")}>
                    {percent(p.share)}
                  </span>
                  <strong className="mono">{money(p.transferDue)}</strong>
                </div>
                {Math.abs(p.carryOver) >= 0.01 && (
                  <div className="transfer-status small">
                    {p.carryOver < 0
                      ? t("w.planning.analysis.carryCredit", { amount: money(-p.carryOver), regular: money(p.transfer) })
                      : t("w.planning.analysis.carryRest", { amount: money(p.carryOver), regular: money(p.transfer) })}
                  </div>
                )}
                <TransferStatus person={p} month={project.referenceMonth} {...handlers} />
              </div>
              );
            })}
          </div>
          {(s.joint.debtRemaining > 0 || s.joint.savingsBalance > 0) && (
            <div className="muted small">
              {[
                s.joint.savingsBalance > 0 && t("w.planning.analysis.savingsBalanceJoint", { amount: money(s.joint.savingsBalance) }),
                s.joint.debtRemaining > 0 && t("w.planning.analysis.debtRemainingJoint", { amount: money(s.joint.debtRemaining) }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
          )}
        </div>

        <div className="card household">
          <h3>{t("w.planning.analysis.householdTotal")}</h3>
          <dl>
            <dt>{t("w.planning.income")}</dt>
            <dd>{money(s.totalIncome)}</dd>
            <dt>{t("w.planning.analysis.minusCosts")}</dt>
            <dd>{money(s.totalCosts)}</dd>
            <dt>{t("w.planning.analysis.minusDebt")}</dt>
            <dd>{money(s.totalDebt)}</dd>
            <dt>{t("w.planning.analysis.minusSavings")}</dt>
            <dd>{money(s.totalSavings)}</dd>
          </dl>
          <div className={`result ${s.balance < 0 ? "neg" : "pos"}`}>
            <span>{s.balance < 0 ? t("w.planning.analysis.shortfall") : t("w.planning.analysis.surplus")}</span>
            <strong>{money(Math.abs(s.balance))}</strong>
          </div>
        </div>
      </div>

      <ReconcileCard summary={s} monthName={monthsLong()[rm - 1]} onReconcile={onReconcile} />
            {!planning && (
        <div className="cards two">
          <NetWorthCard project={project} />
          <SubscriptionsCard project={project} />
        </div>
      )}
      <BudgetCard project={project} budgets={s.budgets} monthName={monthsLong()[rm - 1]} onChange={(budgets) => onChange({ budgets })} />

      <div className="cards two">
        <div className="card">
          <h3>{t("w.planning.analysis.costsByCategory")}</h3>
          {s.categories.length === 0 && <p className="muted">{t("w.planning.analysis.noCosts")}</p>}
          {[...s.categories]
            .sort((a, b) => b.amount - a.amount)
            .map((c) => (
              <div key={c.label} className="cat-row">
                <span>{categoryLabel(c.label)}</span>
                <div className="bar">
                  <div style={{ width: `${(c.amount / maxCat) * 100}%` }} />
                </div>
                <span className="mono">{money(c.amount)}</span>
              </div>
            ))}
        </div>
        <div className="card">
          <h3>{t("w.planning.analysis.debtAndSavings")}</h3>
          <div className="debt-cols three">
            <div>
              <h4>{t("w.planning.debtRemaining")}</h4>
              {s.debtByOwner.map((a) => (
                <div key={a.label} className="kv-row">
                  <span>{a.label}</span>
                  <span className="mono">{money(a.amount)}</span>
                </div>
              ))}
            </div>
            <div>
              <h4>{t("w.planning.savingsBalance")}</h4>
              {s.savingsByOwner.map((a) => (
                <div key={a.label} className="kv-row">
                  <span>{a.label}</span>
                  <span className="mono">{money(a.amount)}</span>
                </div>
              ))}
            </div>
            <div>
              <h4>{t("w.planning.analysis.debtByProvider")}</h4>
              {s.debtByProvider.length === 0 && <p className="muted">{t("w.planning.analysis.none")}</p>}
              {s.debtByProvider.map((a) => (
                <div key={a.label} className="kv-row">
                  <span>{a.label}</span>
                  <span className="mono">{money(a.amount)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="cards two">
        <MonthComparison project={project} summary={s} />
        <SnapshotHistory planId={planId} />
      </div>

      <div className="cards two">
        <div className="card">
          <h3>{t("w.planning.analysis.monthBalance", { year: s.planYear })}</h3>
          <p className="muted small">{t("w.planning.analysis.monthBalanceHint")}</p>
          <BalanceChart summary={s} />
        </div>
        {(s.outlook.some((p) => p.savings > 0 || p.debt > 0)) && (
          <div className="card">
            <h3>{t("w.planning.analysis.outlook")}</h3>
            <p className="muted small">{t("w.planning.analysis.outlookHint")}</p>
            <OutlookChart summary={s} />
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h3>{t("w.planning.analysis.monthPlan")}</h3>
          <label className="inline small">
            {t("w.planning.year")}
            <select value={project.year} onChange={(e) => onChange({ year: Number(e.target.value) })}>
              {years.map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          </label>
        </div>
        <p className="muted small">{t("w.planning.analysis.monthPlanHint")}</p>
        <div className="table-wrap">
          <table className="grid compact month-plan">
            <thead>
              <tr>
                <th />
                {months().map((m) => (
                  <th key={m} className="r">
                    {m}
                  </th>
                ))}
                <th className="r">{t("w.planning.year")}</th>
              </tr>
            </thead>
            <tbody>
              {[...owners, null].map((o) => {
                const inc = monthly(o, ["income"]);
                const out = monthly(o, ["cost", "debt", "saving"]);
                const bal = inc.map((v, i) => v - out[i]);
                const total = bal.reduce((a, b) => a + b, 0);
                return (
                  <tr key={o ?? "all"} className={o === null ? "total" : ""}>
                    <td>{o === null ? t("w.planning.household") : o === JOINT_NAME ? t("w.planning.joint") : o}</td>
                    {bal.map((v, i) => (
                      <td key={i} className={`r mono ${v < 0 ? "neg" : ""}`} title={t("w.planning.analysis.inOutTitle", { income: money(inc[i]), out: money(out[i]) })}>
                        {Math.round(v).toLocaleString(formatLocale())}
                      </td>
                    ))}
                    <td className={`r mono strong ${total < 0 ? "neg" : ""}`}>{Math.round(total).toLocaleString(formatLocale())}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function ReconcileCard({ summary, monthName, onReconcile }: { summary: Summary; monthName: string; onReconcile: () => void }) {
  const r = summary.reconcile;
  if (!r) {
    return (
      <div className="card reconcile-card" data-tour="reconcile">
        <h3>{t("w.planning.analysis.reconcile")}</h3>
        <p className="muted small">{t("w.planning.analysis.reconcileHint")}</p>
        <button onClick={onReconcile}>{t("w.planning.analysis.reconcileBtn")}</button>
      </div>
    );
  }
  const done = r.missing.length === 0 && r.deviations.length === 0;
  return (
    <div className="card reconcile-card" data-tour="reconcile">
      <h3>
        {t("w.planning.analysis.reconcileMonth", { month: monthName })} <span className="muted small">{t("w.planning.analysis.coveredUntil", { date: fmtDate(r.coveredUntil) })}</span>
      </h3>
      <div className="mascot-row">
        {done && <Mascot pose="celebrate" size={56} />}
        <p>
          <strong>{r.confirmed}</strong> {t("w.planning.analysis.confirmedOf", { expected: r.expected })} {done && t("w.planning.analysis.allThere")}
        </p>
      </div>
      {r.missing.length > 0 && (
        <ul className="small rec-list">
          {r.missing.map((e) => (
            <li key={`${e.kind}:${e.entity}:${e.due}`}>
              <span className="warn-text">{t("w.planning.analysis.missing")}</span> {e.name} · {fmtDate(e.date)} · {money(e.amount)}
            </li>
          ))}
        </ul>
      )}
      {r.deviations.length > 0 && (
        <ul className="small rec-list">
          {r.deviations.map(([e, booked]) => (
            <li key={`${e.kind}:${e.entity}:${e.due}`}>
              <span className="warn-text">{t("w.planning.analysis.deviating")}</span> {e.name} · {t("w.planning.analysis.insteadOf", { booked: money(booked), expected: money(e.amount) })}
            </li>
          ))}
        </ul>
      )}
      <button onClick={onReconcile}>{t("w.planning.analysis.reconcileNew")}</button>
    </div>
  );
}
