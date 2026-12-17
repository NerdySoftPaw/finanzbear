import { useEffect, useMemo, useState } from "react";
import { JOINT, type DocRef, type Entry, type Project, type Summary } from "../types";
import { formatAmount, money, newId, ownerOptions, parseAmount, todayIso } from "../util";
import { budgetHint } from "./Budgets";
import { OwnerSelect } from "./Fields";

export interface QuickAddPrefill {
  amount?: number;
  category?: string;
  name?: string;
  date?: string;
  documents?: Record<string, DocRef>;
  /** Shown above the form (e.g. what could not be read from a receipt). */
  hint?: string;
}

/** Quick actions of the + button (also `?add=<action>` in shortcut links). */
export type QuickAction = "ausgabe" | "tanken" | "auslage" | "einnahme" | "sparen" | "ueberweisung" | "beleg" | "kontoauszug";
export const QUICK_ACTIONS: QuickAction[] = ["ausgabe", "tanken", "auslage", "einnahme", "sparen", "ueberweisung", "beleg", "kontoauszug"];

/**
 * Reads `?add[=action]`, `?betrag=` / `?amount=` and `?kategorie=` / `?category=` (shortcut links).
 * `?add` without a value is an expense.
 */
export function readQuickAddParams(): { action: QuickAction; prefill: QuickAddPrefill } | null {
  const q = new URLSearchParams(window.location.search);
  if (!q.has("add")) return null;
  const raw = (q.get("add") ?? "").toLowerCase();
  const action = (QUICK_ACTIONS as string[]).includes(raw) ? (raw as QuickAction) : "ausgabe";
  const amount = parseAmount(q.get("betrag") ?? q.get("amount") ?? "");
  const category = q.get("kategorie") ?? q.get("category") ?? undefined;
  return { action, prefill: { amount: amount ?? undefined, category } };
}

/** Called once the form was used: a later reload must not open it again. The parameters
 * stay until then, because a service worker update reloads the page right after start. */
export function clearQuickAddParams() {
  if (new URLSearchParams(window.location.search).has("add")) window.history.replaceState(null, "", window.location.pathname);
}

const INCOME_CHIPS = ["Bonus", "Erstattung", "Verkauf", "Geschenk", "Zinsen"];

/** Big, fast form for a one-off expense or income: amount → category → done. */
export function QuickAdd({
  project,
  summary,
  defaultOwner,
  prefill,
  kind = "cost",
  onAdd,
  onClose,
}: {
  project: Project;
  summary: Summary | null;
  defaultOwner: string | null;
  prefill: QuickAddPrefill;
  kind?: "cost" | "income";
  onAdd: (e: Entry) => void;
  onClose: () => void;
}) {
  const isCost = kind === "cost";
  const [text, setText] = useState(prefill.amount ? formatAmount(prefill.amount) : "");
  const [category, setCategory] = useState(prefill.category ?? "");
  const [name, setName] = useState(prefill.name ?? "");
  const [owner, setOwner] = useState(defaultOwner ?? project.persons[0]?.id ?? JOINT);
  const [ownerTouched, setOwnerTouched] = useState(false);
  // "Ich bin …" may arrive after the form opened.
  useEffect(() => {
    if (defaultOwner && !ownerTouched) setOwner(defaultOwner);
  }, [defaultOwner, ownerTouched]);
  const amount = parseAmount(text) ?? 0;

  // Most used categories of one-off costs first, then the rest.
  const chips = useMemo(() => {
    const count = new Map<string, number>();
    for (const c of isCost ? project.costs : project.incomes) {
      const k = c.category.trim();
      if (k) count.set(k, (count.get(k) ?? 0) + (c.interval === "once" ? 3 : 1));
    }
    for (const d of isCost ? ["Einkauf", "Ausgehen", "Bargeld", "Mobilität", "Freizeit"] : INCOME_CHIPS) if (!count.has(d)) count.set(d, 0);
    if (prefill.category && !count.has(prefill.category)) count.set(prefill.category, 99);
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k).slice(0, 10);
  }, [project.costs, project.incomes, isCost, prefill.category]);

  const hint = isCost ? budgetHint(summary?.budgets, category) : null;
  const docCount = Object.keys(prefill.documents ?? {}).length;
  const save = () => {
    if (amount <= 0) return;
    onAdd({
      id: newId(),
      name: name.trim() || category || (isCost ? "Ausgabe" : "Einnahme"),
      amount: Math.round(amount * 100) / 100,
      interval: "once",
      startDate: prefill.date ?? todayIso(),
      endDate: null,
      owner,
      category,
      note: "",
      ...(docCount ? { documents: prefill.documents } : {}),
    });
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form
        className="modal sheet small-modal quick-add"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="sheet-handle" />
        <h2>{isCost ? "Ausgabe erfassen" : "Einnahme erfassen"}</h2>
        {prefill.hint && <p className="hint">{prefill.hint}</p>}
        {docCount > 0 && (
          <p className="muted small">
            📎 Beleg in Paperless verknüpft{prefill.date && prefill.date !== todayIso() ? ` · vom ${prefill.date.split("-").reverse().join(".")}` : ""}
          </p>
        )}
        <div className="quick-amount">
          <input autoFocus inputMode="decimal" placeholder="0,00" value={text} onChange={(e) => setText(e.target.value)} />
          <span>€</span>
        </div>
        <div className="quick-chips">
          {chips.map((c) => (
            <button type="button" key={c} className={`chip ${category === c ? "active" : ""}`} onClick={() => setCategory(category === c ? "" : c)}>
              {c}
            </button>
          ))}
        </div>
        {hint && <p className="hint">{hint}</p>}
        <div className="form-row">
          <label className="field">
            <span>Wofür (optional)</span>
            <input value={name} placeholder={category || (isCost ? "z. B. Wochenmarkt" : "z. B. Steuererstattung")} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>Wer</span>
            <OwnerSelect
              value={owner}
              options={ownerOptions(project)}
              onChange={(o) => {
                setOwner(o);
                setOwnerTouched(true);
              }}
            />
          </label>
        </div>
        <div className="actions sheet-actions">
          <button type="button" onClick={onClose}>
            Abbrechen
          </button>
          <button className="primary" type="submit" disabled={amount <= 0}>
            {amount > 0 ? `${money(amount)} speichern` : "Speichern"}
          </button>
        </div>
      </form>
    </div>
  );
}
