// "Kann ich mir das leisten?": a planned purchase on instalments against the forecast –
// nothing is stored until it becomes a scenario or a real entry.
import { useContext, useMemo, useState } from "react";
import { projection } from "../core";
import { PlanContext } from "../paperless";
import type { Debt, Project } from "../types";
import { addMonths, fmtDate, money, monthsLong, ownerOptions, todayIso } from "../util";
import { t } from "../i18n";
import { affordDebt, affordVerdict } from "../planning";
import { AmountInput, DateInput, OwnerSelect } from "./Fields";

const MONTHS = 24;
const monthName = (m: string) => `${monthsLong()[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;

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
        <h2>{t("w.planning.debts.afford")}</h2>
        <p className="muted small">{t("w.planning.afford.intro")}</p>
        <div className="form-row">
          <label className="field">
            <span>{t("w.planning.afford.what")}</span>
            <input value={name} placeholder={t("w.planning.afford.whatPlaceholder")} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>{t("w.planning.afford.price")}</span>
            <AmountInput allowEmpty value={amount} onChange={setAmount} />
          </label>
        </div>
        <div className="form-row">
          <label className="field">
            <span>{t("w.planning.afford.count")}</span>
            <input type="number" min={1} max={120} value={count ?? ""} onChange={(e) => setCount(e.target.value ? Number(e.target.value) : null)} />
          </label>
          <label className="field">
            <span>{t("w.planning.afford.interest")}</span>
            <AmountInput allowEmpty value={interest} onChange={setInterest} />
          </label>
        </div>
        <div className="form-row">
          <label className="field">
            <span>{count === 1 ? t("w.planning.afford.paidOn") : t("w.planning.scenario.field.firstDueDate")}</span>
            <DateInput value={first} onChange={(v) => v && setFirst(v)} />
          </label>
          <label className="field">
            <span>{t("w.planning.afford.whoPays")}</span>
            <OwnerSelect value={owner} options={ownerOptions(project)} onChange={setOwner} />
          </label>
        </div>

        {verdict && withIt && debt && (
          <>
            <div className={`afford-verdict ${verdict.tone}`}>
              {verdict.tone === "pos" && <strong>{t("w.planning.afford.pos")}</strong>}
              {verdict.tone === "warn" && <strong>{t("w.planning.afford.warn")}</strong>}
              {verdict.tone === "neg" && <strong>{t("w.planning.afford.neg")}</strong>}
              <div className="small">
                {debt.kind === "once"
                  ? t("w.planning.afford.once", { amount: money(verdict.monthly), date: fmtDate(first) })
                  : t("w.planning.afford.rates", { n: count ?? 0, amount: money(verdict.monthly), date: fmtDate(first) })}
                {debt.kind === "loan" ? ` · ${t("w.planning.afford.interestAmount", { amount: money(verdict.monthly * count! - amount!) })}` : ""}
              </div>
            </div>
            <ul className="small rec-list">
              <li>
                {t("w.planning.afford.smallestRest")} <strong>{money(verdict.restAfter)}</strong>
              </li>
              {verdict.negRest && (
                <li className="warn-text">
                  {t("w.planning.forecast.short", { month: monthName(verdict.negRest.month), amount: money(-verdict.negRest.rest) })}
                </li>
              )}
              {verdict.low && (
                <li className={verdict.low.accountBalance! < 0 && !verdict.alreadyNegative ? "warn-text" : ""}>
                  {t("w.planning.afford.lowest", { amount: money(verdict.low.accountBalance!), month: monthName(verdict.low.month) })}
                  {verdict.baseLow ? ` ${t("w.planning.afford.without", { amount: money(verdict.baseLow.accountBalance!) })}` : ""}
                </li>
              )}
              {verdict.alreadyNegative && <li className="muted">{t("w.planning.afford.alreadyNegative")}</li>}
              {verdict.later > 0 && <li>{t("w.planning.afford.debtFreeLater", { count: verdict.later })}</li>}
            </ul>
          </>
        )}

        <div className="actions">
          <span />
          <button type="button" onClick={onClose}>
            {t("w.planning.close")}
          </button>
          <button
            type="button"
            disabled={!debt || !createScenarioFrom}
            onClick={() => {
              createScenarioFrom!(debt!.name, { ...project, debts: [...project.debts, debt!] });
              onClose();
            }}
          >
            {t("w.planning.afford.asScenario")}
          </button>
          <button type="button" className="primary" disabled={!debt} onClick={() => onAdd(debt!)}>
            {t("w.planning.afford.add")}
          </button>
        </div>
      </div>
    </div>
  );
}
