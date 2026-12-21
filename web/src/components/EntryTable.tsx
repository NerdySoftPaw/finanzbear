import { useMemo, useState } from "react";
import { confirmDialog } from "../platform";
import { JOINT, type Entry, type Project, type Summary } from "../types";
import { intervalLabel } from "@finanzbear/core";
import { t } from "../i18n";
import { useIsMobile } from "../useIsMobile";
import { fmtDate, money, newId, ownerOptions, todayIso } from "../util";
import { EntryDialog } from "./EntryDialog";
import { DocCount } from "./Documents";
import { EmptyState } from "./Mascot";
import { FuelDebits } from "../fuel/FuelView";
import { AmountInput, DateInput, IntervalSelect, OwnerSelect } from "./Fields";

// Category suggestions are stored as data (plan categories), so they stay German.
const CATEGORY_SUGGESTIONS = ["Wohnen", "Versicherungen", "Mobilität", "Lebensmittel", "Kommunikation", "Abos", "Freizeit", "Kinder", "Gesundheit", "Sparen", "Einkauf", "Ausgehen", "Bargeld"];

type Kind = "costs" | "incomes";

// Group keys of the list that are not categories/persons (translated when shown).
const ONCE = "\u0001once";
const NO_CATEGORY = "\u0001none";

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
  const per = perYear ? t("w.entries.table.perYear") : t("w.entries.table.perMonth");
  // List: grouped by category (costs) or person (incomes); one-off amounts separately.
  const groups = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const e of visible) {
      const key = e.interval === "once" ? ONCE : isCost ? e.category.trim() || NO_CATEGORY : ownerLabel(e.owner);
      map.set(key, [...(map.get(key) ?? []), e]);
    }
    const sum = (list: Entry[]) => list.reduce((a, e) => a + (summary?.entryMonthly[e.id] ?? 0), 0);
    return [...map.entries()]
      .map(([name, list]) => ({ name, list, total: sum(list) }))
      .sort((a, b) => (a.name === ONCE ? 1 : b.name === ONCE ? -1 : b.total - a.total));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible.map((e) => `${e.id}:${e.category}:${e.owner}:${e.interval}`).join(","), summary, isCost]);

  return (
    <div className="panel">
      <div className="panel-head" data-tour="entry-add">
        <div className="chips">
          <button className={filter === "all" ? "chip active" : "chip"} onClick={() => setFilter("all")}>
            {t("w.entries.table.all")}
          </button>
          {owners.map((o) => (
            <button key={o.value} className={filter === o.value ? "chip active" : "chip"} onClick={() => setFilter(o.value)}>
              {o.label}
            </button>
          ))}
          <span className="chip-sep" />
          <button className={onceOnly ? "chip active" : "chip"} onClick={() => setOnceOnly((v) => !v)} title={t("w.entries.table.onceOnlyTitle")}>
            {t("w.entries.table.onceOnly")}
          </button>
        </div>
        <div className="row-buttons">
          {onImport && (
            <button data-tour="import" onClick={onImport} title={t("w.entries.table.importTitle")}>
              ⇣ {t("w.entries.table.import")}
            </button>
          )}
          <button onClick={() => add(true)} title={t("w.entries.table.addOnceTitle")}>
            + {isCost ? t("w.entries.table.addOnceCost") : t("w.entries.table.addOnceIncome")}
          </button>
          <button className="primary" onClick={() => add(false)}>
            + {isCost ? t("w.entries.table.addCost") : t("w.entries.table.addIncome")}
          </button>
        </div>
      </div>

      {visible.length > 0 && useList ? (
        <div className="entry-groups">
          {groups.map((g) => (
            <section key={g.name} className="entry-group">
              <div className="group-head">
                <span className="eyebrow">{g.name === ONCE ? t("w.entries.table.onceGroup") : g.name === NO_CATEGORY ? t("w.entries.table.noCategory") : g.name}</span>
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
                          {e.name || t("w.entries.table.unnamed")} <DocCount docs={e.documents} />
                        </span>
                        <span className="muted small">{details.join(" · ")}</span>
                      </span>
                      <span className="row-amount">
                        <strong className="mono">{once ? money(e.amount) : m === undefined ? "…" : money(m * factor)}</strong>
                        <span className="muted small">
                          {once ? t("w.entries.table.once") : m === 0 ? t("w.entries.table.inactive") : e.interval === "monthly" && !perYear ? per : `${money(e.amount)} ${intervalLabel(e.interval)}`}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
          <div className="entry-total">
            <span>{t("w.entries.table.sumPer", { per })}</span>
            <strong className="mono">{money(total * factor)}</strong>
          </div>
        </div>
      ) : visible.length === 0 ? (
        <EmptyState>
          {isCost
            ? t("w.entries.table.emptyCosts")
            : t("w.entries.table.emptyIncomes")}
        </EmptyState>
      ) : (
        <div className="table-wrap">
          <table className="grid">
            <thead>
              <tr>
                <th>{t("w.entries.table.colName")}</th>
                <th>{t("w.entries.table.colOwner")}</th>
                {isCost && <th>{t("w.entries.table.colCategory")}</th>}
                <th className="r">{t("w.entries.table.colAmount")}</th>
                <th>{t("w.entries.table.colInterval")}</th>
                <th>{t("w.entries.table.colDate")}</th>
                <th>{t("w.entries.table.colEnd")}</th>
                <th className="r">{t("w.entries.table.colMonthly")}</th>
                <th>{t("w.entries.table.colNote")}</th>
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
                        placeholder={e.interval === "once" ? (isCost ? t("w.entries.table.phOnceCost") : t("w.entries.table.phOnceIncome")) : isCost ? t("w.entries.table.phCost") : t("w.entries.table.phIncome")}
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
                          placeholder={t("w.entries.table.colCategory")}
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
                    <td className={`r mono ${m === 0 ? "muted" : ""}`} title={m === 0 ? (e.interval === "once" ? t("w.entries.table.notInMonth") : t("w.entries.table.inactiveInMonth")) : ""}>
                      {m === undefined ? "…" : money(m)}
                    </td>
                    <td>
                      <input value={e.note} placeholder="" onChange={(ev) => update(e.id, { note: ev.target.value })} />
                    </td>
                    <td className="row-actions">
                      <button
                        className="icon"
                        data-tour={e === visible[0] ? "entry-details" : undefined}
                        title={t("w.entries.table.detailsTitle")}
                        onClick={() => setEditing({ entry: e, isNew: false })}
                      >
                        {Object.keys(e.documents ?? {}).length > 0 ? "📎" : "⋯"}
                      </button>
                      {onConvert && (
                        <button className="icon" title={t("w.entries.table.convertTitle")} onClick={() => onConvert(e)}>
                          ⇄
                        </button>
                      )}
                      <button className="icon danger" title={t("w.entries.table.delete")} onClick={() => onChange(entries.filter((x) => x.id !== e.id))}>
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={isCost ? 7 : 6}>{filter === "all" ? t("w.entries.table.sum") : t("w.entries.table.sumOf", { name: owners.find((o) => o.value === filter)?.label })}</td>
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
            if (await confirmDialog(t("w.entries.table.confirmDelete", { name: editing.entry.name }))) {
              onChange(entries.filter((x) => x.id !== editing.entry.id));
              setEditing(null);
            }
          }}
        />
      )}
    </div>
  );
}
