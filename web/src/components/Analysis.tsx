// "Auswertung": the detailed breakdown per person, analyses and charts of a reference month.
import { JOINT_NAME, type Project, type Summary } from "../types";
import { fmtDate, MONTHS, MONTHS_LONG, money, percent, formatLocale } from "../util";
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

  if (!summary) return <div className="panel">Berechne …</div>;
  const s = summary;
  const maxCat = Math.max(1, ...s.categories.map((c) => c.amount));

  const owners = [...project.persons.map((p) => p.name), JOINT_NAME];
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
          Stichmonat
          <select value={rm} onChange={(e) => setRef(ry, Number(e.target.value))}>
            {MONTHS_LONG.map((m, i) => (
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
          Regelmäßige Beträge als Monatsdurchschnitt · einmalige Beträge, deren Datum im Stichmonat liegt · Kredite &amp; Raten so, wie sie im {MONTHS_LONG[rm - 1]} fällig sind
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
              <dt>Einkommen</dt>
              <dd>{money(p.income)}</dd>
              <dt>
                Anteil Gemeinschaftskonto
                <span className="small muted block">= Anteil am Einkommen aller Personen</span>
              </dt>
              <dd title={`${money(p.income)} von ${money(s.persons.reduce((a, x) => a + x.income, 0))} gemeinsamem Einkommen`}>{percent(p.share)}</dd>
              <dt>− Überweisung aufs Gem.-Konto{p.carryOver !== 0 && <span className="small"> (inkl. Vortrag {money(p.carryOver)})</span>}</dt>
              <dd>{money(p.transferDue)}</dd>
              <dt>− Eigene Kosten</dt>
              <dd>{money(p.ownCosts)}</dd>
              <dt>− Eigene Raten &amp; Kredite</dt>
              <dd>{money(p.ownDebt)}</dd>
              <dt>− Eigenes Sparen</dt>
              <dd>{money(p.ownSavings)}</dd>
            </dl>
            <div className={`result ${p.rest < 0 ? "neg" : "pos"}`}>
              <span>{p.rest < 0 ? "Plan geht nicht auf" : "Bleibt übrig"}</span>
              <strong>{p.rest < 0 ? `−${money(-p.rest)}` : money(p.rest)}</strong>
            </div>
            {p.rest < 0 && (
              <div className="muted small">
                Laut Plan gibt {p.name} in diesem Monat {money(-p.rest)} mehr aus als reinkommt (Einkommen minus Überweisung, eigene Kosten, Raten und
                Sparen). Bereits überwiesenes Geld ändert daran nichts.
              </div>
            )}
            {(p.debtRemaining > 0 || p.savingsBalance > 0) && (
              <div className="muted small">
                {[p.savingsBalance > 0 && `Sparguthaben: ${money(p.savingsBalance)}`, p.debtRemaining > 0 && `Restschulden: ${money(p.debtRemaining)}`]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            )}
          </div>
        ))}

        <div className="card joint" data-tour="joint">
          <h3>Gemeinschaftskonto</h3>
          <dl>
            <dt>Gemeinsame Kosten</dt>
            <dd>{money(s.joint.costs)}</dd>
            <dt>Gemeinsame Raten &amp; Kredite</dt>
            <dd>{money(s.joint.debt)}</dd>
            <dt>Gemeinsames Sparen</dt>
            <dd>{money(s.joint.savings)}</dd>
            <dt>− Gemeinsames Einkommen</dt>
            <dd>{money(s.joint.income)}</dd>
          </dl>
          <div className="result">
            <span>Monatlich einzahlen</span>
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
                  <div className="bar" title={`überwiesen ${money(paid)} von ${money(p.transferDue)}`}>
                    <div className={ratio >= 0.999 ? "bar-ok" : ""} style={{ width: `${ratio * 100}%` }} />
                  </div>
                  <span className="mono" title="Anteil am gemeinsamen Einkommen">
                    {percent(p.share)}
                  </span>
                  <strong className="mono">{money(p.transferDue)}</strong>
                </div>
                {Math.abs(p.carryOver) >= 0.01 && (
                  <div className="transfer-status small">
                    {p.carryOver < 0 ? `inkl. Guthaben ${money(-p.carryOver)}` : `inkl. Rest ${money(p.carryOver)}`} aus Vormonaten ·{" "}
                    {money(p.transfer)} regulär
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
                s.joint.savingsBalance > 0 && `Sparguthaben gemeinsam: ${money(s.joint.savingsBalance)}`,
                s.joint.debtRemaining > 0 && `Restschulden gemeinsam: ${money(s.joint.debtRemaining)}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
          )}
        </div>

        <div className="card household">
          <h3>Haushalt gesamt</h3>
          <dl>
            <dt>Einkommen</dt>
            <dd>{money(s.totalIncome)}</dd>
            <dt>− Kosten</dt>
            <dd>{money(s.totalCosts)}</dd>
            <dt>− Raten &amp; Kredite</dt>
            <dd>{money(s.totalDebt)}</dd>
            <dt>− Sparen</dt>
            <dd>{money(s.totalSavings)}</dd>
          </dl>
          <div className={`result ${s.balance < 0 ? "neg" : "pos"}`}>
            <span>{s.balance < 0 ? "Fehlbetrag" : "Überschuss"}</span>
            <strong>{money(Math.abs(s.balance))}</strong>
          </div>
        </div>
      </div>

      <ReconcileCard summary={s} monthName={MONTHS_LONG[rm - 1]} onReconcile={onReconcile} />
            {!planning && (
        <div className="cards two">
          <NetWorthCard project={project} />
          <SubscriptionsCard project={project} />
        </div>
      )}
      <BudgetCard project={project} budgets={s.budgets} monthName={MONTHS_LONG[rm - 1]} onChange={(budgets) => onChange({ budgets })} />

      <div className="cards two">
        <div className="card">
          <h3>Kosten nach Kategorie</h3>
          {s.categories.length === 0 && <p className="muted">Noch keine Kosten.</p>}
          {[...s.categories]
            .sort((a, b) => b.amount - a.amount)
            .map((c) => (
              <div key={c.label} className="cat-row">
                <span>{c.label}</span>
                <div className="bar">
                  <div style={{ width: `${(c.amount / maxCat) * 100}%` }} />
                </div>
                <span className="mono">{money(c.amount)}</span>
              </div>
            ))}
        </div>
        <div className="card">
          <h3>Restschulden &amp; Sparguthaben</h3>
          <div className="debt-cols three">
            <div>
              <h4>Restschulden</h4>
              {s.debtByOwner.map((a) => (
                <div key={a.label} className="kv-row">
                  <span>{a.label}</span>
                  <span className="mono">{money(a.amount)}</span>
                </div>
              ))}
            </div>
            <div>
              <h4>Sparguthaben</h4>
              {s.savingsByOwner.map((a) => (
                <div key={a.label} className="kv-row">
                  <span>{a.label}</span>
                  <span className="mono">{money(a.amount)}</span>
                </div>
              ))}
            </div>
            <div>
              <h4>Schulden nach Anbieter</h4>
              {s.debtByProvider.length === 0 && <p className="muted">keine</p>}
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
          <h3>Monatssaldo {s.planYear}</h3>
          <p className="muted small">Einnahmen − Ausgaben (inkl. Raten und Sparen) – wann wird es eng?</p>
          <BalanceChart summary={s} />
        </div>
        {(s.outlook.some((p) => p.savings > 0 || p.debt > 0)) && (
          <div className="card">
            <h3>Ausblick 24 Monate</h3>
            <p className="muted small">Sparguthaben und Restschulden am Monatsende, wenn alles wie geplant läuft.</p>
            <OutlookChart summary={s} />
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Monatsplan</h3>
          <label className="inline small">
            Jahr
            <select value={project.year} onChange={(e) => onChange({ year: Number(e.target.value) })}>
              {years.map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          </label>
        </div>
        <p className="muted small">Tatsächliche Buchungen (Einnahmen − Ausgaben) pro Monat – zeigt, wann es eng wird. „Gemeinsam“ ohne die Überweisungen der Personen, deshalb meist negativ.</p>
        <div className="table-wrap">
          <table className="grid compact month-plan">
            <thead>
              <tr>
                <th />
                {MONTHS.map((m) => (
                  <th key={m} className="r">
                    {m}
                  </th>
                ))}
                <th className="r">Jahr</th>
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
                    <td>{o ?? "Haushalt"}</td>
                    {bal.map((v, i) => (
                      <td key={i} className={`r mono ${v < 0 ? "neg" : ""}`} title={`Einnahmen ${money(inc[i])} · Ausgaben ${money(out[i])}`}>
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
        <h3>Kontoabgleich</h3>
        <p className="muted small">CSV-Umsätze importieren, um zu sehen, ob alle Raten und Kosten wirklich abgebucht wurden.</p>
        <button onClick={onReconcile}>⇣ Kontoauszug abgleichen</button>
      </div>
    );
  }
  const done = r.missing.length === 0 && r.deviations.length === 0;
  return (
    <div className="card reconcile-card" data-tour="reconcile">
      <h3>
        Kontoabgleich {monthName} <span className="muted small">· Umsätze bis {fmtDate(r.coveredUntil)}</span>
      </h3>
      <div className="mascot-row">
        {done && <Mascot pose="celebrate" size={56} />}
        <p>
          <strong>{r.confirmed}</strong> von {r.expected} erwarteten Zahlungen bestätigt {done && "– alles da!"}
        </p>
      </div>
      {r.missing.length > 0 && (
        <ul className="small rec-list">
          {r.missing.map((e) => (
            <li key={`${e.kind}:${e.entity}:${e.due}`}>
              <span className="warn-text">fehlt:</span> {e.name} · {fmtDate(e.date)} · {money(e.amount)}
            </li>
          ))}
        </ul>
      )}
      {r.deviations.length > 0 && (
        <ul className="small rec-list">
          {r.deviations.map(([e, booked]) => (
            <li key={`${e.kind}:${e.entity}:${e.due}`}>
              <span className="warn-text">abweichend:</span> {e.name} · {money(booked)} statt {money(e.amount)}
            </li>
          ))}
        </ul>
      )}
      <button onClick={onReconcile}>⇣ Neue Umsätze abgleichen</button>
    </div>
  );
}
