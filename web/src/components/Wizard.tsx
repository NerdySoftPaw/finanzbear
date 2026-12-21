import { t } from "../i18n";
import { useState } from "react";
import { JOINT_NAME, type Project } from "../types";
import { currentMonth, jointLabel, newId } from "../util";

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
  const [planName, setPlanName] = useState(() => t("w.shell.wizard.defaultName"));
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
    trimmed.some((n) => [JOINT_NAME, jointLabel()].some((j) => n.toLowerCase() === j.toLowerCase()));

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
        <div className="steps">{t("w.shell.wizard.step", { step })}</div>
        {step === 1 ? (
          <>
            <label className="field">
              <span>{t("w.shell.wizard.planName")}</span>
              <input value={planName} onChange={(e) => setPlanName(e.target.value)} placeholder={t("w.shell.wizard.planNamePlaceholder")} />
            </label>
            <h2>{t("w.shell.wizard.howMany")}</h2>
            <p className="muted">{t("w.shell.wizard.jointAuto", { joint: jointLabel() })}</p>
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
              {onCancel && <button onClick={onCancel}>{t("w.shell.cancel")}</button>}
              <button className="primary" onClick={goNames} disabled={!planName.trim()}>
                {t("w.shell.wizard.next")}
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
            <h2>{t("w.shell.wizard.names")}</h2>
            {names.map((n, i) => (
              <label key={i} className="field">
                <span>{t("w.shell.wizard.person", { n: i + 1 })}</span>
                <input
                  autoFocus={i === 0}
                  value={n}
                  placeholder={t("w.shell.wizard.namePlaceholder")}
                  onChange={(e) => setNames(names.map((x, j) => (j === i ? e.target.value : x)))}
                />
              </label>
            ))}
            {duplicates.length > 0 && <p className="error">{t("w.shell.wizard.duplicate")}</p>}
            {trimmed.some((n) => [JOINT_NAME, jointLabel()].some((j) => n.toLowerCase() === j.toLowerCase())) && (
              <p className="error">{t("w.shell.wizard.reserved", { name: jointLabel() })}</p>
            )}
            <div className="actions">
              <button type="button" onClick={() => setStep(1)}>
                {t("w.shell.wizard.back")}
              </button>
              <button className="primary" type="submit" disabled={invalid || busy}>
                {busy ? t("w.shell.wizard.creating") : t("w.shell.wizard.go")}
              </button>
            </div>
          </form>
        )}
      </div>
      {footer && <div className="wizard-footer">{footer}</div>}
    </div>
  );
}
