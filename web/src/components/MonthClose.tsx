// "Monat abschließen": the previous month step by step – assign open bookings, confirm
// or adopt deviating amounts, settle payments that did not show up.
import { useMemo, useState } from "react";
import { drifts as computeDrifts, expectedPayments, monthHealth } from "../core";
import { assign, dismiss } from "../import/assign";
import { addRules, hasRule, ruleFor } from "../import/rules";
import type { Expected, MonthHealth, Project } from "../types";
import { addDays, fmtDate, money, MONTHS_LONG } from "../util";
import { Mascot } from "./Mascot";
import { accountName as accountLabel } from "../util";
import { BulkAssign } from "./BulkAssign";

type Step = "open" | "amounts" | "missing";

const monthName = (m: string) => `${MONTHS_LONG[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
const key = (e: Expected) => `${e.kind}:${e.entity}:${e.due}`;

/** Previous month as "YYYY-MM". */
export function previousMonth(today: string): string {
  const [y, m] = today.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

export function HealthCard({
  project,
  month,
  onClose,
  onChange,
  onReport,
}: {
  project: Project;
  month: string;
  onClose: () => void;
  onChange: (p: Project) => void;
  onReport?: () => void;
}) {
  const [bulk, setBulk] = useState(false);
  const h = useMemo(() => monthHealth(project, month), [project, month]);
  const drift = useMemo(() => computeDrifts(project), [project]);
  if (!h.hasData) return null;
  const open = h.open.length + h.deviations.length + h.missing.length;
  return (
    <div className="card health-card">
      <div className="card-head">
        <h3>Plan-Gesundheit {monthName(month)}</h3>
        {onReport && (
          <button type="button" className="link small" onClick={onReport}>
            Monatsbericht
          </button>
        )}
      </div>
      <div className="health-row">
        <div>
          <strong className="stat-value">{Math.round(h.ratio * 100)} %</strong>
          <div className="muted small">
            der Buchungen zugeordnet ({h.assigned} von {h.bookings})
          </div>
        </div>
        {h.done ? (
          <div className="mascot-row">
            <Mascot pose="celebrate" size={48} />
            <span>Alles erledigt</span>
          </div>
        ) : (
          <ul className="small rec-list">
            {h.open.length > 0 && <li>{h.open.length} Buchung{h.open.length === 1 ? "" : "en"} offen</li>}
            {h.deviations.length > 0 && <li>{h.deviations.length} Betr{h.deviations.length === 1 ? "ag weicht" : "äge weichen"} vom Plan ab</li>}
            {h.missing.length > 0 && <li>{h.missing.length} Zahlung{h.missing.length === 1 ? " fehlt" : "en fehlen"}</li>}
          </ul>
        )}
      </div>
      {!h.done && (
        <div className="row-buttons">
          <button className="primary" onClick={onClose}>
            {monthName(month)} abschließen ({open})
          </button>
          {h.open.length > 3 && <button onClick={() => setBulk(true)}>Nach Empfänger zuordnen</button>}
        </div>
      )}
      {bulk && <BulkAssign project={project} onChange={onChange} onClose={() => setBulk(false)} />}
      {drift.length > 0 && (
        <div className="drift-list">
          <h4 className="form-h">Seit Monaten anders gebucht als geplant</h4>
          <ul className="close-list">
            {drift.map((d) => (
              <li key={`${d.kind}:${d.entity}`}>
                <div>
                  <strong>{d.name}</strong>: Ø {money(d.average)} statt {money(d.planned)}
                  <div className={`small ${d.perYear > 0 === (d.kind === "cost") ? "warn-text" : "muted"}`}>
                    {d.kind === "cost"
                      ? d.perYear > 0
                        ? `≈ ${money(d.perYear)} im Jahr mehr – bei Abschlägen droht sonst eine Nachzahlung`
                        : `≈ ${money(-d.perYear)} im Jahr weniger als geplant`
                      : d.perYear > 0
                        ? `≈ ${money(d.perYear)} im Jahr mehr Einnahmen`
                        : `≈ ${money(-d.perYear)} im Jahr weniger Einnahmen`}{" "}
                    · {d.bookings} Buchungen
                  </div>
                </div>
                <div className="row-buttons">
                  <button
                    type="button"
                    className="small"
                    onClick={() => {
                      const list = d.kind === "cost" ? "costs" : "incomes";
                      onChange({ ...project, [list]: project[list].map((x) => (x.id === d.entity ? { ...x, amount: d.average } : x)) });
                    }}
                  >
                    Plan auf {money(d.average)}
                  </button>
                  <button type="button" className="small" onClick={() => onChange(dismiss(project, d.owner, `drift:${d.kind}:${d.entity}`))}>
                    Ausblenden
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function MonthClose({ project, month, onChange, onClose }: { project: Project; month: string; onChange: (p: Project) => void; onClose: () => void }) {
  const h: MonthHealth = useMemo(() => monthHealth(project, month), [project, month]);
  const first: Step = h.open.length ? "open" : h.deviations.length ? "amounts" : "missing";
  const [step, setStep] = useState<Step>(first);
  const steps: { id: Step; label: string; n: number }[] = [
    { id: "open", label: "Offene Buchungen", n: h.open.length },
    { id: "amounts", label: "Beträge", n: h.deviations.length },
    { id: "missing", label: "Fehlende Zahlungen", n: h.missing.length },
  ];
  const accountName = (id: string) => accountLabel(project, id);

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal sheet month-close" onMouseDown={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <h2>{monthName(month)} abschließen</h2>
        {h.done ? (
          <div className="mascot-row">
            <Mascot pose="celebrate" size={64} />
            <p>
              <strong>{monthName(month)} ist abgeschlossen.</strong> {h.bookings} Buchungen, alle zugeordnet oder erledigt.
            </p>
          </div>
        ) : (
          <>
            <div className="close-head">
              <HealthRing ratio={h.ratio} />
              <div className="grow">
                <strong>Plan-Gesundheit</strong>
                <span className="muted small">
                  {h.assigned} von {h.bookings} Buchungen zugeordnet · {h.open.length + h.deviations.length + h.missing.length} Punkte offen
                </span>
              </div>
            </div>
            <div className="segmented close-steps">
              {steps.map((s) => (
                <button key={s.id} type="button" className={step === s.id ? "active" : ""} onClick={() => setStep(s.id)}>
                  <span className={`step-n ${s.n > 0 ? "" : "done"}`}>{s.n > 0 ? s.n : "✓"}</span> {s.label}
                </button>
              ))}
            </div>
            {step === "open" && <OpenStep project={project} h={h} accountName={accountName} onChange={onChange} />}
            {step === "amounts" && (
              <ul className="close-list">
                {h.deviations.length === 0 && <li className="muted">Alle Beträge passen zum Plan.</li>}
                {h.deviations.map(({ expected: e, booked }) => (
                  <li key={key(e)}>
                    <div>
                      <strong>{e.name}</strong> · {fmtDate(e.date)}
                      <div className="small">
                        gebucht {money(booked)} statt geplant {money(e.amount)}
                      </div>
                    </div>
                    <div className="row-buttons">
                      {e.kind !== "debt" && !e.entity.startsWith("fuel:") && (
                        <button
                          type="button"
                          className="small"
                          onClick={() => {
                            const list = e.kind === "cost" ? "costs" : "incomes";
                            onChange({ ...project, [list]: project[list].map((x) => (x.id === e.entity ? { ...x, amount: booked } : x)) });
                          }}
                        >
                          Plan auf {money(booked)}
                        </button>
                      )}
                      <button type="button" className="small" onClick={() => onChange(dismiss(project, e.account, `dev:${key(e)}`))}>
                        Einmalig, passt so
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {step === "missing" && (
              <>
                <p className="muted small">
                  Laut Kontoauszug nicht abgebucht. Wurde es von einem anderen Konto bezahlt, ordne die Buchung unter „Offene Buchungen“ zu.
                </p>
                <ul className="close-list">
                  {h.missing.length === 0 && <li className="muted">Keine fehlenden Zahlungen.</li>}
                  {h.missing.map((e) => (
                    <li key={key(e)}>
                      <div>
                        <strong>{e.name}</strong> · {fmtDate(e.date)} · {money(e.amount)}
                        <div className="small muted">{accountName(e.account)}</div>
                      </div>
                      <div className="row-buttons">
                        <button type="button" className="small" onClick={() => onChange(dismiss(project, e.account, `skip:${key(e)}`))}>
                          Entfällt diesen Monat
                        </button>
                        {e.kind !== "debt" && !e.entity.startsWith("fuel:") && (
                          <button
                            type="button"
                            className="small"
                            onClick={() => {
                              const list = e.kind === "cost" ? "costs" : "incomes";
                              const end = addDays(e.due, -1);
                              onChange({ ...project, [list]: project[list].map((x) => (x.id === e.entity ? { ...x, endDate: end } : x)) });
                            }}
                          >
                            Eintrag beenden
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
        <div className="actions">
          <span />
          <button className="primary" onClick={onClose}>
            {h.done ? "Fertig" : "Später weiter"}
          </button>
        </div>
      </div>
    </div>
  );
}

function OpenStep({ project, h, accountName, onChange }: { project: Project; h: MonthHealth; accountName: (id: string) => string; onChange: (p: Project) => void }) {
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [always, setAlways] = useState<Record<string, boolean>>({});
  if (h.open.length === 0) return <p className="muted">Keine offenen Buchungen.</p>;
  const options = (b: MonthHealth["open"][number]) =>
    expectedPayments(project, addDays(b.date, -20), addDays(b.date, 20))
      .filter((e) => (e.kind === "income") === b.amount > 0)
      .sort((x, y) => Math.abs(x.amount - Math.abs(b.amount)) - Math.abs(y.amount - Math.abs(b.amount)))
      .slice(0, 25);
  const save = (id: string) => {
    const c = choice[id];
    if (!c) return;
    let next = assign(project, id, c);
    const booking = next.bookings.find((x) => x.id === id);
    if (always[id] && booking) {
      const rule = ruleFor(booking);
      if (rule) next = addRules(next, [rule]);
    }
    onChange(next);
  };
  return (
    <ul className="close-list">
      {h.open.map((b) => {
        const booking = project.bookings.find((x) => x.id === b.id);
        const c = choice[b.id] ?? "";
        const rule = booking && c ? ruleFor({ ...booking, matched: c }) : null;
        return (
          <li key={b.id}>
            <div>
              <strong>{b.payee || b.purpose || "–"}</strong> · {fmtDate(b.date)} · {money(b.amount)}
              <div className="small muted">
                {accountName(b.account)}
                {b.purpose && b.payee ? ` · ${b.purpose.slice(0, 60)}` : ""}
              </div>
            </div>
            <div className="close-assign">
              <select value={c} onChange={(e) => setChoice({ ...choice, [b.id]: e.target.value })}>
                <option value="">– Planeintrag wählen –</option>
                <option value="none">gehört zu nichts im Plan</option>
                {options(b).map((e) => (
                  <option key={key(e)} value={key(e)}>
                    {fmtDate(e.date)} · {e.name} · {money(e.amount)}
                  </option>
                ))}
              </select>
              {rule && !hasRule(project, rule) && (
                <label className="inline-check small">
                  <input type="checkbox" checked={!!always[b.id]} onChange={(e) => setAlways({ ...always, [b.id]: e.target.checked })} /> künftig immer so
                </label>
              )}
              <button type="button" className="small" disabled={!c} onClick={() => save(b.id)}>
                Übernehmen
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Share of assigned bookings as a ring (Monatsabschluss). */
export function HealthRing({ ratio, size = 64 }: { ratio: number; size?: number }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const pct = Math.round(Math.max(0, Math.min(1, ratio)) * 100);
  return (
    <svg className="health-ring" width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={`${pct} Prozent zugeordnet`}>
      <circle cx="32" cy="32" r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="7" />
      <circle
        cx="32"
        cy="32"
        r={r}
        fill="none"
        stroke={pct >= 100 ? "var(--pos)" : "var(--accent)"}
        strokeWidth="7"
        strokeLinecap="round"
        strokeDasharray={`${(c * pct) / 100} ${c}`}
        transform="rotate(-90 32 32)"
      />
      <text x="32" y="37" textAnchor="middle" fill="var(--text)" fontSize="15" fontWeight="800">
        {pct}%
      </text>
    </svg>
  );
}
