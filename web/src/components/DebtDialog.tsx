import { useRef, useState } from "react";
import { DEBT_KINDS, PROVIDERS, type Debt, type DebtKind, type Project } from "../types";
import { addDays, money, ownerOptions, todayIso } from "../util";
import { Documents } from "./Documents";
import { ContractSection } from "./ContractSection";
import type { ContractStatus } from "../types";
import { AmountInput, DateInput, IntervalSelect, AccountField, OwnerSelect } from "./Fields";

export { newDebt } from "../planning";

/** A debt that is already being paid off (remaining amount entered instead of the original plan). */
const isRunning = (d: Debt) => d.currentBalance !== null && d.currentBalance !== undefined;

function validate(d: Debt): string[] {
  const errors: string[] = [];
  if (!d.name.trim()) errors.push("Bezeichnung fehlt");
  const running = (d.kind === "loan" || d.kind === "installments") && isRunning(d);
  if (running && (d.currentBalance ?? 0) <= 0) errors.push("Restbetrag fehlt");
  if (!running && d.amount <= 0) errors.push("Betrag fehlt");
  if ((d.kind === "loan" || (d.kind === "installments" && running)) && d.rate <= 0) errors.push("Rate fehlt");
  if (d.kind === "installments" && !running && d.count < 1) errors.push("Anzahl Raten fehlt");
  return errors;
}

/** Shown when a "new" plan starts in the past: earlier payments would count as paid. */
function PastStartHint({ onRunning, label }: { onRunning: () => void; label: string }) {
  return (
    <div className="hint span2">
      Die erste Rate liegt in der Vergangenheit – Raten vor heute gelten automatisch als bezahlt.{" "}
      <strong>Läuft die Zahlung schon?</strong>{" "}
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
        <h2>{isNew ? "Neue Zahlung / neuer Kredit" : "Bearbeiten"}</h2>

        <div className="segmented">
          {DEBT_KINDS.map((k) => (
            <button type="button" key={k.value} className={d.kind === k.value ? "active" : ""} onClick={() => setKind(k.value)} title={k.hint}>
              {k.label}
            </button>
          ))}
        </div>
        <p className="muted small">{DEBT_KINDS.find((k) => k.value === d.kind)?.hint}</p>

        <div className="form-grid">
          <label className="field span2">
            <span>Bezeichnung</span>
            <input autoFocus value={d.name} placeholder="z. B. Sofa, Autokredit, Zalando-Bestellung" onChange={(e) => set({ name: e.target.value })} />
          </label>
          <label className="field">
            <span>Zuordnung</span>
            <OwnerSelect value={d.owner} options={ownerOptions(project)} onChange={(owner) => set({ owner })} />
          </label>
          <AccountField project={project} owner={d.owner} value={d.account} onChange={(account) => set({ account })} />
          <label className="field">
            <span>Anbieter</span>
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
                <span>Kreditsumme</span>
                <AmountInput value={d.amount} onChange={(v) => set({ amount: v ?? 0 })} />
              </label>
              <label className="field">
                <span>Sollzins % p.a.</span>
                <AmountInput value={d.interestRate} onChange={(v) => set({ interestRate: v ?? 0 })} />
              </label>
              <label className="field">
                <span>Rate</span>
                <AmountInput value={d.rate} onChange={(v) => set({ rate: v ?? 0 })} />
              </label>
              <label className="field">
                <span>Intervall</span>
                <IntervalSelect recurringOnly value={d.interval} onChange={(interval) => set({ interval })} />
              </label>
              <label className="field">
                <span>Auszahlung / Vertragsdatum</span>
                <DateInput optional value={d.purchaseDate} onChange={(v) => set({ purchaseDate: v })} />
              </label>
              <label className="field">
                <span>{d.currentBalance ? "Nächste Rate fällig am" : "Erste Rate fällig am"}</span>
                <DateInput value={d.firstDueDate} onChange={(v) => v && set({ firstDueDate: v })} />
              </label>
              <label className="field span2">
                <span>Läuft schon? Aktuelle Restschuld (optional)</span>
                <AmountInput allowEmpty value={d.currentBalance} placeholder="leer = Kredit startet neu" onChange={(v) => set({ currentBalance: v && v > 0 ? v : null })} />
              </label>
              {!isRunning(d) && d.firstDueDate < todayIso() && (
                <p className="hint span2">
                  Die erste Rate liegt in der Vergangenheit – Raten vor heute gelten als bezahlt. Läuft der Kredit schon? Dann oben
                  die aktuelle Restschuld und die <em>nächste</em> Fälligkeit eintragen.
                </p>
              )}
              {d.rate > 0 && d.rate <= loanInterest && (
                <p className="error span2">Die Rate deckt nicht einmal die Zinsen ({money(loanInterest)}).</p>
              )}
            </>
          )}

          {d.kind === "installments" && (
            <>
              <div className="segmented span2 small-seg">
                <button type="button" className={!isRunning(d) ? "active" : ""} onClick={() => set({ currentBalance: null })}>
                  Neu gekauft
                </button>
                <button type="button" className={isRunning(d) ? "active" : ""} onClick={() => set({ currentBalance: d.currentBalance ?? 0 })}>
                  Läuft schon
                </button>
              </div>
              {isRunning(d) ? (
                <>
                  <label className="field">
                    <span>Aktueller Restbetrag</span>
                    <AmountInput value={d.currentBalance} onChange={(v) => set({ currentBalance: v ?? 0 })} />
                  </label>
                  <label className="field">
                    <span>Rate</span>
                    <AmountInput value={d.rate} onChange={(v) => set({ rate: v ?? 0 })} />
                  </label>
                  <label className="field">
                    <span>Intervall</span>
                    <IntervalSelect recurringOnly value={d.interval} onChange={(interval) => set({ interval })} />
                  </label>
                  <label className="field">
                    <span>Nächste Rate fällig am</span>
                    <DateInput value={d.firstDueDate} onChange={(v) => v && set({ firstDueDate: v })} />
                  </label>
                  <label className="field">
                    <span>Ursprünglicher Preis (optional)</span>
                    <AmountInput value={d.amount} onChange={(v) => set({ amount: v ?? 0 })} />
                  </label>
                  <label className="field">
                    <span>Kaufdatum (optional)</span>
                    <DateInput optional value={d.purchaseDate} onChange={(v) => set({ purchaseDate: v })} />
                  </label>
                  {d.firstDueDate < todayIso() && (
                    <p className="hint span2">
                      „Nächste Rate“ liegt in der Vergangenheit – sie würde vom Restbetrag abgezogen, als wäre sie schon bezahlt.
                    </p>
                  )}
                  {(d.currentBalance ?? 0) > 0 && d.rate > 0 && (
                    <p className="muted small span2">
                      Noch {Math.ceil((d.currentBalance ?? 0) / d.rate - 1e-9)} Raten
                      {(d.currentBalance ?? 0) % d.rate > 0.005 && ` (letzte Rate ${money((d.currentBalance ?? 0) % d.rate)})`}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <label className="field">
                    <span>Kaufpreis</span>
                    <AmountInput value={d.amount} onChange={(v) => set({ amount: v ?? 0 })} />
                  </label>
                  <label className="field">
                    <span>Anzahl Raten</span>
                    <input type="number" min={1} max={120} value={d.count} onChange={(e) => set({ count: Math.max(0, Math.round(Number(e.target.value))) })} />
                  </label>
                  <label className="field">
                    <span>Rate (leer = Kaufpreis ÷ Raten)</span>
                    <AmountInput allowEmpty value={d.rate || null} placeholder={autoRate ? money(autoRate) : ""} onChange={(v) => set({ rate: v ?? 0 })} />
                  </label>
                  <label className="field">
                    <span>Intervall</span>
                    <IntervalSelect recurringOnly value={d.interval} onChange={(interval) => set({ interval })} />
                  </label>
                  <label className="field">
                    <span>Kaufdatum</span>
                    <DateInput optional value={d.purchaseDate} onChange={(v) => set({ purchaseDate: v })} />
                  </label>
                  <label className="field">
                    <span>Erste Rate fällig am</span>
                    <DateInput value={d.firstDueDate} onChange={(v) => v && set({ firstDueDate: v })} />
                  </label>
                  {d.firstDueDate < todayIso() && (
                    <PastStartHint label="Auf „Läuft schon“ umstellen" onRunning={() => set({ currentBalance: 0 })} />
                  )}
                  {d.rate > 0 && d.count > 0 && (
                    <p className="muted small span2">
                      Gesamt: {money(d.rate * d.count)}
                      {d.rate * d.count > d.amount + 0.005 && ` (davon ${money(d.rate * d.count - d.amount)} Zinsen/Gebühren)`}
                    </p>
                  )}
                </>
              )}
            </>
          )}

          {(d.kind === "later" || d.kind === "once") && (
            <>
              <label className="field">
                <span>Betrag</span>
                <AmountInput value={d.amount} onChange={(v) => set({ amount: v ?? 0 })} />
              </label>
              <label className="field">
                <span>Kaufdatum</span>
                <DateInput
                  optional
                  value={d.purchaseDate}
                  onChange={(v) => set(d.kind === "later" && v ? { purchaseDate: v, firstDueDate: addDays(v, 30) } : { purchaseDate: v })}
                />
              </label>
              <label className="field">
                <span>Fällig am</span>
                <DateInput value={d.firstDueDate} onChange={(v) => v && set({ firstDueDate: v })} />
              </label>
              {d.kind === "later" && d.purchaseDate && (
                <div className="field">
                  <span>Schnell</span>
                  <div className="row-buttons">
                    {[14, 30, 60].map((n) => (
                      <button type="button" key={n} onClick={() => set({ firstDueDate: addDays(d.purchaseDate!, n) })}>
                        +{n} Tage
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          <label className="field span2">
            <span>Notiz</span>
            <input value={d.note} onChange={(e) => set({ note: e.target.value })} />
          </label>
          <Documents value={d.documents} title={d.name} onChange={(documents) => set({ documents })} extract={{ target: "debt", item: d, onApply: setD }} />
          <ContractSection value={d.contract} kind="debt" status={contractStatus} onChange={(contract) => set({ contract })} />
        </div>

        {!isNew && Object.keys(d.overrides).length > 0 && (
          <p className="muted small">Verschiebungen und „bezahlt“-Markierungen bleiben erhalten (Zahlungsplan aufklappen zum Ändern).</p>
        )}

        <div className="actions">
          <span className="error">{errors.length > 0 && (tried || d.name) ? errors.join(" · ") : ""}</span>
          <button type="button" onClick={onClose}>
            Abbrechen
          </button>
          <button className="primary" type="submit">
            Übernehmen
          </button>
        </div>
      </form>
    </div>
  );
}
