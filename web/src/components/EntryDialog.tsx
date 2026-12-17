import { useState } from "react";
import type { BudgetStatus, ContractStatus, Entry, Project } from "../types";
import { ContractSection } from "./ContractSection";
import { budgetHint } from "./Budgets";
import { ownerOptions } from "../util";
import { Documents } from "./Documents";
import { AmountInput, DateInput, IntervalSelect, AccountField, OwnerSelect } from "./Fields";

/** Edit form for one cost/income (used on phones instead of the inline table). */
export function EntryDialog({
  project,
  initial,
  isCost,
  isNew,
  categories,
  budgets,
  contractStatus,
  onSave,
  onDelete,
  onConvert,
  onClose,
}: {
  project: Project;
  initial: Entry;
  isCost: boolean;
  isNew: boolean;
  categories: string[];
  budgets?: BudgetStatus[];
  contractStatus?: ContractStatus;
  onSave: (e: Entry) => void;
  onDelete: () => void;
  /** Costs only: turn this entry into an instalment payment. */
  onConvert?: () => void;
  onClose: () => void;
}) {
  const [e, setE] = useState<Entry>(initial);
  const set = (patch: Partial<Entry>) => setE((x) => ({ ...x, ...patch }));
  const once = e.interval === "once";
  const valid = e.name.trim() !== "" && e.amount > 0;
  const what = isCost ? (once ? "Ausgabe" : "Kosten") : "Einkommen";

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form
        className="modal sheet"
        onMouseDown={(ev) => ev.stopPropagation()}
        onSubmit={(ev) => {
          ev.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur();
          if (valid) window.setTimeout(() => onSave({ ...e, name: e.name.trim() }), 0);
        }}
      >
        <div className="sheet-handle" />
        <h2>{isNew ? `${what} hinzufügen` : `${what} bearbeiten`}</h2>
        <label className="field">
          <span>Bezeichnung</span>
          <input
            autoFocus={isNew}
            value={e.name}
            placeholder={once ? (isCost ? "z. B. Einkauf, Bargeld" : "z. B. Bonus") : isCost ? "z. B. Miete" : "z. B. Gehalt"}
            onChange={(ev) => set({ name: ev.target.value })}
          />
        </label>
        <div className="form-row">
          <label className="field">
            <span>Betrag</span>
            <AmountInput value={e.amount} onChange={(v) => set({ amount: v ?? 0 })} />
          </label>
          <label className="field">
            <span>Intervall</span>
            <IntervalSelect value={e.interval} onChange={(interval) => set({ interval })} />
          </label>
        </div>
        <div className="form-row">
          <label className="field">
            <span>Zuordnung</span>
            <OwnerSelect value={e.owner} options={ownerOptions(project)} onChange={(owner) => set({ owner })} />
          </label>
          <AccountField project={project} owner={e.owner} value={e.account} onChange={(account) => set({ account })} />
          {isCost && (
            <label className="field">
              <span>Kategorie</span>
              <input list="dialog-categories" value={e.category} onChange={(ev) => set({ category: ev.target.value })} />
              <datalist id="dialog-categories">
                {categories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
          )}
        </div>
        <div className="form-row">
          <label className="field">
            <span>{once ? "Datum" : "Erste Buchung"}</span>
            <DateInput value={e.startDate} onChange={(v) => v && set({ startDate: v })} />
          </label>
          {!once && (
            <div className="field">
              <span>Ende (optional)</span>
              <DateInput optional value={e.endDate} onChange={(v) => set({ endDate: v })} />
            </div>
          )}
        </div>
        {isCost && budgetHint(budgets, e.category) && <p className="hint">{budgetHint(budgets, e.category)}</p>}
        <label className="field">
          <span>Notiz</span>
          <input value={e.note} onChange={(ev) => set({ note: ev.target.value })} />
        </label>
        <Documents
          value={e.documents}
          title={e.name}
          onChange={(documents) => set({ documents })}
          extract={{ target: isCost ? "cost" : "income", item: e, onApply: setE }}
        />
        <ContractSection value={e.contract} kind={isCost ? "cost" : "income"} status={contractStatus} onChange={(contract) => set({ contract })} />
        {onConvert && !isNew && (
          <button type="button" className="link convert-link" onClick={onConvert}>
            ⇄ In Ratenzahlung / Kredit umwandeln
          </button>
        )}
        <div className="actions sheet-actions">
          {!isNew && (
            <button type="button" className="danger-button" onClick={onDelete}>
              Löschen
            </button>
          )}
          <button type="button" onClick={onClose}>
            Abbrechen
          </button>
          <button className="primary" type="submit" disabled={!valid}>
            {isNew ? "Hinzufügen" : "Speichern"}
          </button>
        </div>
      </form>
    </div>
  );
}
