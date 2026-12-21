import { useRef, useState } from "react";
import { DEBT_KINDS, PROVIDERS, type Debt, type DebtKind, type Project } from "../types";
import { addDays, money, ownerOptions, todayIso } from "../util";
import { debtKindLabel } from "@finanzbear/core";
import { t } from "../i18n";
import { Documents } from "./Documents";
import { ContractSection } from "./ContractSection";
import type { ContractStatus } from "../types";
import { AmountInput, DateInput, IntervalSelect, AccountField, OwnerSelect } from "./Fields";

export { newDebt } from "../planning";

/** A debt that is already being paid off (remaining amount entered instead of the original plan). */
const isRunning = (d: Debt) => d.currentBalance !== null && d.currentBalance !== undefined;

function validate(d: Debt): string[] {
  const errors: string[] = [];
  if (!d.name.trim()) errors.push(t("w.planning.debt.errName"));
  const running = (d.kind === "loan" || d.kind === "installments") && isRunning(d);
  if (running && (d.currentBalance ?? 0) <= 0) errors.push(t("w.planning.debt.errBalance"));
  if (!running && d.amount <= 0) errors.push(t("w.planning.debt.errAmount"));
  if ((d.kind === "loan" || (d.kind === "installments" && running)) && d.rate <= 0) errors.push(t("w.planning.debt.errRate"));
  if (d.kind === "installments" && !running && d.count < 1) errors.push(t("w.planning.debt.errCount"));
  return errors;
}

/** Shown when a "new" plan starts in the past: earlier payments would count as paid. */
function PastStartHint({ onRunning, label }: { onRunning: () => void; label: string }) {
  return (
    <div className="hint span2">
      {t("w.planning.debt.pastStart")}{" "}
      <strong>{t("w.planning.debt.alreadyRunningQ")}</strong>{" "}
      <button type="button" className="link" onClick={onRunning}>
        {label}
      </button>
    </div>
  );
}

export function DebtDialog({
  project,
  initial,
  contractStatus,
  onSave,
  onClose,
}: {
  project: Project;
  initial: Debt;
  contractStatus?: ContractStatus;
  onSave: (d: Debt) => void;
  onClose: () => void;
}) {
  const [d, setD] = useState<Debt>(initial);
  const [tried, setTried] = useState(false);
  const latest = useRef(d);
  latest.current = d;
  const set = (patch: Partial<Debt>) => setD((x) => ({ ...x, ...patch }));
  const isNew = !project.debts.some((x) => x.id === initial.id);

  const setKind = (kind: DebtKind) => {
    const patch: Partial<Debt> = { kind };
    if (kind === "loan" && d.provider !== "Bank") patch.provider = "Bank";
    if (kind === "later" && d.purchaseDate) patch.firstDueDate = addDays(d.purchaseDate, 30);
    set(patch);
  };

  const errors = validate(d);

  const autoRate = d.kind === "installments" && d.count > 0 ? d.amount / d.count : 0;
  const loanInterest = d.kind === "loan" ? ((d.currentBalance ?? d.amount) * d.interestRate) / 100 / 12 : 0;

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form
        className="modal sheet"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          // Enter in an amount field commits the value on blur; save after that state update.
          (document.activeElement as HTMLElement | null)?.blur();
          setTried(true);
          window.setTimeout(() => {
            const cur = latest.current;
            if (validate(cur).length === 0) onSave({ ...cur, name: cur.name.trim() });
          }, 0);
        }}
      >
        <div className="sheet-handle" />
        <h2>{isNew ? t("w.planning.debt.newTitle") : t("w.planning.debt.editTitle")}</h2>

        <div className="segmented">
          {DEBT_KINDS.map((k) => (
            <button type="button" key={k.value} className={d.kind === k.value ? "active" : ""} onClick={() => setKind(k.value)} title={t(`w.planning.debt.kindHint.${k.value}`)}>
              {debtKindLabel(k.value)}
            </button>
          ))}
        </div>
        <p className="muted small">{t(`w.planning.debt.kindHint.${d.kind}`)}</p>

        <div className="form-grid">
          <label className="field span2">
            <span>{t("w.planning.debt.name")}</span>
            <input autoFocus value={d.name} placeholder={t("w.planning.debt.namePlaceholder")} onChange={(e) => set({ name: e.target.value })} />
          </label>
          <label className="field">
            <span>{t("w.planning.debt.owner")}</span>
            <OwnerSelect value={d.owner} options={ownerOptions(project)} onChange={(owner) => set({ owner })} />
          </label>
          <AccountField project={project} owner={d.owner} value={d.account} onChange={(account) => set({ account })} />
          <label className="field">
            <span>{t("w.planning.debt.provider")}</span>
            <input list="providers" value={d.provider} onChange={(e) => set({ provider: e.target.value })} />
            <datalist id="providers">
              {PROVIDERS.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </label>

          {d.kind === "loan" && (
            <>
              <label className="field">
                <span>{t("w.planning.debt.loanAmount")}</span>
                <AmountInput value={d.amount} onChange={(v) => set({ amount: v ?? 0 })} />
              </label>
              <label className="field">
                <span>{t("w.planning.debt.interestRate")}</span>
                <AmountInput value={d.interestRate} onChange={(v) => set({ interestRate: v ?? 0 })} />
              </label>
              <label className="field">
                <span>{t("w.planning.rate")}</span>
                <AmountInput value={d.rate} onChange={(v) => set({ rate: v ?? 0 })} />
              </label>
              <label className="field">
                <span>{t("w.planning.interval")}</span>
                <IntervalSelect recurringOnly value={d.interval} onChange={(interval) => set({ interval })} />
              </label>
              <label className="field">
                <span>{t("w.planning.debt.payoutDate")}</span>
                <DateInput optional value={d.purchaseDate} onChange={(v) => set({ purchaseDate: v })} />
              </label>
              <label className="field">
                <span>{d.currentBalance ? t("w.planning.debt.nextDue") : t("w.planning.debt.firstDue")}</span>
                <DateInput value={d.firstDueDate} onChange={(v) => v && set({ firstDueDate: v })} />
              </label>
              <label className="field span2">
                <span>{t("w.planning.debt.currentBalanceOpt")}</span>
                <AmountInput allowEmpty value={d.currentBalance} placeholder={t("w.planning.debt.currentBalancePlaceholder")} onChange={(v) => set({ currentBalance: v && v > 0 ? v : null })} />
              </label>
              {!isRunning(d) && d.firstDueDate < todayIso() && (
                <p className="hint span2">
                  {t("w.planning.debt.loanPastStart")}
                </p>
              )}
              {d.rate > 0 && d.rate <= loanInterest && (
                <p className="error span2">{t("w.planning.debt.rateBelowInterest", { amount: money(loanInterest) })}</p>
              )}
            </>
          )}

          {d.kind === "installments" && (
            <>
              <div className="segmented span2 small-seg">
                <button type="button" className={!isRunning(d) ? "active" : ""} onClick={() => set({ currentBalance: null })}>
                  {t("w.planning.debt.newPurchase")}
                </button>
                <button type="button" className={isRunning(d) ? "active" : ""} onClick={() => set({ currentBalance: d.currentBalance ?? 0 })}>
                  {t("w.planning.debt.running")}
                </button>
              </div>
              {isRunning(d) ? (
                <>
                  <label className="field">
                    <span>{t("w.planning.debt.currentBalance")}</span>
                    <AmountInput value={d.currentBalance} onChange={(v) => set({ currentBalance: v ?? 0 })} />
                  </label>
                  <label className="field">
                    <span>{t("w.planning.rate")}</span>
                    <AmountInput value={d.rate} onChange={(v) => set({ rate: v ?? 0 })} />
                  </label>
                  <label className="field">
                    <span>{t("w.planning.interval")}</span>
                    <IntervalSelect recurringOnly value={d.interval} onChange={(interval) => set({ interval })} />
                  </label>
                  <label className="field">
                    <span>{t("w.planning.debt.nextDue")}</span>
                    <DateInput value={d.firstDueDate} onChange={(v) => v && set({ firstDueDate: v })} />
                  </label>
                  <label className="field">
                    <span>{t("w.planning.debt.originalPriceOpt")}</span>
                    <AmountInput value={d.amount} onChange={(v) => set({ amount: v ?? 0 })} />
                  </label>
                  <label className="field">
                    <span>{t("w.planning.debt.purchaseDateOpt")}</span>
                    <DateInput optional value={d.purchaseDate} onChange={(v) => set({ purchaseDate: v })} />
                  </label>
                  {d.firstDueDate < todayIso() && (
                    <p className="hint span2">
                      {t("w.planning.debt.nextPast")}
                    </p>
                  )}
                  {(d.currentBalance ?? 0) > 0 && d.rate > 0 && (
                    <p className="muted small span2">
                      {t("w.planning.debt.ratesLeft", { count: Math.ceil((d.currentBalance ?? 0) / d.rate - 1e-9) })}
                      {(d.currentBalance ?? 0) % d.rate > 0.005 && ` ${t("w.planning.debt.lastRate", { amount: money((d.currentBalance ?? 0) % d.rate) })}`}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <label className="field">
                    <span>{t("w.planning.debt.purchasePrice")}</span>
                    <AmountInput value={d.amount} onChange={(v) => set({ amount: v ?? 0 })} />
                  </label>
                  <label className="field">
                    <span>{t("w.planning.debt.count")}</span>
                    <input type="number" min={1} max={120} value={d.count} onChange={(e) => set({ count: Math.max(0, Math.round(Number(e.target.value))) })} />
                  </label>
                  <label className="field">
                    <span>{t("w.planning.debt.rateAuto")}</span>
                    <AmountInput allowEmpty value={d.rate || null} placeholder={autoRate ? money(autoRate) : ""} onChange={(v) => set({ rate: v ?? 0 })} />
                  </label>
                  <label className="field">
                    <span>{t("w.planning.interval")}</span>
                    <IntervalSelect recurringOnly value={d.interval} onChange={(interval) => set({ interval })} />
                  </label>
                  <label className="field">
                    <span>{t("w.planning.debt.purchaseDate")}</span>
                    <DateInput optional value={d.purchaseDate} onChange={(v) => set({ purchaseDate: v })} />
                  </label>
                  <label className="field">
                    <span>{t("w.planning.debt.firstDue")}</span>
                    <DateInput value={d.firstDueDate} onChange={(v) => v && set({ firstDueDate: v })} />
                  </label>
                  {d.firstDueDate < todayIso() && (
                    <PastStartHint label={t("w.planning.debt.switchRunning")} onRunning={() => set({ currentBalance: 0 })} />
                  )}
                  {d.rate > 0 && d.count > 0 && (
                    <p className="muted small span2">
                      {t("w.planning.debt.total", { amount: money(d.rate * d.count) })}
                      {d.rate * d.count > d.amount + 0.005 && ` ${t("w.planning.debt.ofWhichFees", { amount: money(d.rate * d.count - d.amount) })}`}
                    </p>
                  )}
                </>
              )}
            </>
          )}

          {(d.kind === "later" || d.kind === "once") && (
            <>
              <label className="field">
                <span>{t("w.planning.amount")}</span>
                <AmountInput value={d.amount} onChange={(v) => set({ amount: v ?? 0 })} />
              </label>
              <label className="field">
                <span>{t("w.planning.debt.purchaseDate")}</span>
                <DateInput
                  optional
                  value={d.purchaseDate}
                  onChange={(v) => set(d.kind === "later" && v ? { purchaseDate: v, firstDueDate: addDays(v, 30) } : { purchaseDate: v })}
                />
              </label>
              <label className="field">
                <span>{t("w.planning.debt.dueOn")}</span>
                <DateInput value={d.firstDueDate} onChange={(v) => v && set({ firstDueDate: v })} />
              </label>
              {d.kind === "later" && d.purchaseDate && (
                <div className="field">
                  <span>{t("w.planning.debt.quick")}</span>
                  <div className="row-buttons">
                    {[14, 30, 60].map((n) => (
                      <button type="button" key={n} onClick={() => set({ firstDueDate: addDays(d.purchaseDate!, n) })}>
                        {t("w.planning.debt.plusDays", { n })}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          <label className="field span2">
            <span>{t("w.planning.note")}</span>
            <input value={d.note} onChange={(e) => set({ note: e.target.value })} />
          </label>
          <Documents value={d.documents} title={d.name} onChange={(documents) => set({ documents })} extract={{ target: "debt", item: d, onApply: setD }} />
          <ContractSection value={d.contract} kind="debt" status={contractStatus} onChange={(contract) => set({ contract })} />
        </div>

        {!isNew && Object.keys(d.overrides).length > 0 && (
          <p className="muted small">{t("w.planning.debt.overridesKept")}</p>
        )}

        <div className="actions">
          <span className="error">{errors.length > 0 && (tried || d.name) ? errors.join(" · ") : ""}</span>
          <button type="button" onClick={onClose}>
            {t("w.planning.cancel")}
          </button>
          <button className="primary" type="submit">
            {t("w.planning.apply")}
          </button>
        </div>
      </form>
    </div>
  );
}
