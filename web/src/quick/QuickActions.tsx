// The + button: a menu of quick actions; on some tabs it starts the matching action
// directly (long press = menu there, elsewhere long press = last used action).
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ExpenseDialog } from "../components/Expenses";
import { AmountInput, DateInput } from "../components/Fields";
import { Mascot } from "../components/Mascot";
import { QuickAdd, type QuickAction, type QuickAddPrefill } from "../components/QuickAdd";
import { Sheet } from "../components/SavingsList";
import { usePaperless } from "../paperless";
import type { Entry, Expense, Project, Summary } from "../types";
import { addMonths, currentMonth, money, monthsLong, newId, todayIso } from "../util";
import { t } from "../i18n";
import { compute } from "../core";
import { FuelUpDialog, newFuelUp } from "../fuel/FuelUpDialog";
import { receiptPrefill, sendReceipt } from "./receipt";

// Texts: w.entries.quickActions.<action>.label / .hint
const LABELS: Record<QuickAction, { icon: string; tone: string }> = {
  ausgabe: { tone: "accent", icon: "M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6M10 21h.01M18 21h.01" },
  tanken: { tone: "warn", icon: "M4 20V5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v15M3 20h11M6 8h5M13 10h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V8l-3-3" },
  auslage: { tone: "accent", icon: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9" },
  einnahme: { tone: "pos", icon: "M12 19V5m0 0-6 6m6-6 6 6" },
  sparen: { tone: "pos", icon: "M5 11a7 6 0 0 1 13-2h2v4h-2a7 6 0 0 1-3 3v3h-3v-2H9v2H6v-3.5A6 6 0 0 1 5 11zM15 8V6" },
  ueberweisung: { tone: "warn", icon: "M4 12h14M12 5l7 7-7 7" },
  beleg: { tone: "accent", icon: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z" },
  kontoauszug: { tone: "accent", icon: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6" },
};

const actionLabel = (a: QuickAction) => t(`w.entries.quickActions.${a}.label`);
const actionHint = (a: QuickAction) => t(`w.entries.quickActions.${a}.hint`);

/** Tabs where a tap starts the matching action directly. */
const TAB_ACTION: Record<string, QuickAction> = { costs: "ausgabe", incomes: "einnahme", savings: "sparen", expenses: "auslage", fuel: "tanken" };
const LAST_KEY = "finanzbear.quick.last";
const LONG_PRESS_MS = 450;

type Open = { action: QuickAction; prefill?: QuickAddPrefill } | null;

export function QuickActions({
  project,
  summary,
  me,
  tab,
  initial,
  onUsed,
  onChange,
  onImport,
  onToast,
}: {
  project: Project;
  summary: Summary | null;
  /** Person of the logged-in user (null = not mapped). */
  me: string | null;
  tab: string;
  /** From a shortcut link (`?add=…`). */
  initial: Open;
  /** The shortcut link was used (its URL parameters can go). */
  onUsed: () => void;
  onChange: (p: Project) => void;
  onImport: () => void;
  onToast: (msg: string) => void;
}) {
  const [menu, setMenu] = useState(false);
  const [open, setOpenState] = useState<Open>(initial);
  const [reading, setReading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const press = useRef<{ timer: number; long: boolean } | null>(null);
  const paperless = usePaperless();
  const canReceipt = !!paperless && (paperless.config.extract || paperless.config.enabled);

  const last = (): QuickAction => {
    try {
      const v = localStorage.getItem(LAST_KEY) as QuickAction | null;
      return v && v in LABELS ? v : "ausgabe";
    } catch {
      return "ausgabe";
    }
  };
  const start = (action: QuickAction, prefill?: QuickAddPrefill) => {
    setMenu(false);
    onUsed();
    try {
      localStorage.setItem(LAST_KEY, action);
    } catch {
      /* ignore */
    }
    if (action === "kontoauszug") return onImport();
    if (action === "beleg") return fileRef.current?.click();
    setOpenState({ action, prefill });
  };
  useEffect(() => {
    if (initial?.action === "beleg" || initial?.action === "kontoauszug") start(initial.action);
    // Only on start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const direct = TAB_ACTION[tab];
  const onPointerDown = () => {
    press.current = {
      long: false,
      timer: window.setTimeout(() => {
        if (press.current) press.current.long = true;
        if (direct) setMenu(true);
        else start(last());
      }, LONG_PRESS_MS),
    };
  };
  const onPointerUp = () => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    window.clearTimeout(p.timer);
    if (p.long) return;
    if (direct) start(direct);
    else setMenu((m) => !m);
  };
  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };

  const onFile = async (file: File) => {
    if (!paperless) return;
    setReading(true);
    try {
      const cats = [...new Set(project.costs.map((c) => c.category.trim()).filter(Boolean))];
      const r = await sendReceipt(paperless.planId, file, cats);
      setOpenState({ action: "ausgabe", prefill: receiptPrefill(r) });
    } catch (e) {
      onToast(t("w.entries.quickActions.receiptError", { error: String((e as Error).message ?? e) }));
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const close = () => {
    onUsed();
    setOpenState(null);
  };
  const addEntry = (kind: "costs" | "incomes") => (e: Entry) => {
    onChange({ ...project, [kind]: [...project[kind], e] });
    close();
    onToast(t("w.entries.quickActions.recorded", { name: e.name, amount: money(e.amount) }));
  };
  const actions = (Object.keys(LABELS) as QuickAction[]).filter((a) => (a !== "beleg" || canReceipt) && (a !== "tanken" || project.fuelCards.length > 0));

  return (
    <>
      <input ref={fileRef} type="file" accept="image/*,application/pdf" capture="environment" hidden onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      {!open && !reading && (
        <button
          className={`fab ${menu ? "fab-open" : ""}`}
          data-tour="quick-add"
          title={direct ? t("w.entries.quickActions.fabDirect", { label: actionLabel(direct) }) : t("w.entries.quickActions.fabMenu")}
          aria-label={t("w.entries.quickActions.fab")}
          aria-expanded={menu}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerLeave={cancelPress}
          onContextMenu={(e) => e.preventDefault()}
        >
          +
        </button>
      )}
      {menu &&
        createPortal(
          <div className="fab-backdrop" onMouseDown={() => setMenu(false)}>
            <div className="fab-menu" role="menu" onMouseDown={(e) => e.stopPropagation()}>
              {actions.map((a) => (
                <button key={a} role="menuitem" className="fab-item" onClick={() => start(a)}>
                  <span className={`tone-tile tone-${LABELS[a].tone}`} aria-hidden="true">
                    <svg viewBox="0 0 24 24">
                      <path d={LABELS[a].icon} />
                    </svg>
                  </span>
                  <span className="fab-text">
                    <strong>{actionLabel(a)}</strong>
                    <span className="muted small">{actionHint(a)}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}
      {reading &&
        createPortal(
          <div className="modal-backdrop">
            <div className="modal small-modal reading">
              <Mascot pose="think" size={120} />
              <p>
                <strong>{t("w.entries.quickActions.reading")}</strong>
              </p>
              <p className="muted small">{t("w.entries.quickActions.readingSub")}</p>
            </div>
          </div>,
          document.body,
        )}

      {open?.action === "ausgabe" && (
        <QuickAdd project={project} summary={summary} defaultOwner={me} prefill={open.prefill ?? {}} onClose={close} onAdd={addEntry("costs")} />
      )}
      {open?.action === "einnahme" && (
        <QuickAdd project={project} summary={summary} defaultOwner={me} prefill={open.prefill ?? {}} kind="income" onClose={close} onAdd={addEntry("incomes")} />
      )}
      {open?.action === "auslage" &&
        (project.persons.length < 2 ? (
          <Sheet title={t("w.entries.expenses.add")} submit="OK" valid onClose={close} onSubmit={close}>
            <p>{t("w.entries.quickActions.needTwo")}</p>
          </Sheet>
        ) : (
          <ExpenseDialog
            project={project}
            isNew
            initial={newExpense(project, me, open.prefill?.amount)}
            onClose={close}
            onSave={(e: Expense) => {
              onChange({ ...project, expenses: [...project.expenses, e] });
              close();
              onToast(t("w.entries.quickActions.expenseRecorded", { amount: money(e.amount) }));
            }}
          />
        ))}
      {open?.action === "tanken" &&
        (project.fuelCards.length === 0 ? (
          <Sheet title={actionLabel("tanken")} submit="OK" valid onClose={close} onSubmit={close}>
            <p>{t("w.entries.quickActions.noFuelCard")}</p>
          </Sheet>
        ) : (
          <FuelUpDialog
            project={project}
            isNew
            initial={{ ...newFuelUp(project), amount: open.prefill?.amount ?? null }}
            onClose={close}
            onSave={(f) => {
              onChange({ ...project, fuelUps: [...project.fuelUps, f] });
              close();
              onToast(f.amount ? t("w.entries.quickActions.fuelRecordedAmount", { amount: money(f.amount) }) : t("w.entries.quickActions.fuelRecorded"));
            }}
          />
        ))}
      {open?.action === "sparen" && (
        <SavingSheet
          project={project}
          me={me}
          amount={open.prefill?.amount}
          onClose={close}
          onSave={(p, msg) => {
            onChange(p);
            close();
            onToast(msg);
          }}
        />
      )}
      {open?.action === "ueberweisung" && (
        <TransferSheet
          project={project}
          summary={summary}
          me={me}
          onClose={close}
          onSave={(p, msg) => {
            onChange(p);
            close();
            onToast(msg);
          }}
        />
      )}
    </>
  );
}

function newExpense(project: Project, me: string | null, amount?: number): Expense {
  return {
    id: newId(),
    date: todayIso(),
    amount: amount ?? 0,
    paidBy: me ?? project.persons[0]?.id ?? "",
    description: "",
    split: "income",
    shares: {},
    settledOn: null,
  };
}

function SavingSheet({
  project,
  me,
  amount: initialAmount,
  onSave,
  onClose,
}: {
  project: Project;
  me: string | null;
  amount?: number;
  onSave: (p: Project, msg: string) => void;
  onClose: () => void;
}) {
  // Own accounts first, then joint, then the others.
  const accounts = [...project.savings].sort((a, b) => Number(b.owner === me) - Number(a.owner === me));
  const [account, setAccount] = useState(accounts[0]?.id ?? "");
  const [sign, setSign] = useState<1 | -1>(1);
  const [amount, setAmount] = useState(initialAmount ?? 0);
  const [date, setDate] = useState(todayIso());
  const [note, setNote] = useState("");
  if (accounts.length === 0)
    return (
      <Sheet title={actionLabel("sparen")} submit="OK" valid onClose={onClose} onSubmit={onClose}>
        <p>{t("w.entries.quickActions.noSavings")}</p>
      </Sheet>
    );
  const acc = project.savings.find((s) => s.id === account)!;
  return (
    <Sheet
      title={sign > 0 ? t("w.entries.quickActions.deposit") : t("w.entries.quickActions.withdrawal")}
      submit={sign > 0 ? t("w.entries.quickActions.doDeposit") : t("w.entries.quickActions.doWithdraw")}
      valid={amount > 0 && !!acc}
      onClose={onClose}
      onSubmit={() => {
        const tx = { date, amount: sign * amount, note: note.trim() };
        const savings = project.savings.map((s) => (s.id === account ? { ...s, transactions: { ...s.transactions, [newId()]: tx } } : s));
        onSave({ ...project, savings }, t(sign > 0 ? "w.entries.quickActions.bookedTo" : "w.entries.quickActions.bookedFrom", { amount: money(amount), name: acc.name }));
      }}
    >
      <div className="segmented">
        <button type="button" className={sign > 0 ? "active" : ""} onClick={() => setSign(1)}>
          {t("w.entries.quickActions.deposit")}
        </button>
        <button type="button" className={sign < 0 ? "active" : ""} onClick={() => setSign(-1)}>
          {t("w.entries.quickActions.withdrawal")}
        </button>
      </div>
      <label className="field">
        <span>{t("w.entries.quickActions.account")}</span>
        <select value={account} onChange={(e) => setAccount(e.target.value)}>
          {accounts.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({ownerLabel(project, s.owner)})
            </option>
          ))}
        </select>
      </label>
      <div className="form-row">
        <label className="field">
          <span>{t("w.entries.table.colAmount")}</span>
          <AmountInput value={amount} onChange={(v) => setAmount(v ?? 0)} />
        </label>
        <label className="field">
          <span>{t("w.entries.dialog.date")}</span>
          <DateInput value={date} onChange={(v) => v && setDate(v)} />
        </label>
      </div>
      <label className="field">
        <span>{t("w.entries.table.colNote")}</span>
        <input value={note} placeholder={sign > 0 ? t("w.entries.table.phOnceIncome") : t("w.entries.quickActions.phRepair")} onChange={(e) => setNote(e.target.value)} />
      </label>
    </Sheet>
  );
}

const ownerLabel = (project: Project, owner: string) => project.persons.find((p) => p.id === owner)?.name ?? t("w.entries.home.joint");

function TransferSheet({
  project,
  summary,
  me,
  onSave,
  onClose,
}: {
  project: Project;
  summary: Summary | null;
  me: string | null;
  onSave: (p: Project, msg: string) => void;
  onClose: () => void;
}) {
  // The calendar month by default – the Stichmonat is a per-device view setting and
  // may point elsewhere (an entry would land in the wrong month).
  const [month, setMonth] = useState(currentMonth());
  const [person, setPerson] = useState(me ?? project.persons[0]?.id ?? "");
  const [due, setDue] = useState<number>(0);
  useEffect(() => {
    let alive = true;
    const fromSummary = month === project.referenceMonth ? summary?.persons.find((p) => p.id === person)?.transferDue : undefined;
    if (fromSummary !== undefined) setDue(fromSummary);
    else
      compute({ ...project, referenceMonth: month }).then((s) => alive && setDue(s.persons.find((p) => p.id === person)?.transferDue ?? 0));
    return () => {
      alive = false;
    };
    // Recompute only for another month or person.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, person]);
  const [amount, setAmount] = useState<number | null>(null);
  const [date, setDate] = useState(todayIso());
  const value = amount ?? due;
  const label = (m: string) => `${monthsLong()[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
  const monthName = label(month);
  const months = [-1, 0, 1].map((d) => addMonths(`${currentMonth()}-01`, d).slice(0, 7));
  if (!months.includes(project.referenceMonth)) months.push(project.referenceMonth);
  const already = project.transfers.find((x) => x.id === `${month}:${person}`);
  return (
    <Sheet
      title={actionLabel("ueberweisung")}
      submit={t("w.entries.quickActions.enter")}
      valid={value > 0 && !!person}
      onClose={onClose}
      onSubmit={() => {
        const tr = { id: `${month}:${person}`, month, person, amount: value, date, note: "", auto: false };
        onSave({ ...project, transfers: [...project.transfers.filter((x) => x.id !== tr.id), tr] }, t("w.entries.quickActions.transferEntered", { month: monthName, amount: money(value) }));
      }}
    >
      <label className="field">
        <span>{t("w.entries.quickActions.forMonth")}</span>
        <select value={month} onChange={(e) => setMonth(e.target.value)}>
          {months.sort().map((m) => (
            <option key={m} value={m}>
              {label(m)}
              {m === currentMonth() ? ` ${t("w.entries.quickActions.current")}` : ""}
            </option>
          ))}
        </select>
      </label>
      <p className="muted small">
        {t("w.entries.quickActions.toJointFor")} <strong>{monthName}</strong>. {t("w.entries.quickActions.due", { amount: money(due) })}
        {already && ` ${t("w.entries.quickActions.alreadyEntered", { amount: money(already.amount) })}`}
        {month !== project.referenceMonth && ` ${t("w.entries.quickActions.viewHint", { month: label(project.referenceMonth) })}`}
      </p>
      <label className="field">
        <span>{t("w.entries.quick.who")}</span>
        <select value={person} onChange={(e) => setPerson(e.target.value)}>
          {project.persons.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <div className="form-row">
        <label className="field">
          <span>{t("w.entries.table.colAmount")}</span>
          <AmountInput value={value} onChange={(v) => setAmount(v ?? 0)} />
        </label>
        <label className="field">
          <span>{t("w.entries.dialog.date")}</span>
          <DateInput value={date} onChange={(v) => v && setDate(v)} />
        </label>
      </div>
    </Sheet>
  );
}
