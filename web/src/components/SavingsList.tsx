import type { ReactNode } from "react";
import { useState } from "react";
import { confirmDialog } from "../platform";
import { JOINT, type ContractStatus, type Project, type Savings, type SavingsSummary, type Summary } from "../types";
import { fmtDate, money, newId, ownerOptions, todayIso, formatLocale } from "../util";
import { intervalLabel } from "@finanzbear/core";
import { t } from "../i18n";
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
  const ownerLabel = (o: { value: string; label: string }) => (o.value === JOINT ? t("w.planning.joint") : o.label);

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
          <div className="eyebrow">{t("w.planning.savings.totalSaved")}</div>
          <div className="page-hero-value mono">{money(totalSaved)}</div>
          <div className="muted">
            {t("w.planning.savings.heroSub", { amount: money(summary.totalSavings) })} · {t("w.planning.savings.accounts", { count: project.savings.length })}
          </div>
        </div>
      )}
      <EmergencyFundCard project={project} onChange={onChange} />
      <div className="panel-head" data-tour="saving-add">
        <div className="chips">
          <button className={filter === "all" ? "chip active" : "chip"} onClick={() => setFilter("all")}>
            {t("w.planning.all")}
          </button>
          {owners.map((o) => (
            <button key={o.value} className={filter === o.value ? "chip active" : "chip"} onClick={() => setFilter(o.value)}>
              {ownerLabel(o)}
            </button>
          ))}
        </div>
        <button
          className="primary"
          onClick={() => setDialog({ kind: "edit", account: newSavings(project, filter !== "all" ? filter : undefined), isNew: true })}
        >
          {t("w.planning.savings.add")}
        </button>
      </div>

      {groups.length === 0 && (
        <EmptyState pose="piggy">
          {t("w.planning.savings.empty")}
        </EmptyState>
      )}

      {groups.map((g) => {
        const total = g.accounts.reduce((a, acc) => a + (byId.get(acc.id)?.balanceNow ?? 0), 0);
        const monthly = g.accounts.reduce((a, acc) => a + (byId.get(acc.id)?.refMonthSaving ?? 0), 0);
        return (
          <section key={g.value} className="debt-group">
            <div className="group-head">
              <span className="eyebrow">{ownerLabel(g)}</span>
              <span className="muted small">
                <strong className="mono">{money(total)}</strong> · {t("w.planning.debts.inRefMonth", { amount: money(monthly) })}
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
                            ? `${money(acc.rate)} ${intervalLabel(acc.interval)}`
                            : t("w.planning.savings.noRate")}
                          {acc.endDate && ` ${t("w.planning.debts.until", { date: fmtDate(acc.endDate) })}`}
                          {(acc.interestRate ?? 0) > 0 && ` · ${t("w.planning.savings.interestPct", { rate: acc.interestRate!.toLocaleString(formatLocale()) })}`}
                        </div>
                      </div>
                      <div className="savings-balance">
                        <strong className="mono">{money(s?.balanceNow ?? acc.balance)}</strong>
                        <span className="muted small">{t("w.planning.savings.balanceToday")}</span>
                      </div>
                    </div>
                    {s?.goal && <Goal summary={s} />}
                    <div className="savings-actions">
                      <button onClick={() => setDialog({ kind: "tx", account: acc, sign: 1 })}>{t("w.planning.savings.deposit")}</button>
                      <button onClick={() => setDialog({ kind: "tx", account: acc, sign: -1 })}>{t("w.planning.savings.withdraw")}</button>
                      <button onClick={() => setDialog({ kind: "balance", account: acc })}>{t("w.planning.savings.balance")}</button>
                    </div>
                    <div className="savings-foot">
                      <button className="link" onClick={() => toggle(acc.id)}>
                        {open.has(acc.id) ? "▾" : "▸"} {t("w.planning.savings.history", { n: txs.length })}
                      </button>
                      <span className="muted small">
                        {t("w.planning.savings.yearEnd", { year: summary?.planYear ?? "", amount: money(s?.balanceYearEnd ?? 0) })}
                      </span>
                      <span className="spacer" />
                      <button onClick={() => setDialog({ kind: "edit", account: acc, isNew: false })}>{t("w.planning.edit")}</button>
                      <button
                        className="icon danger"
                        title={t("w.planning.delete")}
                        onClick={async () => {
                          if (await confirmDialog(t("w.planning.savings.confirmDelete", { name: acc.name })))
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
                          <span>{t("w.planning.savings.balanceEntered")}</span>
                          <span className="mono">{money(acc.balance)}</span>
                          <span />
                        </div>
                        {txs.length === 0 && <div className="muted small">{t("w.planning.savings.noTx")}</div>}
                        {txs.map(([id, tx]) => (
                          <div key={id} className={`tx-row ${tx.date < acc.balanceDate ? "dim-text" : ""}`} title={tx.date < acc.balanceDate ? t("w.planning.savings.beforeBalance") : ""}>
                            <span>{fmtDate(tx.date)}</span>
                            <span>{tx.note || (tx.amount >= 0 ? t("w.planning.savings.depositTx") : t("w.planning.savings.withdrawTx"))}</span>
                            <span className={`mono ${tx.amount < 0 ? "neg" : "pos-text"}`}>
                              {tx.amount > 0 ? "+" : ""}
                              {money(tx.amount)}
                            </span>
                            <button
                              className="icon danger"
                              title={t("w.planning.savings.deleteTx")}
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
    ? t("w.planning.savings.goalReached")
    : g.reachedOn
      ? t("w.planning.savings.goalReachedOn", { date: fmtDate(g.reachedOn) })
      : t("w.planning.savings.goalUnreachable");
  return (
    <div className="goal">
      <div className="goal-line">
        <span>
          {t("w.planning.savings.goal", { amount: money(g.target) })}
          {g.goalDate && ` ${t("w.planning.debts.until", { date: fmtDate(g.goalDate) })}`}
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
        {g.onTrack === false && g.neededPerMonth !== null && ` – ${t("w.planning.savings.needed", { amount: money(g.neededPerMonth) })}`}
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
            {t("w.planning.cancel")}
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
      title={isNew ? t("w.planning.savings.createTitle") : t("w.planning.savings.editTitle")}
      submit={isNew ? t("w.planning.create") : t("w.planning.save")}
      valid={s.name.trim() !== ""}
      onClose={onClose}
      onSubmit={() => onSave({ ...s, name: s.name.trim() })}
    >
      <label className="field">
        <span>{t("w.planning.savings.name")}</span>
        <input autoFocus={isNew} value={s.name} placeholder={t("w.planning.savings.namePlaceholder")} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <div className="form-row">
        <label className="field">
          <span>{t("w.planning.debt.owner")}</span>
          <OwnerSelect value={s.owner} options={ownerOptions(project)} onChange={(owner) => set({ owner })} />
        </label>
        <AccountField project={project} owner={s.owner} value={s.account} onChange={(account) => set({ account })} label={t("w.planning.savings.rateFrom")} />
        <label className="field">
          <span>{t("w.planning.savings.currentBalance")}</span>
          <AmountInput value={s.balance} onChange={(v) => set({ balance: v ?? 0 })} />
        </label>
      </div>
      <div className="form-row">
        <label className="field">
          <span>{t("w.planning.savings.balanceDate")}</span>
          <DateInput value={s.balanceDate} onChange={(v) => v && set({ balanceDate: v })} />
        </label>
        <label className="field">
          <span>{t("w.planning.savings.interestOpt")}</span>
          <AmountInput allowEmpty value={s.interestRate || null} onChange={(v) => set({ interestRate: v && v > 0 ? v : 0 })} />
        </label>
      </div>
      <h4 className="form-h">{t("w.planning.savings.rate")}</h4>
      <div className="form-row">
        <label className="field">
          <span>{t("w.planning.savings.rateAmount")}</span>
          <AmountInput allowEmpty value={s.rate || null} onChange={(v) => set({ rate: v ?? 0 })} />
        </label>
        <label className="field">
          <span>{t("w.planning.interval")}</span>
          <IntervalSelect value={s.interval} onChange={(interval) => set({ interval })} />
        </label>
      </div>
      <div className="form-row">
        <label className="field">
          <span>{s.interval === "once" ? t("w.planning.savings.on") : t("w.planning.savings.firstBooking")}</span>
          <DateInput value={s.startDate} onChange={(v) => v && set({ startDate: v })} />
        </label>
        {s.interval !== "once" && (
          <div className="field">
            <span>{t("w.planning.savings.endOpt")}</span>
            <DateInput optional value={s.endDate} onChange={(v) => set({ endDate: v })} />
          </div>
        )}
      </div>
      <h4 className="form-h">{t("w.planning.savings.goalOpt")}</h4>
      <div className="form-row">
        <label className="field">
          <span>{t("w.planning.savings.goalAmount")}</span>
          <AmountInput allowEmpty value={s.goalAmount} onChange={(v) => set({ goalAmount: v && v > 0 ? v : null })} />
        </label>
        <div className="field">
          <span>{t("w.planning.savings.byWhen")}</span>
          <DateInput optional value={s.goalDate} onChange={(v) => set({ goalDate: v })} />
        </div>
      </div>
      <label className="field">
        <span>{t("w.planning.note")}</span>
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
      title={sign > 0 ? t("w.planning.savings.depositTitle", { name: account.name }) : t("w.planning.savings.withdrawTitle", { name: account.name })}
      submit={sign > 0 ? t("w.planning.savings.deposit") : t("w.planning.savings.withdraw")}
      valid={amount > 0}
      onClose={onClose}
      onSubmit={() => onSave({ date, amount: sign * amount, note: note.trim() })}
    >
      <div className="form-row">
        <label className="field">
          <span>{t("w.planning.amount")}</span>
          <AmountInput value={amount} onChange={(v) => setAmount(v ?? 0)} />
        </label>
        <label className="field">
          <span>{t("w.planning.date")}</span>
          <DateInput value={date} onChange={(v) => v && setDate(v)} />
        </label>
      </div>
      <label className="field">
        <span>{t("w.planning.note")}</span>
        <input value={note} placeholder={sign > 0 ? t("w.planning.savings.depositPlaceholder") : t("w.planning.savings.withdrawPlaceholder")} onChange={(e) => setNote(e.target.value)} />
      </label>
      <p className="muted small">{sign > 0 ? t("w.planning.savings.countsAsExpense") : t("w.planning.savings.countsAsIncome")}</p>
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
    <Sheet title={t("w.planning.savings.updateBalanceTitle", { name: account.name })} submit={t("w.planning.apply")} valid onClose={onClose} onSubmit={() => onSave(balance, date)}>
      <p className="muted small">
        {t("w.planning.savings.updateBalanceHint")}
      </p>
      <div className="form-row">
        <label className="field">
          <span>{t("w.planning.savings.accountBalance")}</span>
          <AmountInput value={balance} onChange={(v) => setBalance(v ?? 0)} />
        </label>
        <label className="field">
          <span>{t("w.planning.savings.at")}</span>
          <DateInput value={date} onChange={(v) => v && setDate(v)} />
        </label>
      </div>
    </Sheet>
  );
}
