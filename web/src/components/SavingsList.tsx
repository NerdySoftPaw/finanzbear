import type { ReactNode } from "react";
import { useState } from "react";
import { confirmDialog } from "../platform";
import { INTERVALS, type ContractStatus, type Project, type Savings, type SavingsSummary, type Summary } from "../types";
import { fmtDate, money, newId, ownerOptions, todayIso, formatLocale } from "../util";
import { Documents } from "./Documents";
import { DocCount } from "./Documents";
import { ContractSection } from "./ContractSection";
import { EmptyState, Mascot } from "./Mascot";
import { AmountInput, DateInput, IntervalSelect, AccountField, OwnerSelect } from "./Fields";
import { EmergencyFundCard } from "./Household";

type Dialog =
  | { kind: "edit"; account: Savings; isNew: boolean }
  | { kind: "tx"; account: Savings; sign: 1 | -1 }
  | { kind: "balance"; account: Savings };

import { newSavings } from "../planning";
export { newSavings };

export function SavingsList({
  project,
  summary,
  onChange,
  extra,
}: {
  project: Project;
  summary: Summary | null;
  onChange: (savings: Savings[]) => void;
  /** Shown below the accounts (Rücklage für Jahreskosten). */
  extra?: ReactNode;
}) {
  const owners = ownerOptions(project);
  const [filter, setFilter] = useState("all");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const byId = new Map(summary?.savings.map((s) => [s.id, s]) ?? []);
  const intervalLabel = (i: string) => INTERVALS.find((x) => x.value === i)?.label ?? i;

  const save = (acc: Savings) => {
    const exists = project.savings.some((x) => x.id === acc.id);
    onChange(exists ? project.savings.map((x) => (x.id === acc.id ? acc : x)) : [...project.savings, acc]);
    setDialog(null);
  };
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const groups = owners
    .map((o) => ({
      ...o,
      accounts: project.savings.filter((a) => (byId.get(a.id)?.owner ?? a.owner) === o.value && (filter === "all" || filter === o.value)),
    }))
    .filter((g) => g.accounts.length > 0);

  const totalSaved = summary?.savings.reduce((a, x) => a + x.balanceNow, 0) ?? 0;
  return (
    <div className="panel savings-view">
      {project.savings.length > 0 && summary && (
        <div className="page-hero tone-saving">
          <div className="eyebrow">Erspartes gesamt</div>
          <div className="page-hero-value mono">{money(totalSaved)}</div>
          <div className="muted">
            + {money(summary.totalSavings)} pro Monat · {project.savings.length} {project.savings.length === 1 ? "Sparkonto" : "Sparkonten"}
          </div>
        </div>
      )}
      <EmergencyFundCard project={project} onChange={onChange} />
      <div className="panel-head" data-tour="saving-add">
        <div className="chips">
          <button className={filter === "all" ? "chip active" : "chip"} onClick={() => setFilter("all")}>
            Alle
          </button>
          {owners.map((o) => (
            <button key={o.value} className={filter === o.value ? "chip active" : "chip"} onClick={() => setFilter(o.value)}>
              {o.label}
            </button>
          ))}
        </div>
        <button
          className="primary"
          onClick={() => setDialog({ kind: "edit", account: newSavings(project, filter !== "all" ? filter : undefined), isNew: true })}
        >
          + Sparkonto anlegen
        </button>
      </div>

      {groups.length === 0 && (
        <EmptyState pose="piggy">
          Noch keine Sparkonten. Zum Beispiel Notgroschen, Urlaub, Auto – pro Person oder gemeinsam, mit Sparrate und Ziel.
        </EmptyState>
      )}

      {groups.map((g) => {
        const total = g.accounts.reduce((a, acc) => a + (byId.get(acc.id)?.balanceNow ?? 0), 0);
        const monthly = g.accounts.reduce((a, acc) => a + (byId.get(acc.id)?.refMonthSaving ?? 0), 0);
        return (
          <section key={g.value} className="debt-group">
            <div className="group-head">
              <span className="eyebrow">{g.label}</span>
              <span className="muted small">
                <strong className="mono">{money(total)}</strong> · {money(monthly)} im Stichmonat
              </span>
            </div>
            <div className="savings-grid">
              {g.accounts.map((acc) => {
                const s = byId.get(acc.id);
                const txs = Object.entries(acc.transactions).sort((a, b) => b[1].date.localeCompare(a[1].date));
                return (
                  <div key={acc.id} className="card savings-card" data-tour={acc.id === groups[0]?.accounts?.[0]?.id ? "saving-card" : undefined}>
                    <div className="savings-head">
                      <div>
                        <strong>{acc.name}</strong> <DocCount docs={acc.documents} />
                        <div className="muted small">
                          {acc.rate > 0
                            ? `${money(acc.rate)} ${acc.interval === "once" ? "einmalig" : intervalLabel(acc.interval)}`
                            : "keine Sparrate"}
                          {acc.endDate && ` bis ${fmtDate(acc.endDate)}`}
                          {(acc.interestRate ?? 0) > 0 && ` · ${acc.interestRate!.toLocaleString(formatLocale())} % Zinsen`}
                        </div>
                      </div>
                      <div className="savings-balance">
                        <strong className="mono">{money(s?.balanceNow ?? acc.balance)}</strong>
                        <span className="muted small">Stand heute</span>
                      </div>
                    </div>
                    {s?.goal && <Goal summary={s} />}
                    <div className="savings-actions">
                      <button onClick={() => setDialog({ kind: "tx", account: acc, sign: 1 })}>Einzahlen</button>
                      <button onClick={() => setDialog({ kind: "tx", account: acc, sign: -1 })}>Auszahlen</button>
                      <button onClick={() => setDialog({ kind: "balance", account: acc })}>Stand</button>
                    </div>
                    <div className="savings-foot">
                      <button className="link" onClick={() => toggle(acc.id)}>
                        {open.has(acc.id) ? "▾" : "▸"} Verlauf ({txs.length})
                      </button>
                      <span className="muted small">
                        Ende {summary?.planYear}: {money(s?.balanceYearEnd ?? 0)}
                      </span>
                      <span className="spacer" />
                      <button onClick={() => setDialog({ kind: "edit", account: acc, isNew: false })}>Bearbeiten</button>
                      <button
                        className="icon danger"
                        title="Löschen"
                        onClick={async () => {
                          if (await confirmDialog(`Sparkonto „${acc.name}“ mit Verlauf löschen?`))
                            onChange(project.savings.filter((x) => x.id !== acc.id));
                        }}
                      >
                        ✕
                      </button>
                    </div>
                    {open.has(acc.id) && (
                      <div className="tx-list">
                        <div className="tx-row muted small">
                          <span>{fmtDate(acc.balanceDate)}</span>
                          <span>Stand eingetragen</span>
                          <span className="mono">{money(acc.balance)}</span>
                          <span />
                        </div>
                        {txs.length === 0 && <div className="muted small">Noch keine Ein- oder Auszahlungen.</div>}
                        {txs.map(([id, t]) => (
                          <div key={id} className={`tx-row ${t.date < acc.balanceDate ? "dim-text" : ""}`} title={t.date < acc.balanceDate ? "Vor dem eingetragenen Stand – schon enthalten" : ""}>
                            <span>{fmtDate(t.date)}</span>
                            <span>{t.note || (t.amount >= 0 ? "Einzahlung" : "Auszahlung")}</span>
                            <span className={`mono ${t.amount < 0 ? "neg" : "pos-text"}`}>
                              {t.amount > 0 ? "+" : ""}
                              {money(t.amount)}
                            </span>
                            <button
                              className="icon danger"
                              title="Buchung löschen"
                              onClick={() => {
                                const rest = { ...acc.transactions };
                                delete rest[id];
                                save({ ...acc, transactions: rest });
                              }}
                            >
                              ✕
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      {extra}

      {dialog?.kind === "edit" && (
        <SavingsDialog project={project} initial={dialog.account} isNew={dialog.isNew} contractStatus={summary?.contracts[dialog.account.id]} onSave={save} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "tx" && (
        <TxDialog
          account={dialog.account}
          sign={dialog.sign}
          onClose={() => setDialog(null)}
          onSave={(tx) => save({ ...dialog.account, transactions: { ...dialog.account.transactions, [newId()]: tx } })}
        />
      )}
      {dialog?.kind === "balance" && (
        <BalanceDialog
          account={dialog.account}
          current={byId.get(dialog.account.id)?.balanceNow ?? dialog.account.balance}
          onClose={() => setDialog(null)}
          onSave={(balance, balanceDate) => save({ ...dialog.account, balance, balanceDate })}
        />
      )}
    </div>
  );
}

function Goal({ summary }: { summary: SavingsSummary }) {
  const g = summary.goal!;
  const status = g.reached
    ? "Ziel erreicht!"
    : g.reachedOn
      ? `voraussichtlich erreicht am ${fmtDate(g.reachedOn)}`
      : "mit der aktuellen Sparrate nicht erreichbar";
  return (
    <div className="goal">
      <div className="goal-line">
        <span>
          Ziel {money(g.target)}
          {g.goalDate && ` bis ${fmtDate(g.goalDate)}`}
        </span>
        <span className="mono">
          {g.reached && <Mascot pose="celebrate" size={36} className="inline-mascot" />}
          {Math.round(g.progress * 100)} %
        </span>
      </div>
      <div className="bar">
        <div style={{ width: `${g.progress * 100}%` }} className={g.onTrack === false ? "bar-warn" : g.reached ? "bar-ok" : ""} />
      </div>
      <div className={`small ${g.onTrack === false ? "error" : "muted"}`}>
        {status}
        {g.onTrack === false && g.neededPerMonth !== null && ` – nötig: ${money(g.neededPerMonth)} pro Monat`}
      </div>
    </div>
  );
}

export function Sheet({
  title,
  children,
  onSubmit,
  onClose,
  valid,
  submit,
}: {
  title: string;
  children: React.ReactNode;
  onSubmit: () => void;
  onClose: () => void;
  valid: boolean;
  submit: string;
}) {
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form
        className="modal sheet small-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur();
          if (valid) window.setTimeout(onSubmit, 0);
        }}
      >
        <div className="sheet-handle" />
        <h2>{title}</h2>
        {children}
        <div className="actions sheet-actions">
          <button type="button" onClick={onClose}>
            Abbrechen
          </button>
          <button className="primary" type="submit" disabled={!valid}>
            {submit}
          </button>
        </div>
      </form>
    </div>
  );
}

function SavingsDialog({
  project,
  initial,
  isNew,
  contractStatus,
  onSave,
  onClose,
}: {
  project: Project;
  initial: Savings;
  isNew: boolean;
  contractStatus?: ContractStatus;
  onSave: (s: Savings) => void;
  onClose: () => void;
}) {
  const [s, setS] = useState(initial);
  const set = (patch: Partial<Savings>) => setS((x) => ({ ...x, ...patch }));
  return (
    <Sheet
      title={isNew ? "Sparkonto anlegen" : "Sparkonto bearbeiten"}
      submit={isNew ? "Anlegen" : "Speichern"}
      valid={s.name.trim() !== ""}
      onClose={onClose}
      onSubmit={() => onSave({ ...s, name: s.name.trim() })}
    >
      <label className="field">
        <span>Name</span>
        <input autoFocus={isNew} value={s.name} placeholder="z. B. Notgroschen, Urlaub, Auto" onChange={(e) => set({ name: e.target.value })} />
      </label>
      <div className="form-row">
        <label className="field">
          <span>Zuordnung</span>
          <OwnerSelect value={s.owner} options={ownerOptions(project)} onChange={(owner) => set({ owner })} />
        </label>
        <AccountField project={project} owner={s.owner} value={s.account} onChange={(account) => set({ account })} label="Sparrate geht ab von" />
        <label className="field">
          <span>Aktueller Stand</span>
          <AmountInput value={s.balance} onChange={(v) => set({ balance: v ?? 0 })} />
        </label>
      </div>
      <div className="form-row">
        <label className="field">
          <span>Stand am (morgens)</span>
          <DateInput value={s.balanceDate} onChange={(v) => v && set({ balanceDate: v })} />
        </label>
        <label className="field">
          <span>Zinsen % p. a. (optional)</span>
          <AmountInput allowEmpty value={s.interestRate || null} onChange={(v) => set({ interestRate: v && v > 0 ? v : 0 })} />
        </label>
      </div>
      <h4 className="form-h">Sparrate</h4>
      <div className="form-row">
        <label className="field">
          <span>Betrag (leer = keine)</span>
          <AmountInput allowEmpty value={s.rate || null} onChange={(v) => set({ rate: v ?? 0 })} />
        </label>
        <label className="field">
          <span>Intervall</span>
          <IntervalSelect value={s.interval} onChange={(interval) => set({ interval })} />
        </label>
      </div>
      <div className="form-row">
        <label className="field">
          <span>{s.interval === "once" ? "Am" : "Erste Buchung"}</span>
          <DateInput value={s.startDate} onChange={(v) => v && set({ startDate: v })} />
        </label>
        {s.interval !== "once" && (
          <div className="field">
            <span>Ende (optional)</span>
            <DateInput optional value={s.endDate} onChange={(v) => set({ endDate: v })} />
          </div>
        )}
      </div>
      <h4 className="form-h">Sparziel (optional)</h4>
      <div className="form-row">
        <label className="field">
          <span>Zielbetrag</span>
          <AmountInput allowEmpty value={s.goalAmount} onChange={(v) => set({ goalAmount: v && v > 0 ? v : null })} />
        </label>
        <div className="field">
          <span>Bis wann</span>
          <DateInput optional value={s.goalDate} onChange={(v) => set({ goalDate: v })} />
        </div>
      </div>
      <label className="field">
        <span>Notiz</span>
        <input value={s.note} onChange={(e) => set({ note: e.target.value })} />
      </label>
      <Documents value={s.documents} title={s.name} onChange={(documents) => set({ documents })} extract={{ target: "saving", item: s, onApply: setS }} />
      <ContractSection value={s.contract} kind="saving" status={contractStatus} onChange={(contract) => set({ contract })} />
    </Sheet>
  );
}

function TxDialog({
  account,
  sign,
  onSave,
  onClose,
}: {
  account: Savings;
  sign: 1 | -1;
  onSave: (tx: { date: string; amount: number; note: string }) => void;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(todayIso());
  const [note, setNote] = useState("");
  return (
    <Sheet
      title={`${sign > 0 ? "Einzahlung auf" : "Auszahlung von"} „${account.name}“`}
      submit={sign > 0 ? "Einzahlen" : "Auszahlen"}
      valid={amount > 0}
      onClose={onClose}
      onSubmit={() => onSave({ date, amount: sign * amount, note: note.trim() })}
    >
      <div className="form-row">
        <label className="field">
          <span>Betrag</span>
          <AmountInput value={amount} onChange={(v) => setAmount(v ?? 0)} />
        </label>
        <label className="field">
          <span>Datum</span>
          <DateInput value={date} onChange={(v) => v && setDate(v)} />
        </label>
      </div>
      <label className="field">
        <span>Notiz</span>
        <input value={note} placeholder={sign > 0 ? "z. B. Bonus, Rückzahlung" : "z. B. Reparatur, Urlaub"} onChange={(e) => setNote(e.target.value)} />
      </label>
      <p className="muted small">Zählt im Monat der Buchung wie {sign > 0 ? "eine Ausgabe" : "eine Einnahme"} im Budget.</p>
    </Sheet>
  );
}

function BalanceDialog({
  account,
  current,
  onSave,
  onClose,
}: {
  account: Savings;
  current: number;
  onSave: (balance: number, date: string) => void;
  onClose: () => void;
}) {
  const [balance, setBalance] = useState(current);
  const [date, setDate] = useState(todayIso());
  return (
    <Sheet title={`Stand von „${account.name}“ aktualisieren`} submit="Übernehmen" valid onClose={onClose} onSubmit={() => onSave(balance, date)}>
      <p className="muted small">
        Trag den Stand laut Bank ein – so wie er am Morgen des Datums war. Ältere Buchungen gelten damit als enthalten, alles ab
        diesem Tag (auch Sparrate und Zinsen) kommt dazu.
      </p>
      <div className="form-row">
        <label className="field">
          <span>Kontostand</span>
          <AmountInput value={balance} onChange={(v) => setBalance(v ?? 0)} />
        </label>
        <label className="field">
          <span>am</span>
          <DateInput value={date} onChange={(v) => v && setDate(v)} />
        </label>
      </div>
    </Sheet>
  );
}
