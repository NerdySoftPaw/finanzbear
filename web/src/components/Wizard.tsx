import { useState } from "react";
import { JOINT_NAME, type Project } from "../types";
import { currentMonth, newId } from "../util";

export function Wizard({
  onDone,
  onCancel,
  busy = false,
  footer,
}: {
  onDone: (p: Project, planName: string) => void;
  onCancel?: () => void;
  busy?: boolean;
  /** Shown below the card (e.g. import link, errors). */
  footer?: React.ReactNode;
}) {
  const [step, setStep] = useState<1 | 2>(1);
  const [planName, setPlanName] = useState("Haushalt");
  const [count, setCount] = useState(2);
  const [names, setNames] = useState<string[]>(["", ""]);

  const goNames = () => {
    setNames((prev) => Array.from({ length: count }, (_, i) => prev[i] ?? ""));
    setStep(2);
  };

  const trimmed = names.map((n) => n.trim());
  const duplicates = trimmed.filter((n, i) => n && trimmed.indexOf(n) !== i);
  const invalid =
    trimmed.some((n) => !n) ||
    duplicates.length > 0 ||
    trimmed.some((n) => n.toLowerCase() === JOINT_NAME.toLowerCase());

  const finish = () => {
    const month = currentMonth();
    onDone(
      {
      version: 1,
      year: Number(month.slice(0, 4)),
      referenceMonth: month,
      persons: trimmed.map((name) => ({ id: newId(), name })),
      costs: [],
      incomes: [],
      debts: [],
      savings: [],
      transfers: [],
      budgets: [],
      expenses: [],
      matches: [],
      fuelCards: [],
      vehicles: [],
      fuelUps: [],
      accounts: [],
      bookings: [],
      rules: [],
      },
      planName.trim(),
    );
  };

  return (
    <div className="center-screen">
      <div className="card wizard">
        <div className="steps">Schritt {step} von 2</div>
        {step === 1 ? (
          <>
            <label className="field">
              <span>Name des Plans</span>
              <input value={planName} onChange={(e) => setPlanName(e.target.value)} placeholder="z. B. Haushalt, WG" />
            </label>
            <h2>Wie viele Personen gehören zum Haushalt?</h2>
            <p className="muted">„Gemeinsam“ wird automatisch für geteilte Kosten angelegt.</p>
            <div className="count-picker">
              <button className="round" onClick={() => setCount((c) => Math.max(1, c - 1))} disabled={count <= 1}>
                −
              </button>
              <span className="count">{count}</span>
              <button className="round" onClick={() => setCount((c) => Math.min(10, c + 1))} disabled={count >= 10}>
                +
              </button>
            </div>
            <div className="actions">
              {onCancel && <button onClick={onCancel}>Abbrechen</button>}
              <button className="primary" onClick={goNames} disabled={!planName.trim()}>
                Weiter
              </button>
            </div>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!invalid) finish();
            }}
          >
            <h2>Wie heißen die Personen?</h2>
            {names.map((n, i) => (
              <label key={i} className="field">
                <span>Person {i + 1}</span>
                <input
                  autoFocus={i === 0}
                  value={n}
                  placeholder="Name"
                  onChange={(e) => setNames(names.map((x, j) => (j === i ? e.target.value : x)))}
                />
              </label>
            ))}
            {duplicates.length > 0 && <p className="error">Jeder Name darf nur einmal vorkommen.</p>}
            {trimmed.some((n) => n.toLowerCase() === JOINT_NAME.toLowerCase()) && (
              <p className="error">„{JOINT_NAME}“ ist reserviert.</p>
            )}
            <div className="actions">
              <button type="button" onClick={() => setStep(1)}>
                Zurück
              </button>
              <button className="primary" type="submit" disabled={invalid || busy}>
                {busy ? "Lege an …" : "Los geht's"}
              </button>
            </div>
          </form>
        )}
      </div>
      {footer && <div className="wizard-footer">{footer}</div>}
    </div>
  );
}
