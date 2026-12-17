// "Nach Empfänger zuordnen": open bank bookings grouped by payee; one decision per
// group (plan entry, belongs to nothing, own transfer, category), optionally as rule.
import { useState } from "react";
import { applyRuleTo } from "../core";
import { payeeGroups, type PayeeGroup } from "../import/groups";
import { addRules, NOTHING } from "../import/rules";
import type { Project, Rule } from "../types";
import { accountName, addDays, money, newId, todayIso } from "../util";

type Action = "" | "none" | "internal" | "category" | string; // string = plan target cost:/income:/debt:<id>

type Group = PayeeGroup;

export function BulkAssign({ project, onChange, onClose }: { project: Project; onChange: (p: Project) => void; onClose: () => void }) {
  // Computed once when opening: decided groups stay in the list with their result.
  const [groups] = useState<Group[]>(() => payeeGroups(project, addDays(todayIso(), -120)));
  const [action, setAction] = useState<Record<string, Action>>({});
  const [category, setCategory] = useState<Record<string, string>>({});
  const [keep, setKeep] = useState<Record<string, boolean>>({});
  const [done, setDone] = useState<Record<string, string>>({});

  const targets = (incoming: boolean) =>
    incoming
      ? project.incomes.map((e) => ({ value: `income:${e.id}`, label: `Einkommen · ${e.name}` }))
      : [
          ...project.costs.filter((e) => e.interval !== "once").map((e) => ({ value: `cost:${e.id}`, label: `Kosten · ${e.name}` })),
          ...project.debts.map((d) => ({ value: `debt:${d.id}`, label: `Rate · ${d.name}` })),
        ];

  const apply = (g: Group, k: string) => {
    const a = action[k] ?? "";
    const remember = keep[k] ?? true;
    const ids = new Set(g.ids);
    let next = project;
    let msg = "";
    if (a === "none" || a === "internal" || a === "category") {
      const set = a === "none" ? { matched: NOTHING } : { category: a === "internal" ? "Umbuchung" : (category[k] ?? "").trim() };
      if (a === "category" && !set.category) return;
      next = { ...project, bookings: project.bookings.map((b) => (ids.has(b.id) ? { ...b, ...set } : b)) };
      msg = `${g.ids.length} erledigt`;
      if (a === "none" && remember) next = addRules(next, [rule(NOTHING, g.key)]);
    } else if (a) {
      const r = rule(a, g.key);
      const res = applyRuleTo(project, r, g.ids);
      next = remember ? addRules(res.project, [r]) : res.project;
      msg = `${res.assigned} von ${g.ids.length} zugeordnet${res.assigned < g.ids.length ? " (Rest: Betrag oder Datum passt nicht)" : ""}`;
    } else return;
    onChange(next);
    setDone({ ...done, [k]: msg });
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal sheet bulk-assign" onMouseDown={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <h2>Nach Empfänger zuordnen</h2>
        <p className="muted small">
          Offene Buchungen der letzten vier Monate, gruppiert nach Empfänger. Eine Entscheidung gilt für die ganze Gruppe; mit „als Regel merken“
          werden künftige Buchungen automatisch so behandelt.
        </p>
        {groups.length === 0 && <p>Keine offenen Buchungen – alles zugeordnet. 🎉</p>}
        <ul className="close-list">
          {groups.slice(0, 40).map((g) => {
            const k = `${g.key}|${g.incoming ? "in" : "out"}`;
            const a = action[k] ?? "";
            return (
              <li key={k} className={done[k] ? "muted" : ""}>
                <div>
                  <strong>{g.label}</strong> · {g.ids.length}× · {money(g.total)}
                  <div className="small muted">{g.accounts.map((x) => accountName(project, x)).join(", ")}</div>
                </div>
                {done[k] ? (
                  <span className="small">✓ {done[k]}</span>
                ) : (
                  <div className="close-assign">
                    <select value={a} onChange={(e) => setAction({ ...action, [k]: e.target.value })}>
                      <option value="">– was ist das? –</option>
                      <option value="none">gehört zu nichts im Plan</option>
                      <option value="internal">Umbuchung zwischen eigenen Konten</option>
                      <option value="category">nur Kategorie setzen …</option>
                      <optgroup label="Planeintrag">
                        {targets(g.incoming).map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                    {a === "category" && (
                      <input className="small" placeholder="z. B. Lebensmittel" value={category[k] ?? ""} onChange={(e) => setCategory({ ...category, [k]: e.target.value })} />
                    )}
                    {a !== "internal" && a !== "category" && a !== "" && (
                      <label className="inline-check small">
                        <input type="checkbox" checked={keep[k] ?? true} onChange={(e) => setKeep({ ...keep, [k]: e.target.checked })} /> als Regel merken
                      </label>
                    )}
                    <button type="button" className="small" disabled={!a} onClick={() => apply(g, k)}>
                      Anwenden
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <div className="actions">
          <span />
          <button type="button" className="primary" onClick={onClose}>
            Fertig
          </button>
        </div>
      </div>
    </div>
  );
}

function rule(target: string, payee: string): Rule {
  return { id: newId(), target, account: "", payee, iban: "", purpose: "", tolerance: 0.3, createdBy: "" };
}
