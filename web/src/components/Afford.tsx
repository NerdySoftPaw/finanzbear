// "Kann ich mir das leisten?": a planned purchase on instalments against the forecast –
// nothing is stored until it becomes a scenario or a real entry.
import { useContext, useMemo, useState } from "react";
import { projection } from "../core";
import { PlanContext } from "../paperless";
import type { Debt, Project } from "../types";
import { addMonths, fmtDate, money, MONTHS_LONG, ownerOptions, todayIso } from "../util";
import { affordDebt, affordVerdict } from "../planning";
import { AmountInput, DateInput, OwnerSelect } from "./Fields";

const MONTHS = 24;
const monthName = (m: string) => `${MONTHS_LONG[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;

export function Afford({ project, onAdd, onClose }: { project: Project; onAdd: (d: Debt) => void; onClose: () => void }) {
  const createScenarioFrom = useContext(PlanContext)?.createScenarioFrom;
  const [name, setName] = useState("");
  const [amount, setAmount] = useState<number | null>(null);
  const [count, setCount] = useState<number | null>(6);
  const [interest, setInterest] = useState<number | null>(0);
  const [first, setFirst] = useState(() => addMonths(todayIso(), 1));
  const [owner, setOwner] = useState(project.persons[0]?.id ?? "joint");

  const debt: Debt | null = useMemo(
    () => affordDebt(project, { name, amount, count, interest, first, owner }),
    [amount, count, interest, first, owner, name, project],
  );

  const base = useMemo(() => projection(project, MONTHS), [project]);
  const withIt = useMemo(() => (debt ? projection({ ...project, debts: [...project.debts, debt] }, MONTHS) : null), [project, debt]);

  const verdict = withIt && debt ? affordVerdict(base, withIt, debt) : null;

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal sheet afford" onMouseDown={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <h2>Kann ich mir das leisten?</h2>
        <p className="muted small">Ein geplanter Kauf auf Raten gegen eure Vorhersage – nichts wird gespeichert, bis du es einträgst.</p>
        <div className="form-row">
          <label className="field">
            <span>Was</span>
            <input value={name} placeholder="z. B. Fernseher" onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>Preis</span>
            <AmountInput allowEmpty value={amount} onChange={setAmount} />
          </label>
        </div>
        <div className="form-row">
          <label className="field">
            <span>Raten (1 = sofort)</span>
            <input type="number" min={1} max={120} value={count ?? ""} onChange={(e) => setCount(e.target.value ? Number(e.target.value) : null)} />
          </label>
          <label className="field">
            <span>Zins % p. a.</span>
            <AmountInput allowEmpty value={interest} onChange={setInterest} />
          </label>
        </div>
        <div className="form-row">
          <label className="field">
            <span>{count === 1 ? "Bezahlt am" : "Erste Rate"}</span>
            <DateInput value={first} onChange={(v) => v && setFirst(v)} />
          </label>
          <label className="field">
            <span>Wer zahlt</span>
            <OwnerSelect value={owner} options={ownerOptions(project)} onChange={setOwner} />
          </label>
        </div>

        {verdict && withIt && debt && (
          <>
            <div className={`afford-verdict ${verdict.tone}`}>
              {verdict.tone === "pos" && <strong>Passt: Es bleibt jeden Monat genug übrig.</strong>}
              {verdict.tone === "warn" && <strong>Knapp: Es geht, aber es bleibt wenig Puffer.</strong>}
              {verdict.tone === "neg" && <strong>Passt nicht ohne Abstriche.</strong>}
              <div className="small">
                {debt.kind === "once" ? `Einmal ${money(verdict.monthly)} am ${fmtDate(first)}` : `${count} × ${money(verdict.monthly)} ab ${fmtDate(first)}`}
                {debt.kind === "loan" ? ` · ${money(verdict.monthly * count! - amount!)} Zinsen` : ""}
              </div>
            </div>
            <ul className="small rec-list">
              <li>
                Kleinster Monatsrest in der Zeit: <strong>{money(verdict.restAfter)}</strong>
              </li>
              {verdict.negRest && (
                <li className="warn-text">
                  Im {monthName(verdict.negRest.month)} fehlen {money(-verdict.negRest.rest)}.
                </li>
              )}
              {verdict.low && (
                <li className={verdict.low.accountBalance! < 0 && !verdict.alreadyNegative ? "warn-text" : ""}>
                  Tiefster Kontostand: {money(verdict.low.accountBalance!)} im {monthName(verdict.low.month)}
                  {verdict.baseLow ? ` (ohne den Kauf ${money(verdict.baseLow.accountBalance!)})` : ""}
                </li>
              )}
              {verdict.alreadyNegative && <li className="muted">Die Kontostand-Vorhersage läuft schon ohne den Kauf ins Minus – das liegt nicht an diesem Kauf.</li>}
              {verdict.later > 0 && <li>Schuldenfrei {verdict.later} Monate später</li>}
            </ul>
          </>
        )}

        <div className="actions">
          <span />
          <button type="button" onClick={onClose}>
            Schließen
          </button>
          <button
            type="button"
            disabled={!debt || !createScenarioFrom}
            onClick={() => {
              createScenarioFrom!(debt!.name, { ...project, debts: [...project.debts, debt!] });
              onClose();
            }}
          >
            Als Planspiel
          </button>
          <button type="button" className="primary" disabled={!debt} onClick={() => onAdd(debt!)}>
            Eintragen
          </button>
        </div>
      </div>
    </div>
  );
}
