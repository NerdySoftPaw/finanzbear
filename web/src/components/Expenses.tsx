import { useState } from "react";
import { confirmDialog } from "../platform";
import type { Expense, Project, Split, Summary } from "../types";
import { fmtDate, money, newId, todayIso } from "../util";
import { Documents, DocCount } from "./Documents";
import { AmountInput, DateInput } from "./Fields";
import { Mascot } from "./Mascot";
import { Sheet } from "./SavingsList";

const SPLITS: { value: Split; label: string }[] = [
  { value: "income", label: "nach Einkommen" },
  { value: "equal", label: "zu gleichen Teilen" },
  { value: "custom", label: "individuell (%)" },
];

const splitLabel = (s: Split) => SPLITS.find((x) => x.value === s)?.label ?? s;

/** Who owes whom: one line per transfer, or "alles ausgeglichen". */
export function LedgerBalance({ summary, onSettle }: { summary: Summary; onSettle?: () => void }) {
  const l = summary.ledger;
  if (l.openCount === 0)
    return (
      <div className="mascot-row">
        <Mascot pose="celebrate" size={64} />
        <p className="muted">Alles ausgeglichen – keine offenen Auslagen.</p>
      </div>
    );
  return (
    <div className="ledger-balance">
      {l.transfers.length === 0 ? (
        <p>Die offenen Auslagen gleichen sich bereits aus.</p>
      ) : (
        l.transfers.map((t) => (
          <p key={`${t.from}-${t.to}`} className="ledger-line">
            <strong>{t.fromName}</strong> schuldet <strong>{t.toName}</strong> <strong className="mono">{money(t.amount)}</strong>
          </p>
        ))
      )}
      <p className="muted small">
        {l.openCount} offene Auslage{l.openCount === 1 ? "" : "n"} · zusammen {money(l.openTotal)}
      </p>
      {onSettle && (
        <button className="primary" onClick={onSettle}>
          Ausgeglichen ✓
        </button>
      )}
    </div>
  );
}

export function Expenses({
  project,
  summary,
  defaultPayer,
  onChange,
}: {
  project: Project;
  summary: Summary | null;
  defaultPayer: string | null;
  onChange: (expenses: Expense[]) => void;
}) {
  const [editing, setEditing] = useState<{ expense: Expense; isNew: boolean } | null>(null);
  const [showSettled, setShowSettled] = useState(false);
  const name = (id: string) => project.persons.find((p) => p.id === id)?.name ?? "?";
  const open = project.expenses.filter((e) => !e.settledOn).sort((a, b) => b.date.localeCompare(a.date));
  const settled = project.expenses.filter((e) => e.settledOn);
  const byDate = new Map<string, Expense[]>();
  for (const e of settled.sort((a, b) => b.date.localeCompare(a.date))) byDate.set(e.settledOn!, [...(byDate.get(e.settledOn!) ?? []), e]);

  const newExpense = (): Expense => ({
    id: newId(),
    date: todayIso(),
    amount: 0,
    paidBy: defaultPayer ?? project.persons[0]?.id ?? "",
    description: "",
    split: "income",
    shares: {},
    settledOn: null,
  });
  const save = (e: Expense) => {
    const exists = project.expenses.some((x) => x.id === e.id);
    onChange(exists ? project.expenses.map((x) => (x.id === e.id ? e : x)) : [...project.expenses, e]);
    setEditing(null);
  };
  const settle = async () => {
    const lines = summary?.ledger.transfers.map((t) => `${t.fromName} → ${t.toName}: ${money(t.amount)}`).join("\n") ?? "";
    if (!(await confirmDialog(`Als ausgeglichen markieren?\n${lines}`))) return;
    const today = todayIso();
    onChange(project.expenses.map((e) => (e.settledOn ? e : { ...e, settledOn: today })));
  };

  if (project.persons.length < 2)
    return <div className="panel empty">Auslagen brauchen mindestens zwei Personen.</div>;

  return (
    <div className="panel">
      <div className="panel-head" data-tour="expense-add">
        <span className="muted small">Wer hat was für wen ausgelegt? Wird nicht als Kosten gezählt – nur für den Ausgleich untereinander.</span>
        <button className="primary" onClick={() => setEditing({ expense: newExpense(), isNew: true })}>
          + Auslage erfassen
        </button>
      </div>

      {summary && (
        <div className="page-hero tone-accent" data-tour="ledger">
          <div className="eyebrow">Offener Ausgleich</div>
          <LedgerBalance summary={summary} onSettle={summary.ledger.openCount > 0 ? settle : undefined} />
        </div>
      )}

      {open.length > 0 && (
        <section className="entry-group">
          <div className="group-head">
            <span className="eyebrow">Offen</span>
            <span className="mono strong">{money(open.reduce((a, e) => a + e.amount, 0))}</span>
          </div>
          <div className="list-card">
            {open.map((e) => {
              const idx = project.persons.findIndex((p) => p.id === e.paidBy);
              const color = idx === 1 ? "var(--warn)" : idx === 0 ? "var(--accent)" : "var(--pos)";
              return (
                <button key={e.id} className="list-row" onClick={() => setEditing({ expense: e, isNew: false })}>
                  <span className="avatar-tile round" style={{ color, background: `color-mix(in srgb, ${color} 15%, transparent)` }}>
                    {name(e.paidBy).slice(0, 1)}
                  </span>
                  <span className="grow">
                    <span className="row-title">
                      {e.description || "–"} <DocCount docs={e.documents} />
                    </span>
                    <span className="muted small">
                      {name(e.paidBy)} · {splitLabel(e.split)} · {fmtDate(e.date)}
                    </span>
                  </span>
                  <span className="row-amount">
                    <strong className="mono">{money(e.amount)}</strong>
                    {summary?.ledger.shares[e.id] && (
                      <span className="muted small">
                        {project.persons.map((p) => `${p.name.slice(0, 1)} ${money(summary.ledger.shares[e.id][p.id] ?? 0)}`).join(" · ")}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {byDate.size > 0 && (
        <section className="settled">
          <button className="link" onClick={() => setShowSettled(!showSettled)}>
            {showSettled ? "▾" : "▸"} Bereits ausgeglichen ({settled.length})
          </button>
          {showSettled &&
            [...byDate.entries()].map(([date, list]) => (
              <div key={date} className="settled-group">
                <h4 className="form-h">Ausgeglichen am {fmtDate(date)}</h4>
                {list.map((e) => (
                  <div key={e.id} className="settled-row small">
                    <span>{fmtDate(e.date)}</span>
                    <span>{e.description || "–"}</span>
                    <span className="muted">{name(e.paidBy)}</span>
                    <span className="mono r">{money(e.amount)}</span>
                  </div>
                ))}
              </div>
            ))}
        </section>
      )}

      {editing && (
        <ExpenseDialog
          project={project}
          initial={editing.expense}
          isNew={editing.isNew}
          onSave={save}
          onClose={() => setEditing(null)}
          onDelete={async () => {
            const e = editing.expense;
            if (await confirmDialog(`Auslage „${e.description || money(e.amount)}“ löschen?`)) {
              onChange(project.expenses.filter((x) => x.id !== e.id));
              setEditing(null);
            }
          }}
        />
      )}
    </div>
  );
}

export function ExpenseDialog({
  project,
  initial,
  isNew,
  onSave,
  onClose,
  onDelete,
}: {
  project: Project;
  initial: Expense;
  isNew: boolean;
  onSave: (e: Expense) => void;
  onClose: () => void;
  onDelete?: () => void;
}) {
  const [e, setE] = useState(initial);
  const set = (patch: Partial<Expense>) => setE((x) => ({ ...x, ...patch }));
  const customTotal = project.persons.reduce((a, p) => a + (e.shares[p.id] ?? 0), 0);
  const valid = e.amount > 0 && !!e.paidBy && (e.split !== "custom" || customTotal > 0);
  return (
    <Sheet title={isNew ? "Auslage erfassen" : "Auslage bearbeiten"} submit="Speichern" valid={valid} onClose={onClose} onSubmit={() => onSave(e)}>
      <div className="form-row">
        <label className="field">
          <span>Betrag</span>
          <AmountInput value={e.amount || null} allowEmpty onChange={(v) => set({ amount: v ?? 0 })} />
        </label>
        <label className="field">
          <span>Datum</span>
          <DateInput value={e.date} onChange={(v) => v && set({ date: v })} />
        </label>
      </div>
      <label className="field">
        <span>Wofür</span>
        <input autoFocus={isNew} value={e.description} placeholder="z. B. Wocheneinkauf" onChange={(ev) => set({ description: ev.target.value })} />
      </label>
      <div className="form-row">
        <label className="field">
          <span>Bezahlt von</span>
          <select value={e.paidBy} onChange={(ev) => set({ paidBy: ev.target.value })}>
            {project.persons.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Aufteilen</span>
          <select value={e.split} onChange={(ev) => set({ split: ev.target.value as Split })}>
            {SPLITS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {e.split === "custom" && (
        <div className="form-row">
          {project.persons.map((p) => (
            <label key={p.id} className="field">
              <span>{p.name} (%)</span>
              <input
                inputMode="decimal"
                value={e.shares[p.id] ?? ""}
                placeholder="0"
                onChange={(ev) => {
                  const n = Number(ev.target.value.replace(",", "."));
                  set({ shares: { ...e.shares, [p.id]: Number.isFinite(n) && n > 0 ? n : 0 } });
                }}
              />
            </label>
          ))}
        </div>
      )}
      {e.split === "custom" && customTotal > 0 && Math.abs(customTotal - 100) > 0.01 && (
        <p className="muted small">Summe {customTotal} % – wird anteilig umgerechnet.</p>
      )}
      <Documents value={e.documents} title={e.description || "Auslage"} onChange={(documents) => set({ documents })} />
      {!isNew && e.settledOn && (
        <p className="muted small">
          Ausgeglichen am {fmtDate(e.settledOn)}.{" "}
          <button type="button" className="link" onClick={() => set({ settledOn: null })}>
            wieder öffnen
          </button>
        </p>
      )}
      {onDelete && !isNew && (
        <button type="button" className="link danger-link" onClick={onDelete}>
          Auslage löschen
        </button>
      )}
    </Sheet>
  );
}
