import { useContext, useEffect, useMemo, useState } from "react";
import { ago, aspsps, BANK_GUIDE, connectBank, COUNTRIES, disconnectBank, useBankLinks, type Aspsp, type BankLink } from "../bank";
import { PlanContext } from "../paperless";
import { accountLedger, balanceForecast, suggestSplit } from "../core";
import { openBookings, planOptions as planOptionsFor } from "../import/candidates";
import { setOverride } from "../debt";
import { AccountList } from "./AccountList";
import { Thumb, Viewer } from "./Documents";
import { usePaperless } from "../paperless";
import { emptyAccount } from "../import/bookings";
import { senderKey, transferMonth } from "../import/transfers";
import { moveOwner } from "../import/hints";
import { addRules, hasRule, ruleFor } from "../import/rules";
import { assignSplit } from "../import/assign";
import { isReturnPair, returnPair, undoReturn } from "../import/returns";
import { Rules } from "./Rules";
import { MissingReceipts } from "./Receipts";
import { BulkAssign } from "./BulkAssign";
import { confirmDialog } from "../platform";
import { JOINT, type Account, type AccountKind, type AccountStatus, type Expected, type Forecast, type Booking, type LedgerRow, type Project, type Rule, type RowStatus } from "../types";
import { accountKindLabel } from "@finanzbear/core";
import { t } from "../i18n";
import { ACCOUNT_KINDS, accountName as accountLabel, accountOf, accountOptions, accountOwner, addMonths, currentMonth, fmtDate, isMainAccount, money, monthsLong, newId, ownerOptions, todayIso, formatLocale } from "../util";
import { AmountInput, DateInput, OwnerSelect } from "./Fields";
import { Mascot } from "./Mascot";
import { Sheet } from "./SavingsList";
import { TalerMatch } from "./TalerMatch";
import { ActualsCard } from "./ActualsCard";
import { NewRecurring } from "./NewRecurring";
import { YearCard } from "./YearCard";

/** Badge label and tooltip of a ledger row status, in the current language. */
const STATUS = (s: RowStatus) => ({ label: t(`w.accounts.status.${s}`), title: t(`w.accounts.status.${s}.title`) });
const KIND = (k: LedgerRow["kind"]) => t(`w.accounts.kind.${k}`);
/** Tax categories: the German value is stored in the booking, the label is translated. */
const TAX: { value: string; key: string }[] = [
  { value: "Handwerker", key: "craftsmen" },
  { value: "Haushaltsnahe Dienstleistung", key: "household" },
  { value: "Spende", key: "donation" },
  { value: "Versicherung", key: "insurance" },
  { value: "Arbeitsmittel", key: "workEquipment" },
  { value: "Fortbildung", key: "training" },
  { value: "Kinderbetreuung", key: "childcare" },
  { value: "Gesundheit", key: "health" },
];

const maskIban = (iban: string) => {
  const s = iban.replace(/\s+/g, "");
  return s.length > 8 ? `${s.slice(0, 4)} … ${s.slice(-4)}` : s;
};
const FORECAST_DAYS = 60;
const signed = (v: number) => (v > 0 ? `+${money(v)}` : money(v));

/** Bank accounts (one per person + the joint account), their balance and the executed bookings. */
export function Accounts({
  project,
  me,
  onChange,
  onImport,
}: {
  project: Project;
  /** Person of the logged-in user ("Ich bin"), listed first. */
  me: string | null;
  onChange: (p: Project) => void;
  onImport: () => void;
}) {
  const [month, setMonth] = useState(currentMonth());
  const [only, setOnly] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [editAccount, setEditAccount] = useState<Account | null>(null);
  const [editBooking, setEditBooking] = useState<{ booking: Booking; isNew: boolean } | null>(null);
  const planContext = useContext(PlanContext);
  const planId = planContext?.planId ?? "";
  // Planning mode: no bank, no AI matching, no statement import (they work with real bookings).
  const planning = !!planContext?.planning;
  const [taler, setTaler] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const bank = useBankLinks(planId);

  const [y, m] = month.split("-").map(Number);
  const from = `${month}-01`;
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const ledger = useMemo(() => accountLedger(project, from, last), [project, from, last]);
  const forecasts = useMemo(() => balanceForecast(project, FORECAST_DAYS), [project]);
  const unmatched = openBookings(project, from, last, only);

  const today = todayIso();
  const q = query.trim().toLowerCase();
  const rows = ledger.rows
    .filter((r) => !only || r.account === only)
    .filter((r) => !q || `${r.name} ${r.detail}`.toLowerCase().includes(q))
    .slice()
    .reverse();
  const upcoming = rows.filter((r) => r.status === "upcoming");
  const done = rows.filter((r) => r.status !== "upcoming");
  const byDay = new Map<string, LedgerRow[]>();
  for (const r of done) byDay.set(r.date, [...(byDay.get(r.date) ?? []), r]);
  const accountName = (id: string) => ledger.accounts.find((a) => a.id === id)?.name ?? id;
  const shown = only ? ledger.accounts.filter((a) => a.id === only) : ledger.accounts;
  const incoming = shown.reduce((s, a) => s + a.incoming, 0);
  const outgoing = shown.reduce((s, a) => s + a.outgoing, 0);

  const stored = (id: string) => project.accounts.find((a) => a.id === id) ?? emptyAccount(id);
  const saveAccount = (a: Account) => {
    onChange({ ...project, accounts: [...project.accounts.filter((x) => x.id !== a.id), a] });
    setEditAccount(null);
  };
  /** `sender`: a transfer assigned by hand – its sender is remembered for that person. */
  const saveBooking = (b: Booking, sender?: { person: string; key: string }, moveToAccount?: boolean, rule?: Rule | null) => {
    // Collective debit (several payments) or a booking that was one before.
    const prev = project.bookings.find((x) => x.id === b.id);
    // Returned debit / return booking: assignment stays (undo via "Zuordnung rückgängig").
    if (prev && isReturnPair(prev.matched) && b.matched === prev.matched) {
      onChange({ ...project, bookings: [...project.bookings.filter((x) => x.id !== b.id), { ...b, also: prev.also ?? [] }] });
      setEditBooking(null);
      return;
    }
    if ((b.also?.length ?? 0) > 0 || (prev?.also?.length ?? 0) > 0) {
      const ids = [b.matched, ...(b.also ?? [])].filter((m): m is string => !!m && m !== "none");
      const withBooking = { ...project, bookings: [...project.bookings.filter((x) => x.id !== b.id), { ...b, matched: prev?.matched ?? null, also: prev?.also ?? [] }] };
      onChange(assignSplit(withBooking, b.id, b.matched === "none" ? [] : ids));
      setEditBooking(null);
      return;
    }
    let accounts = project.accounts;
    if (sender?.key) {
      const acc = stored(sender.person);
      const aliases = acc.aliases ?? [];
      if (!aliases.includes(sender.key)) accounts = [...accounts.filter((x) => x.id !== acc.id), { ...acc, aliases: [...aliases, sender.key] }];
    }
    const before = project.bookings.find((x) => x.id === b.id);
    let next: Project = { ...project, accounts, bookings: [...project.bookings.filter((x) => x.id !== b.id), b] };
    const plan = (m?: string | null) => !!m && /^(cost|income|debt):/.test(m);
    if (before?.matched !== b.matched && (plan(before?.matched) || plan(b.matched))) {
      // One booking per planned payment: another booking on it is released; the old
      // payment of this booking becomes open again.
      next = {
        ...next,
        bookings: next.bookings.map((x) => (x.id !== b.id && b.matched && x.matched === b.matched ? { ...x, matched: null } : x)),
        matches: [
          ...next.matches.filter((m) => m.id !== before?.matched && m.id !== b.matched),
          ...(plan(b.matched) ? [{ id: b.matched!, txDate: b.date, amount: b.amount, payee: b.payee.slice(0, 80), purpose: b.purpose.slice(0, 120), auto: false }] : []),
        ],
      };
      const [kind, rest = ""] = (b.matched ?? "").split(/:(.*)/s);
      if (kind === "debt") {
        const due = rest.slice(rest.lastIndexOf(":") + 1);
        const id = rest.slice(0, rest.lastIndexOf(":"));
        next = { ...next, debts: next.debts.map((d) => (d.id === id ? setOverride(d, due, { paid: true }) : d)) };
      }
    }
    const planned = /^(cost|income|debt):(.+):[^:]+$/.exec(b.matched ?? "");
    if (moveToAccount && planned) next = moveOwner(next, planned[1] as "cost" | "income" | "debt", planned[2], b.account);
    // "Künftig immer so zuordnen": the rule also assigns other open bookings right away.
    if (rule) next = addRules(next, [rule]);
    onChange(next);
    setEditBooking(null);
  };
  const undoReturnPair = (b: Booking) => {
    onChange(undoReturn(project, b.id));
    setEditBooking(null);
  };
  const deleteBooking = async (b: Booking) => {
    if (!(await confirmDialog(t("w.accounts.booking.confirmDelete", { name: b.payee || b.purpose || money(b.amount) })))) return;
    onChange({ ...project, bookings: project.bookings.filter((x) => x.id !== b.id) });
    setEditBooking(null);
  };
  const newBooking = (): Booking => ({
    id: newId(),
    account: only ?? project.persons[0]?.id ?? "joint",
    date: today,
    amount: 0,
    payee: "",
    purpose: "",
    source: "manual",
    matched: null,
    note: "",
  });

  const rowView = (r: LedgerRow) => {
    const booking = r.booking ? project.bookings.find((b) => b.id === r.booking) : undefined;
    const returned = booking && isReturnPair(booking.matched) ? returnPair(project, booking.id) : null;
    return (
      <div
        key={`${r.account}:${r.id}`}
        className={`booking-row status-${r.status} ${booking ? "clickable" : ""}`}
        onClick={booking ? () => setEditBooking({ booking, isNew: false }) : undefined}
      >
        <div className="booking-main">
          <strong>{r.name || "–"}</strong>
          <span className="muted small">
            {KIND(r.kind)}
            {!only && ` · ${accountName(r.account)}`}
            {r.detail && r.detail !== r.name && ` · ${r.detail}`}
          </span>
        </div>
        <span className={`badge status-badge status-${r.status}`} title={STATUS(r.status).title}>
          {STATUS(r.status).label}
        </span>
        {returned && (
          <span
            className="badge bad"
            title={
              returned.names.length
                ? t(returned.role === "returned" ? "w.accounts.return.returnedNames" : "w.accounts.return.returnsNames", { names: returned.names.join(", ") })
                : t(returned.role === "returned" ? "w.accounts.return.returned" : "w.accounts.return.returns")
            }
          >
            {t("w.accounts.return.badge")}
          </span>
        )}
        <div className="booking-amount">
          <strong className={`mono ${r.amount >= 0 ? "pos" : "neg"}`}>{signed(r.amount)}</strong>
          {only && r.balance !== null && <span className="muted small mono">{money(r.balance)}</span>}
        </div>
      </div>
    );
  };

  return (
    <div className="panel accounts-view">
      <div className="accounts-top" data-tour="accounts">
        {ledger.accounts.some((a) => a.balance !== null) && (
          <div className="row-between total-line">
            <span className="muted">{t("w.accounts.totalToday")}</span>
            <strong className="mono big-num">{money(ledger.accounts.reduce((s, a) => s + (a.balance ?? 0), 0))}</strong>
          </div>
        )}
        <AccountList
          project={project}
          accounts={ledger.accounts}
          me={me}
          selected={only}
          onSelect={(id) => setOnly(only === id ? null : id)}
          onEdit={(id) => setEditAccount(stored(id))}
          detail={(a) => <AccountDetail a={a} link={bank.links.find((l) => l.account === a.id)} forecast={forecasts.find((f) => f.account === a.id)} />}
        />
        {!planning && (
          <button
            type="button"
            className="account-add"
            title={t("w.accounts.addTitle")}
            onClick={() => setEditAccount({ ...emptyAccount(newId()), owner: me ?? project.persons[0]?.id ?? JOINT })}
          >
            {t("w.accounts.add")}
          </button>
        )}
      </div>

      <NewRecurring project={project} onChange={onChange} />
      {!planning && <MissingReceipts project={project} onChange={onChange} />}

      <div className="panel-head bookings-head" data-tour="bookings">
        <div className="month-nav">
          <button className="icon" title={t("w.accounts.prevMonth")} onClick={() => setMonth(addMonths(`${month}-01`, -1).slice(0, 7))}>
            ‹
          </button>
          <strong>
            {monthsLong()[m - 1]} {y}
          </strong>
          <button className="icon" title={t("w.accounts.nextMonth")} onClick={() => setMonth(addMonths(`${month}-01`, 1).slice(0, 7))}>
            ›
          </button>
        </div>
        <input className="booking-search" type="search" placeholder={t("w.accounts.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="actions">
          {!planning && bank.links.length > 0 && (
            <button onClick={bank.refresh} disabled={bank.busy} title={t("w.accounts.bankRefreshTitle")}>
              {bank.busy ? t("w.accounts.bankRefreshing") : t("w.accounts.bankRefresh")}
            </button>
          )}
          {!planning && project.bookings.filter((b) => b.source !== "manual" && !b.matched).length > 1 && (
            <button onClick={() => setBulk(true)}>{t("w.accounts.bulk.title")}</button>
          )}
          {!planning && unmatched.length > 0 && (
            <button onClick={() => setTaler(true)} title={t("w.accounts.taler.buttonTitle")}>
              {t("w.accounts.taler.title")}
            </button>
          )}
          {!planning && <button onClick={onImport}>{t("w.accounts.import.title")}</button>}
          <button className="primary" onClick={() => setEditBooking({ booking: newBooking(), isNew: true })}>
            {t("w.accounts.booking.add")}
          </button>
        </div>
      </div>
      {bank.error && <p className="error small">{bank.error}</p>}
      {notice && <p className="small pos-text">{notice}</p>}
      <div className="chips">
        <button className={`chip ${only === null ? "active" : ""}`} onClick={() => setOnly(null)}>
          {t("w.accounts.allAccounts")}
        </button>
        {ledger.accounts.map((a) => (
          <button key={a.id} className={`chip ${only === a.id ? "active" : ""}`} onClick={() => setOnly(a.id)}>
            {a.name}
          </button>
        ))}
      </div>
      <p className="small">
        {t("w.accounts.incoming")} <strong className="mono pos">{money(incoming)}</strong> · {t("w.accounts.outgoing")} <strong className="mono neg">{money(outgoing)}</strong>
        {only === null && <span className="muted"> · {t("w.accounts.transfersBothSides")}</span>}
      </p>

      <ActualsCard planId={planId} project={project} month={month} onChange={onChange} />

      {upcoming.length > 0 && (
        <section className="booking-day upcoming">
          <h4 className="form-h">{t("w.accounts.upcoming", { count: upcoming.length })}</h4>
          {upcoming
            .slice()
            .reverse()
            .map((r) => (
              <div key={`${r.account}:${r.id}`} className="booking-dated">
                <span className="muted small booking-date">{fmtDate(r.date)}</span>
                {rowView(r)}
              </div>
            ))}
        </section>
      )}

      {byDay.size === 0 && upcoming.length === 0 ? (
        <div className="mascot-row">
          <Mascot pose="sleep" size={64} />
          <p className="muted">{q ? t("w.accounts.noneFound") : t("w.accounts.noneThisMonth")}</p>
        </div>
      ) : (
        [...byDay.entries()].map(([day, list]) => (
          <section key={day} className="booking-day">
            <h4 className="form-h">{day === today ? t("w.accounts.today") : fmtDate(day)}</h4>
            {list.map(rowView)}
          </section>
        ))
      )}

      {planning && (
        <p className="muted small">{t("w.accounts.planningNote")}</p>
      )}

      <YearCard planId={planId} project={project} year={y} onChange={onChange} />

      {!planning && (
        <Rules
          project={project}
          onChange={onChange}
          onNotice={(msg) => {
            setNotice(msg);
            window.setTimeout(() => setNotice(null), 4000);
          }}
        />
      )}

      <p className="muted small legend">
        <span className="badge status-badge status-planned">{STATUS("planned").label}</span> {t("w.accounts.legend.planned")} ·{" "}
        <span className="badge status-badge status-confirmed">{STATUS("confirmed").label}</span> {t("w.accounts.legend.confirmed")} ·{" "}
        <span className="badge status-badge status-bank">{STATUS("bank").label}</span> {t("w.accounts.legend.bank")} ·{" "}
        <span className="badge status-badge status-missing">{STATUS("missing").label}</span> {t("w.accounts.legend.missing")}
      </p>

      {bulk && <BulkAssign project={project} onChange={onChange} onClose={() => setBulk(false)} />}
      {taler && (
        <TalerMatch
          planId={planId}
          project={project}
          bookings={unmatched}
          onClose={() => setTaler(false)}
          onApply={(p, n) => {
            onChange(p);
            setTaler(false);
            setNotice(t("w.accounts.assignedNotice", { count: n }));
            window.setTimeout(() => setNotice(null), 4000);
          }}
        />
      )}
      {editAccount && (
        <AccountDialog
          project={project}
          initial={editAccount}
          planId={planId}
          bankEnabled={bank.enabled && !planning}
          bankOwnKey={bank.ownKey}
          link={bank.links.find((l) => l.account === editAccount.id)}
          onDisconnected={bank.reload}
          name={ledger.accounts.find((a) => a.id === editAccount.id)?.name ?? ""}
          onSave={saveAccount}
          onClose={() => setEditAccount(null)}
        />
      )}
      {editBooking && (
        <BookingDialog
          project={project}
          accounts={ledger.accounts}
          initial={editBooking.booking}
          isNew={editBooking.isNew}
          onSave={saveBooking}
          onUndoReturn={undoReturnPair}
          onDelete={deleteBooking}
          onClose={() => setEditBooking(null)}
        />
      )}
    </div>
  );
}

/** Bank status and forecast warning under an account in the list. */
function AccountDetail({ a, link, forecast }: { a: AccountStatus; link?: BankLink; forecast?: Forecast }) {
  const expiresInDays = link ? Math.floor((link.validUntil - Date.now() / 1000) / 86400) : null;
  const parts: { text: string; warn?: boolean }[] = [];
  if (a.iban) parts.push({ text: maskIban(a.iban) });
  if (link) {
    const expired = (expiresInDays ?? 0) < 0;
    parts.push({
      text: expired ? t("w.accounts.detail.expired") : (link.lastError ?? t("w.accounts.detail.bank", { ago: ago(link.lastSync) })),
      warn: expired || !!link.lastError || (expiresInDays ?? 99) <= 14,
    });
  } else if (a.coveredUntil) parts.push({ text: t("w.accounts.detail.statementUntil", { date: fmtDate(a.coveredUntil).slice(0, 6) }) });
  if (forecast?.negativeFrom) parts.push({ text: t("w.accounts.detail.negativeFrom", { date: fmtDate(forecast.negativeFrom).slice(0, 6) }), warn: true });
  return (
    <>
      {parts.map((p, i) => (
        <span key={i} className={p.warn ? "warn-text" : undefined}>
          {" · "}
          {p.text}
        </span>
      ))}
    </>
  );
}

function AccountDialog({
  project,
  initial,
  name,
  planId,
  bankEnabled,
  bankOwnKey,
  link,
  onDisconnected,
  onSave,
  onClose,
}: {
  project: Project;
  initial: Account;
  name: string;
  planId: string;
  bankEnabled: boolean;
  bankOwnKey: boolean;
  link?: BankLink;
  onDisconnected: () => void;
  onSave: (a: Account) => void;
  onClose: () => void;
}) {
  const [a, setA] = useState<Account>({ ...initial, balanceDate: initial.balanceDate ?? todayIso() });
  const set = (patch: Partial<Account>) => setA((x) => ({ ...x, ...patch }));
  const periods = Object.entries(a.statements).sort(([x], [y]) => y.localeCompare(x));
  const main = isMainAccount(project, a.id);
  const isNew = !project.accounts.some((x) => x.id === a.id) && !main;
  const kind = a.kind ?? "giro";
  const list = (v?: string[]) => (v ?? []).join(", ");
  const parse = (s: string) =>
    s
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
  const setKind = (k: AccountKind) =>
    set({
      kind: k,
      // PayPal debits on the Girokonto read "PayPal Europe …": those are top-ups, not spending.
      internalPatterns: k === "paypal" && !(a.internalPatterns ?? []).length ? ["PayPal Europe", "PayPal (Europe)"] : a.internalPatterns,
      fundedBy: k === "paypal" || k === "credit" ? (a.fundedBy ?? accountOwner(project, a.id)) : null,
    });
  return (
    <Sheet
      title={isNew ? t("w.accounts.dialog.new") : name || t("w.accounts.account")}
      submit={t("w.accounts.save")}
      valid
      onClose={onClose}
      onSubmit={() => onSave(a.balance === null ? { ...a, balanceDate: null } : a)}
    >
      <div className="form-row">
        <label className="field">
          <span>{t("w.accounts.dialog.balance")}</span>
          <AmountInput value={a.balance} allowEmpty placeholder={t("w.accounts.dialog.balancePlaceholder")} onChange={(v) => set({ balance: v })} />
        </label>
        <label className="field">
          <span>{t("w.accounts.dialog.balanceDate")}</span>
          <DateInput value={a.balanceDate} onChange={(v) => v && set({ balanceDate: v })} />
        </label>
      </div>
      <p className="muted small">
        {t("w.accounts.dialog.balanceHint")}
      </p>
      {kind === "giro" && (
        <div className="form-row">
          <label className="field">
            <span>{t("w.accounts.dialog.overdraft")}</span>
            <AmountInput value={a.creditLimit ?? null} allowEmpty placeholder={t("w.accounts.dialog.noOverdraft")} onChange={(v) => set({ creditLimit: v != null && v > 0 ? v : null })} />
          </label>
          <span />
        </div>
      )}
      <label className="field">
        <span>{t("w.accounts.dialog.name")}</span>
        <input value={a.name} placeholder={name || t("w.accounts.dialog.namePlaceholder")} onChange={(e) => set({ name: e.target.value })} />
      </label>
      {!main && (
        <div className="form-row">
          <label className="field">
            <span>{t("w.accounts.dialog.kind")}</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as AccountKind)}>
              {ACCOUNT_KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {accountKindLabel(k.value)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t("w.accounts.dialog.owner")}</span>
            <OwnerSelect value={a.owner || JOINT} options={ownerOptions(project)} onChange={(owner) => set({ owner })} />
          </label>
        </div>
      )}
      {(kind === "paypal" || kind === "credit") && (
        <div className="form-row">
          <label className="field">
            <span>{t("w.accounts.dialog.fundedBy")}</span>
            <select value={a.fundedBy ?? ""} onChange={(e) => set({ fundedBy: e.target.value || null })}>
              <option value="">{t("w.accounts.dialog.noAccount")}</option>
              {accountOptions(project)
                .filter((o) => o.value !== a.id)
                .map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
            </select>
          </label>
          {kind === "credit" && (
            <label className="field">
              <span>{t("w.accounts.dialog.settlement")}</span>
              <select value={a.settlementDay ?? 1} onChange={(e) => set({ settlementDay: Number(e.target.value) })}>
                {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d}>
                    {t("w.accounts.dialog.dayOfMonth", { day: d })}
                  </option>
                ))}
              </select>
            </label>
          )}
          {kind === "credit" && (
            <label className="field">
              <span>{t("w.accounts.dialog.creditLimit")}</span>
              <AmountInput value={a.creditLimit ?? null} allowEmpty placeholder={t("w.accounts.dialog.creditLimitPlaceholder")} onChange={(v) => set({ creditLimit: v != null && v > 0 ? v : null })} />
            </label>
          )}
        </div>
      )}
      <div className="form-row">
        <label className="field">
          <span>{t("w.accounts.dialog.bank")}</span>
          <input value={a.bank} placeholder={t("w.accounts.bankPlaceholder")} onChange={(e) => set({ bank: e.target.value })} />
        </label>
        <label className="field">
          <span>IBAN</span>
          <input value={a.iban} placeholder="DE…" autoComplete="off" onChange={(e) => set({ iban: e.target.value.toUpperCase() })} />
        </label>
      </div>
      <p className="muted small">{t("w.accounts.dialog.ibanHint")}</p>
      <details className="small" open={!main && (kind === "paypal" || kind === "credit")}>
        <summary>{t("w.accounts.dialog.internal")}</summary>
        <label className="field">
          <span>{t("w.accounts.dialog.identifiers")}</span>
          <input value={list(a.identifiers)} placeholder={t("w.accounts.dialog.commaSeparated")} onChange={(e) => set({ identifiers: parse(e.target.value) })} />
        </label>
        <label className="field">
          <span>{t("w.accounts.dialog.patterns")}</span>
          <input value={list(a.internalPatterns)} placeholder={t("w.accounts.dialog.patternsPlaceholder")} onChange={(e) => set({ internalPatterns: parse(e.target.value) })} />
        </label>
      </details>
      {main && a.id !== JOINT && (
        <label className="field">
          <span>{t("w.accounts.dialog.nextMonthFrom")}</span>
          <select value={a.nextMonthFrom ?? ""} onChange={(e) => set({ nextMonthFrom: e.target.value ? Number(e.target.value) : null })}>
            <option value="">{t("w.accounts.dialog.never")}</option>
            {[20, 22, 24, 25, 26, 27, 28].map((d) => (
              <option key={d} value={d}>
                {t("w.accounts.dialog.dayOfMonth", { day: d })}
              </option>
            ))}
          </select>
        </label>
      )}
      {bankEnabled && <BankSection planId={planId} account={initial.id} link={link} ownKey={bankOwnKey} onDisconnected={onDisconnected} />}
      {periods.length > 0 && (
        <details className="small">
          <summary>{t("w.accounts.dialog.statements", { count: periods.length })}</summary>
          {periods.map(([from, to]) => (
            <div key={from} className="settled-row">
              <span>
                {fmtDate(from)} – {fmtDate(to)}
              </span>
              <button
                type="button"
                className="icon danger"
                title={t("w.accounts.dialog.removePeriod")}
                onClick={() => {
                  const next = { ...a.statements };
                  delete next[from];
                  set({ statements: next });
                }}
              >
                ✕
              </button>
            </div>
          ))}
        </details>
      )}
      {!main && !isNew && (
        <button
          type="button"
          className="link danger-link"
          onClick={async () => {
            if (link) await disconnectBank(planId, a.id).catch(() => undefined);
            onSave({ ...a, archived: true });
          }}
        >
          {t("w.accounts.dialog.archive")}
        </button>
      )}
    </Sheet>
  );
}

function BookingDialog({
  project,
  accounts,
  initial,
  isNew,
  onSave,
  onUndoReturn,
  onDelete,
  onClose,
}: {
  project: Project;
  accounts: AccountStatus[];
  initial: Booking;
  isNew: boolean;
  onSave: (b: Booking, sender?: { person: string; key: string }, moveToAccount?: boolean, rule?: Rule | null) => void;
  /** "Zuordnung rückgängig" of a returned debit / return booking. */
  onUndoReturn: (b: Booking) => void;
  onDelete: (b: Booking) => void;
  onClose: () => void;
}) {
  const [b, setB] = useState(initial);
  const [out, setOut] = useState(initial.amount <= 0);
  const [abs, setAbs] = useState<number | null>(initial.amount ? Math.abs(initial.amount) : null);
  const set = (patch: Partial<Booking>) => setB((x) => ({ ...x, ...patch }));
  const valid = !!abs && abs > 0 && !!b.date;
  // Returned debit (Rücklastschrift) or its return booking: no assignment, only undo.
  const pair = isNew ? null : returnPair(project, initial.id);
  // Incoming money on the joint account: which person's transfer is it?
  const transferable = b.account === JOINT && !out && !pair;
  const fromMatched = initial.matched?.startsWith("transfer:") ? initial.matched.split(":")[1] : initial.matched === "none" ? "none" : "";
  const [from, setFrom] = useState(fromMatched);
  // Receipts: of the plan entry the booking belongs to, or matching one-off costs with a receipt.
  const paperless = usePaperless();
  const [viewing, setViewing] = useState<{ id: string; title: string } | null>(null);
  const [m, rest] = (b.matched ?? "").split(/:(.*)/s);
  const linkedEntity = rest ? rest.replace(/:[^:]*$/, "") : "";
  const linked =
    m === "cost" ? project.costs.find((e) => e.id === linkedEntity) : m === "income" ? project.incomes.find((e) => e.id === linkedEntity) : m === "debt" ? project.debts.find((d) => d.id === linkedEntity) : undefined;
  const docs = Object.entries(linked?.documents ?? {});
  const amountNow = abs ?? 0;
  const receiptCandidates =
    out && (!b.matched || b.matched === "none") && amountNow > 0
      ? project.costs.filter(
          (c) =>
            c.interval === "once" &&
            Object.keys(c.documents ?? {}).length > 0 &&
            Math.abs(c.amount - amountNow) <= Math.max(amountNow * 0.01, 0.05) &&
            Math.abs(Date.parse(c.startDate) - Date.parse(b.date)) <= 5 * 86_400_000 &&
            !project.bookings.some((x) => x.id !== b.id && x.matched?.startsWith(`cost:${c.id}:`)),
        )
      : [];
  const categories = [...new Set([...project.costs.map((c) => c.category), ...project.budgets.map((x) => x.category)].map((c) => c.trim()).filter(Boolean))].sort();
  // Which planned payment this booking is: fitting ones first, then everything ±45 days, by date.
  const planOptions = useMemo(() => {
    const amount = (out ? -1 : 1) * (abs ?? 0);
    return planOptionsFor(project, { date: b.date, amount, payee: b.payee, purpose: b.purpose });
    // The amount is committed on blur; recompute with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, b.date, b.payee, b.purpose, out, abs]);
  const planKey = (e: Expected) => `${e.kind}:${e.entity}:${e.due}`;
  const ownerName = (id: string) => accountLabel(project, id);
  const takenBy = (k: string) => project.bookings.find((x) => x.id !== b.id && x.matched === k);
  const planOption = (e: Expected) => (
    <option key={planKey(e)} value={planKey(e)}>
      {fmtDate(e.date)} · {e.name} · {money(e.amount)} · {ownerName(e.account)}
      {takenBy(planKey(e)) ? ` ${t("w.accounts.booking.takenParen")}` : ""}
    </option>
  );
  const matchedPlan = b.matched && /^(cost|income|debt):/.test(b.matched) ? b.matched : b.matched === "none" ? "none" : "";
  // The chosen plan entry belongs to another account than this booking.
  const [move, setMove] = useState(false);
  // "Künftig immer so zuordnen" (only when it would add a new rule).
  const [always, setAlways] = useState(false);
  // Collective debit: one booking for several planned payments.
  const [split, setSplit] = useState<string[] | null>(() => ((initial.also?.length ?? 0) > 0 && !isReturnPair(initial.matched) ? [initial.matched!, ...initial.also!] : null));
  const allOptions = [...planOptions.fitting, ...planOptions.other];
  const splitSum = (split ?? []).reduce((a, k) => a + (allOptions.find((e) => planKey(e) === k)?.amount ?? 0), 0);
  const proposedRule = useMemo(() => (matchedPlan ? ruleFor({ ...b, matched: matchedPlan }) : null), [b, matchedPlan]);
  const canRule = !pair && !!proposedRule && !hasRule(project, proposedRule) && !(transferable && from && from !== "none");
  const planEntryOwner = (() => {
    const m = /^(cost|income|debt):(.+):[^:]+$/.exec(matchedPlan);
    if (!m || m[2].startsWith("fuel:")) return null;
    const entry = m[1] === "cost" ? project.costs.find((e) => e.id === m[2]) : m[1] === "income" ? project.incomes.find((e) => e.id === m[2]) : project.debts.find((d) => d.id === m[2]);
    if (!entry) return null;
    // The account the entry is booked on (its own account or the owner's main account).
    return accountOf(project, entry.owner, entry.account);
  })();
  const submit = () => {
    const next: Booking = { ...b, amount: (out ? -1 : 1) * (abs ?? 0) };
    if (split) {
      return onSave({ ...next, matched: split[0] ?? null, also: split.slice(1) });
    }
    if (transferable && from !== fromMatched) {
      if (from === "none") next.matched = "none";
      else if (from) next.matched = `transfer:${from}:${transferMonth(project, from, next.date)}`;
      else next.matched = null;
      if (from && from !== "none") return onSave(next, { person: from, key: senderKey(next) });
    }
    onSave(next, undefined, move && planEntryOwner !== null && planEntryOwner !== next.account, always && canRule ? ruleFor(next) : null);
  };
  return (
    <Sheet title={isNew ? t("w.accounts.booking.new") : t("w.accounts.booking.title")} submit={t("w.accounts.save")} valid={valid} onClose={onClose} onSubmit={submit}>
      <div className="chips">
        <button type="button" className={`chip ${out ? "active" : ""}`} onClick={() => setOut(true)}>
          {t("w.accounts.booking.out")}
        </button>
        <button type="button" className={`chip ${!out ? "active" : ""}`} onClick={() => setOut(false)}>
          {t("w.accounts.booking.in")}
        </button>
      </div>
      <div className="form-row">
        <label className="field">
          <span>{t("w.accounts.booking.amount")}</span>
          <AmountInput value={abs} allowEmpty onChange={setAbs} />
        </label>
        <label className="field">
          <span>{t("w.accounts.booking.date")}</span>
          <DateInput value={b.date} onChange={(v) => v && set({ date: v })} />
        </label>
      </div>
      <label className="field">
        <span>{t("w.accounts.account")}</span>
        <select value={b.account} onChange={(e) => set({ account: e.target.value })}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>{out ? t("w.accounts.booking.payee") : t("w.accounts.booking.from")}</span>
        <input autoFocus={isNew} value={b.payee} onChange={(e) => set({ payee: e.target.value })} />
      </label>
      <label className="field">
        <span>{t("w.accounts.booking.purpose")}</span>
        <input value={b.purpose} onChange={(e) => set({ purpose: e.target.value })} />
      </label>
      {pair && (
        <div className="field">
          <span>
            <span className="badge bad">{t("w.accounts.return.badge")}</span>{" "}
            {pair.role === "returned"
              ? pair.ret
                ? t("w.accounts.return.wasReturnedOn", { date: fmtDate(pair.ret.date) })
                : t("w.accounts.return.wasReturned")
              : pair.role === "return" && pair.original
                ? t("w.accounts.return.returnsOf", { date: fmtDate(pair.original.date) })
                : t("w.accounts.return.returnsBooking")}
          </span>
          <p className="small">
            {pair.names.length ? t("w.accounts.return.namesOpen", { names: pair.names.join(", ") }) : t("w.accounts.return.paymentOpen")}{" "}
            {t("w.accounts.return.balanceUnchanged")}
          </p>
          <div className="row-buttons">
            <button type="button" className="small" onClick={() => onUndoReturn(initial)}>
              {t("w.accounts.return.undo")}
            </button>
          </div>
        </div>
      )}
      {split && (
        <div className="field split-box">
          <span>{t("w.accounts.split.title")}</span>
          <div className="row-buttons">
            <button
              type="button"
              className="small"
              onClick={() => {
                const s = suggestSplit(project, { ...b, amount: (out ? -1 : 1) * (abs ?? 0), also: [] });
                setSplit(s.length ? s.map(planKey) : []);
              }}
            >
              {t("w.accounts.split.suggest")}
            </button>
            <button type="button" className="link small" onClick={() => setSplit(null)}>
              {t("w.accounts.split.single")}
            </button>
          </div>
          <ul className="split-list">
            {allOptions.map((e) => (
              <li key={planKey(e)}>
                <label className="inline-check small">
                  <input
                    type="checkbox"
                    checked={split.includes(planKey(e))}
                    onChange={(ev) => setSplit(ev.target.checked ? [...split, planKey(e)] : split.filter((k) => k !== planKey(e)))}
                  />{" "}
                  {fmtDate(e.date)} · {e.name} · {money(e.amount)}
                  {takenBy(planKey(e)) ? ` ${t("w.accounts.booking.takenParen")}` : ""}
                </label>
              </li>
            ))}
          </ul>
          <span className={`small ${Math.abs(splitSum - (abs ?? 0)) < 0.01 ? "" : "warn-text"}`}>
            {t("w.accounts.split.sum", { sum: money(splitSum), total: money(abs ?? 0) })}
          </span>
        </div>
      )}
      {!split && !pair && !(transferable && from && from !== "none") && (
        <div className="assign-options" role="radiogroup" aria-label={t("w.accounts.booking.belongsTo")}>
          <span className="eyebrow">{t("w.accounts.booking.belongsTo")}</span>
          {((abs ?? 0) > 0 ? planOptions.fitting.slice(0, 3) : []).map((e) => {
            const k = planKey(e);
            return (
              <button key={k} type="button" role="radio" aria-checked={matchedPlan === k} className={`assign-option ${matchedPlan === k ? "on" : ""}`} onClick={() => set({ matched: k })}>
                <span className="radio-dot" />
                <span className="grow">
                  <strong>{e.name || t("w.accounts.booking.unnamed")}</strong>
                  <span className="muted small">
                    {fmtDate(e.date)} · {money(e.amount)} · {ownerName(e.account)}
                    {" · "}
                    {takenBy(k) ? t("w.accounts.booking.taken") : t("w.accounts.booking.fits")}
                  </span>
                </span>
              </button>
            );
          })}
          <button type="button" role="radio" aria-checked={matchedPlan === "none"} className={`assign-option ${matchedPlan === "none" ? "on" : ""}`} onClick={() => set({ matched: "none" })}>
            <span className="radio-dot" />
            <span className="grow">
              <strong>{t("w.accounts.booking.nothing")}</strong>
            </span>
          </button>
        </div>
      )}
      {!split && !pair && !(transferable && from && from !== "none") && (
        <label className="field">
          <span>{t("w.accounts.booking.otherPayment")}</span>
          <select value={matchedPlan} onChange={(e) => set({ matched: e.target.value || null })}>
            <option value="">{t("w.accounts.booking.unassigned")}</option>
            <option value="none">{t("w.accounts.assign.nothing")}</option>
            {/* Keep a current match selectable even if it lies outside the ±45 days. */}
            {matchedPlan && matchedPlan !== "none" && ![...planOptions.fitting, ...planOptions.other].some((e) => planKey(e) === matchedPlan) && (
              <option value={matchedPlan}>{t("w.accounts.booking.current")}</option>
            )}
            {planOptions.fitting.length > 0 && <optgroup label={t("w.accounts.booking.fitting")}>{planOptions.fitting.map(planOption)}</optgroup>}
            {planOptions.other.length > 0 && <optgroup label={t("w.accounts.booking.moreDays")}>{planOptions.other.map(planOption)}</optgroup>}
          </select>
          {out && (
            <button type="button" className="link small" onClick={() => setSplit(matchedPlan && matchedPlan !== "none" ? [matchedPlan] : [])}>
              {t("w.accounts.split.open")}
            </button>
          )}
        </label>
      )}
      {canRule && !split && (
        <label className="inline-check small">
          <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />{" "}
          {proposedRule!.iban ? t("w.accounts.alwaysIban") : t("w.accounts.alwaysPayee", { payee: proposedRule!.payee })}
        </label>
      )}
      {planEntryOwner !== null && planEntryOwner !== b.account && (
        <label className="inline-check small">
          <input type="checkbox" checked={move} onChange={(e) => setMove(e.target.checked)} />{" "}
          {t("w.accounts.booking.move", { planned: ownerName(planEntryOwner), account: ownerName(b.account) })}
        </label>
      )}
      {transferable && (
        <label className="field">
          <span>{t("w.accounts.booking.transferFrom")}</span>
          <select value={from} onChange={(e) => setFrom(e.target.value)}>
            <option value="">{t("w.accounts.booking.autoDetect")}</option>
            {project.persons.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="none">{t("w.accounts.booking.noTransfer")}</option>
          </select>
        </label>
      )}
      {out && (
        <label className="field">
          <span>{t("w.accounts.booking.category")}</span>
          <input list="booking-categories" value={b.category ?? ""} placeholder={t("w.accounts.booking.categoryPlaceholder")} onChange={(e) => set({ category: e.target.value })} />
          <datalist id="booking-categories">
            {[...categories, "Umbuchung"].map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
      )}
      {paperless && docs.length > 0 && (
        <div className="field">
          <span>{t("w.accounts.booking.receipts", { count: docs.length, name: linked?.name ?? "" })}</span>
          <div className="doc-list">
            {docs.map(([id, d]) => (
              <button type="button" key={id} className="doc-item" title={d.title} onClick={() => setViewing({ id, title: d.title })}>
                <Thumb planId={paperless.planId} id={id} />
              </button>
            ))}
          </div>
        </div>
      )}
      {paperless && receiptCandidates.length > 0 && (
        <div className="field">
          <span>{t("w.accounts.booking.receiptFound")}</span>
          {receiptCandidates.map((c) => (
            <div key={c.id} className="recurring-row">
              <Thumb planId={paperless.planId} id={Object.keys(c.documents ?? {})[0]} />
              <span className="small">
                {c.name} · {fmtDate(c.startDate)} · {money(c.amount)}
              </span>
              <span />
              <button type="button" className="small" onClick={() => set({ matched: `cost:${c.id}:${c.startDate}` })}>
                {t("w.accounts.booking.link")}
              </button>
            </div>
          ))}
        </div>
      )}
      {viewing && paperless && (
        <Viewer planId={paperless.planId} config={paperless.config} id={viewing.id} title={viewing.title} onClose={() => setViewing(null)} />
      )}
      {out && (
        <label className="field">
          <span>{t("w.accounts.booking.tax")}</span>
          <select value={b.tax ?? "?"} onChange={(e) => set({ tax: e.target.value === "?" ? null : e.target.value })}>
            <option value="?">{t("w.accounts.booking.taxUnchecked")}</option>
            <option value="">{t("w.accounts.booking.taxNone")}</option>
            {TAX.map((x) => (
              <option key={x.value} value={x.value}>
                {t(`w.accounts.tax.${x.key}`)}
              </option>
            ))}
            {b.tax && !TAX.some((x) => x.value === b.tax) && <option value={b.tax}>{b.tax}</option>}
          </select>
        </label>
      )}
      {transferable && from && from !== "none" && from !== fromMatched && (
        <p className="muted small">{t("w.accounts.booking.senderNote")}</p>
      )}
      {(() => {
        const day = accounts.find((a) => a.id === b.account)?.balanceDate;
        return day && b.date <= day ? (
          <p className="muted small">{t("w.accounts.booking.beforeBalance", { date: fmtDate(day) })}</p>
        ) : null;
      })()}
      {b.source !== "manual" && (
        <p className="muted small">
          {b.source === "csv" ? t("w.accounts.booking.fromCsv") : t("w.accounts.booking.fromBank")}
          {b.matched && !pair && ` ${t("w.accounts.booking.matched")}`}
        </p>
      )}
      {!isNew && (
        <button type="button" className="danger link" onClick={() => onDelete(b)}>
          {t("w.accounts.booking.delete")}
        </button>
      )}
    </Sheet>
  );
}

/** Connect the account with the bank (consent at the bank, ~6 months) or end the connection. */
function BankSection({
  planId,
  account,
  link,
  ownKey,
  onDisconnected,
}: {
  planId: string;
  account: string;
  link?: BankLink;
  ownKey: boolean;
  onDisconnected: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const [country, setCountry] = useState("DE");
  const [banks, setBanks] = useState<Aspsp[] | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!picking) return;
    setBanks(null);
    aspsps(country)
      .then(setBanks)
      .catch((e) => setError(String(e instanceof Error ? e.message : e)));
  }, [picking, country]);
  const connect = async (b: Aspsp) => {
    setBusy(true);
    setError(null);
    try {
      await connectBank(planId, account, b);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async () => {
    if (!(await confirmDialog(t("w.accounts.bank.confirmDisconnect")))) return;
    await disconnectBank(planId, account).catch(() => undefined);
    onDisconnected();
  };
  const q = query.trim().toLowerCase();
  const shown = (banks ?? []).filter((b) => !q || b.name.toLowerCase().includes(q)).slice(0, 40);
  return (
    <section className="bank-section">
      <h4 className="form-h">{t("w.accounts.bank.title")}</h4>
      {link && !picking ? (
        <>
          <p className="small">
            <strong>{link.aspspName}</strong> {link.iban && `· ${maskIban(link.iban)}`}
            <br />
            <span className="muted">
              {t("w.accounts.bank.status", { ago: ago(link.lastSync), date: new Date(link.validUntil * 1000).toLocaleDateString(formatLocale()) })}
            </span>
            {link.lastError && (
              <>
                <br />
                <span className="warn-text">{link.lastError}</span>
              </>
            )}
          </p>
          <div className="actions">
            <button type="button" disabled={!ownKey} title={ownKey ? undefined : t("w.accounts.bank.needKey")} onClick={() => setPicking(true)}>
              {t("w.accounts.bank.reconnect")}
            </button>
            <button type="button" className="danger" onClick={disconnect}>
              {t("w.accounts.bank.disconnect")}
            </button>
          </div>
        </>
      ) : !picking && !ownKey ? (
        <p className="muted small">
          {t("w.accounts.bank.noKey")} <strong>{t("w.accounts.bank.noKeyPath")}</strong> –{" "}
          <a href={BANK_GUIDE} target="_blank" rel="noreferrer">
            {t("w.accounts.bank.guide")}
          </a>
          . {t("w.accounts.bank.noKeyAlt")}
        </p>
      ) : !picking ? (
        <>
          <p className="muted small">
            {t("w.accounts.bank.intro")}
          </p>
          <button type="button" className="primary" onClick={() => setPicking(true)}>
            {t("w.accounts.bank.connect")}
          </button>
        </>
      ) : (
        <>
          <div className="form-row">
            <label className="field">
              <span>{t("w.accounts.bank.country")}</span>
              <select value={country} onChange={(e) => setCountry(e.target.value)}>
                {COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label()}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t("w.accounts.bank.search")}</span>
              <input value={query} placeholder={t("w.accounts.bankPlaceholder")} onChange={(e) => setQuery(e.target.value)} />
            </label>
          </div>
          {banks === null && !error && <p className="muted small">{t("w.accounts.bank.loading")}</p>}
          <div className="bank-list">
            {shown.map((b) => (
              <button type="button" key={`${b.country}:${b.name}`} className="bank-item" disabled={busy} onClick={() => connect(b)}>
                <span>{b.name}</span>
              </button>
            ))}
            {banks && shown.length === 0 && <p className="muted small">{t("w.accounts.bank.none")}</p>}
          </div>
          <button type="button" className="link small" onClick={() => setPicking(false)}>
            {t("w.accounts.cancel")}
          </button>
        </>
      )}
      {error && <p className="error small">{error}</p>}
    </section>
  );
}
