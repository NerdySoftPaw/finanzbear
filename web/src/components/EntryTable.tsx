import { useMemo, useState } from "react";
import { confirmDialog } from "../platform";
import { INTERVALS, JOINT, type Entry, type Project, type Summary } from "../types";
import { useIsMobile } from "../useIsMobile";
import { fmtDate, money, newId, ownerOptions, todayIso } from "../util";
import { EntryDialog } from "./EntryDialog";
import { DocCount } from "./Documents";
import { EmptyState } from "./Mascot";
import { FuelDebits } from "../fuel/FuelView";
import { AmountInput, DateInput, IntervalSelect, OwnerSelect } from "./Fields";

const CATEGORY_SUGGESTIONS = ["Wohnen", "Versicherungen", "Mobilität", "Lebensmittel", "Kommunikation", "Abos", "Freizeit", "Kinder", "Gesundheit", "Sparen", "Einkauf", "Ausgehen", "Bargeld"];

type Kind = "costs" | "incomes";

export function EntryTable({
  kind,
  project,
  summary,
  onChange,
  onConvert,
  onImport,
  onShowFuel,
  view = "table",
  perYear = false,
}: {
  kind: Kind;
  /** Desktop: grouped list or editable table (phones always show the list). */
  view?: "list" | "table";
  /** Amounts per year instead of per month. */
  perYear?: boolean;
  project: Project;
  summary: Summary | null;
  onChange: (entries: Entry[]) => void;
  /** Costs only: turn an entry into an instalment payment. */
  onConvert?: (entry: Entry) => void;
  /** Opens the bank statement import. */
  onImport?: () => void;
  /** Costs only: jump to the fuel tab. */
  onShowFuel?: () => void;
}) {
  const entries = project[kind];
  const owners = ownerOptions(project);
  const [filter, setFilter] = useState<string>("all");
  const [onceOnly, setOnceOnly] = useState(false);
  const isCost = kind === "costs";
  const isMobile = useIsMobile();
  const [editing, setEditing] = useState<{ entry: Entry; isNew: boolean } | null>(null);

  const categories = useMemo(
    () => [...new Set([...project.costs.map((c) => c.category.trim()).filter(Boolean), ...CATEGORY_SUGGESTIONS])].sort(),
    [project.costs],
  );

  const update = (id: string, patch: Partial<Entry>) =>
    onChange(entries.map((e) => (e.id === id ? { ...e, ...patch } : e)));

  const add = (once: boolean) => {
    const owner = filter !== "all" ? filter : isCost && !once ? JOINT : (project.persons[0]?.id ?? JOINT);
    const entry: Entry = {
      id: newId(),
      name: "",
      amount: 0,
      interval: once ? "once" : "monthly",
      startDate: once ? todayIso() : todayIso().slice(0, 8) + "01",
      endDate: null,
      owner,
      category: "",
      note: "",
    };
    // List (phones, desktop list view): fill in a form first; table: new row directly in the table.
    if (useList) setEditing({ entry, isNew: true });
    else onChange([...entries, entry]);
  };

  const saveEdited = (entry: Entry) => {
    const exists = entries.some((x) => x.id === entry.id);
    onChange(exists ? entries.map((x) => (x.id === entry.id ? entry : x)) : [...entries, entry]);
    setEditing(null);
  };

  const ownerLabel = (owner: string) => owners.find((o) => o.value === owner)?.label ?? owner;
  const intervalLabel = (i: Entry["interval"]) => INTERVALS.find((x) => x.value === i)?.label ?? i;

  const rank = (owner: string) => {
    const i = owners.findIndex((o) => o.value === owner);
    return i < 0 ? owners.length - 1 : i;
  };
  const visible = entries
    .filter((e) => (filter === "all" || e.owner === filter) && (!onceOnly || e.interval === "once"))
    .sort((a, b) => rank(a.owner) - rank(b.owner) || (a.interval === "once" && b.interval === "once" ? b.startDate.localeCompare(a.startDate) : 0));
  const total = visible.reduce((s, e) => s + (summary?.entryMonthly[e.id] ?? 0), 0);
  const useList = isMobile || view === "list";
  const factor = perYear ? 12 : 1;
  const per = perYear ? "/ Jahr" : "/ Monat";
  // List: grouped by category (costs) or person (incomes); one-off amounts separately.
  const groups = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const e of visible) {
      const key = e.interval === "once" ? "Einmalig" : isCost ? e.category.trim() || "Ohne Kategorie" : ownerLabel(e.owner);
      map.set(key, [...(map.get(key) ?? []), e]);
    }
    const sum = (list: Entry[]) => list.reduce((a, e) => a + (summary?.entryMonthly[e.id] ?? 0), 0);
    return [...map.entries()]
      .map(([name, list]) => ({ name, list, total: sum(list) }))
      .sort((a, b) => (a.name === "Einmalig" ? 1 : b.name === "Einmalig" ? -1 : b.total - a.total));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible.map((e) => `${e.id}:${e.category}:${e.owner}:${e.interval}`).join(","), summary, isCost]);

  return (
    <div className="panel">
      <div className="panel-head" data-tour="entry-add">
        <div className="chips">
          <button className={filter === "all" ? "chip active" : "chip"} onClick={() => setFilter("all")}>
            Alle
          </button>
          {owners.map((o) => (
            <button key={o.value} className={filter === o.value ? "chip active" : "chip"} onClick={() => setFilter(o.value)}>
              {o.label}
            </button>
          ))}
          <span className="chip-sep" />
          <button className={onceOnly ? "chip active" : "chip"} onClick={() => setOnceOnly((v) => !v)} title="Nur einmalige Beträge zeigen">
            Nur einmalige
          </button>
        </div>
        <div className="row-buttons">
          {onImport && (
            <button data-tour="import" onClick={onImport} title="CSV-Kontoauszug: mit dem Plan abgleichen oder neue regelmäßige Zahlungen übernehmen">
              ⇣ Kontoauszug
            </button>
          )}
          <button onClick={() => add(true)} title="Einmaliger Betrag mit heutigem Datum">
            + {isCost ? "Einmalige Ausgabe" : "Einmaliges Einkommen"}
          </button>
          <button className="primary" onClick={() => add(false)}>
            + {isCost ? "Laufende Kosten" : "Laufendes Einkommen"}
          </button>
        </div>
      </div>

      {visible.length > 0 && useList ? (
        <div className="entry-groups">
          {groups.map((g) => (
            <section key={g.name} className="entry-group">
              <div className="group-head">
                <span className="eyebrow">{g.name}</span>
                <span className="mono strong">
                  {money(g.total * factor)} {per}
                </span>
              </div>
              <div className="list-card">
                {g.list.map((e) => {
                  const m = summary?.entryMonthly[e.id];
                  const once = e.interval === "once";
                  const details = [ownerLabel(e.owner), once ? fmtDate(e.startDate) : intervalLabel(e.interval), !isCost ? e.category : null].filter(Boolean);
                  const color = once ? "var(--muted)" : isCost ? "var(--accent)" : "var(--pos)";
                  return (
                    <button
                      key={e.id}
                      className="list-row"
                      data-tour={e === visible[0] ? "entry-details" : undefined}
                      onClick={() => setEditing({ entry: e, isNew: false })}
                    >
                      <span className="avatar-tile" style={{ color, background: `color-mix(in srgb, ${color} 15%, transparent)` }}>
                        {(e.name || "?").slice(0, 1).toUpperCase()}
                      </span>
                      <span className="grow">
                        <span className="row-title">
                          {e.name || "(ohne Bezeichnung)"} <DocCount docs={e.documents} />
                        </span>
                        <span className="muted small">{details.join(" · ")}</span>
                      </span>
                      <span className="row-amount">
                        <strong className="mono">{once ? money(e.amount) : m === undefined ? "…" : money(m * factor)}</strong>
                        <span className="muted small">
                          {once ? "einmalig" : m === 0 ? "nicht aktiv" : e.interval === "monthly" && !perYear ? per : `${money(e.amount)} ${intervalLabel(e.interval)}`}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
          <div className="entry-total">
            <span>Summe {per}</span>
            <strong className="mono">{money(total * factor)}</strong>
          </div>
        </div>
      ) : visible.length === 0 ? (
        <EmptyState>
          {isCost
            ? "Noch keine Kosten. Laufende Kosten wie Miete, Strom, Versicherungen, Abos – oder einmalige wie Einkauf, Feiern, Bargeld …"
            : "Noch kein Einkommen. Gehalt, Nebenjob, Kindergeld (→ Gemeinsam) …"}
        </EmptyState>
      ) : (
        <div className="table-wrap">
          <table className="grid">
            <thead>
              <tr>
                <th>Bezeichnung</th>
                <th>Zuordnung</th>
                {isCost && <th>Kategorie</th>}
                <th className="r">Betrag</th>
                <th>Intervall</th>
                <th>Datum / erste Buchung</th>
                <th>Ende (optional)</th>
                <th className="r">pro Monat</th>
                <th>Notiz</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {visible.map((e) => {
                const m = summary?.entryMonthly[e.id];
                return (
                  <tr key={e.id}>
                    <td>
                      <input
                        value={e.name}
                        autoFocus={!e.name}
                        placeholder={e.interval === "once" ? (isCost ? "z. B. Einkauf, Bargeld" : "z. B. Bonus") : isCost ? "z. B. Miete" : "z. B. Gehalt"}
                        onChange={(ev) => update(e.id, { name: ev.target.value })}
                      />
                    </td>
                    <td>
                      <OwnerSelect value={e.owner} options={owners} onChange={(owner) => update(e.id, { owner })} />
                    </td>
                    {isCost && (
                      <td>
                        <input
                          list="categories"
                          value={e.category}
                          placeholder="Kategorie"
                          onChange={(ev) => update(e.id, { category: ev.target.value })}
                        />
                      </td>
                    )}
                    <td>
                      <AmountInput value={e.amount} onChange={(v) => update(e.id, { amount: v ?? 0 })} />
                    </td>
                    <td>
                      <IntervalSelect value={e.interval} onChange={(interval) => update(e.id, { interval })} />
                    </td>
                    <td>
                      <DateInput value={e.startDate} onChange={(v) => v && update(e.id, { startDate: v })} />
                    </td>
                    <td>
                      {e.interval !== "once" && (
                        <DateInput optional value={e.endDate} onChange={(v) => update(e.id, { endDate: v })} />
                      )}
                    </td>
                    <td className={`r mono ${m === 0 ? "muted" : ""}`} title={m === 0 ? (e.interval === "once" ? "Datum liegt nicht im Stichmonat" : "Im Stichmonat nicht aktiv") : ""}>
                      {m === undefined ? "…" : money(m)}
                    </td>
                    <td>
                      <input value={e.note} placeholder="" onChange={(ev) => update(e.id, { note: ev.target.value })} />
                    </td>
                    <td className="row-actions">
                      <button
                        className="icon"
                        data-tour={e === visible[0] ? "entry-details" : undefined}
                        title="Details: Dokumente, Vertrag & Fristen"
                        onClick={() => setEditing({ entry: e, isNew: false })}
                      >
                        {Object.keys(e.documents ?? {}).length > 0 ? "📎" : "⋯"}
                      </button>
                      {onConvert && (
                        <button className="icon" title="In Ratenzahlung / Kredit umwandeln" onClick={() => onConvert(e)}>
                          ⇄
                        </button>
                      )}
                      <button className="icon danger" title="Löschen" onClick={() => onChange(entries.filter((x) => x.id !== e.id))}>
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={isCost ? 7 : 6}>Summe {filter === "all" ? "" : owners.find((o) => o.value === filter)?.label}</td>
                <td className="r mono strong">{money(total)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
          <datalist id="categories">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>
      )}

      {kind === "costs" && <FuelDebits project={project} summary={summary} onOpen={onShowFuel} />}

      {editing && (
        <EntryDialog
          project={project}
          initial={editing.entry}
          isCost={isCost}
          isNew={editing.isNew}
          categories={categories}
          budgets={summary?.budgets}
          contractStatus={summary?.contracts[editing.entry.id]}
          onSave={saveEdited}
          onConvert={
            onConvert
              ? () => {
                  const entry = editing.entry;
                  setEditing(null);
                  onConvert(entry);
                }
              : undefined
          }
          onClose={() => setEditing(null)}
          onDelete={async () => {
            if (await confirmDialog(`„${editing.entry.name}“ löschen?`)) {
              onChange(entries.filter((x) => x.id !== editing.entry.id));
              setEditing(null);
            }
          }}
        />
      )}
    </div>
  );
}
