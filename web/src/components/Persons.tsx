import { confirmDialog } from "../platform";
import { useState } from "react";
import { JOINT, JOINT_NAME, type Project } from "../types";
import { newId } from "../util";

export function Persons({ project, onChange }: { project: Project; onChange: (p: Project) => void }) {
  const [newName, setNewName] = useState("");

  const nameError = (name: string, selfId?: string) => {
    const n = name.trim();
    if (!n) return "Name fehlt";
    if (n.toLowerCase() === JOINT_NAME.toLowerCase()) return `„${JOINT_NAME}“ ist reserviert`;
    if (project.persons.some((p) => p.id !== selfId && p.name.trim().toLowerCase() === n.toLowerCase()))
      return "Name gibt es schon";
    return null;
  };

  const count = (id: string) =>
    project.costs.filter((e) => e.owner === id).length +
    project.incomes.filter((e) => e.owner === id).length +
    project.debts.filter((e) => e.owner === id).length;

  const remove = async (id: string, name: string) => {
    const n = count(id);
    const ok = await confirmDialog(
      n > 0 ? `${name} entfernen? ${n} Einträge werden „${JOINT_NAME}“ zugeordnet.` : `${name} entfernen?`,
    );
    if (!ok) return;
    const reassign = <T extends { owner: string }>(xs: T[]) => xs.map((x) => (x.owner === id ? { ...x, owner: JOINT } : x));
    onChange({
      ...project,
      persons: project.persons.filter((p) => p.id !== id),
      costs: reassign(project.costs),
      incomes: reassign(project.incomes),
      debts: reassign(project.debts),
      savings: reassign(project.savings),
      fuelCards: reassign(project.fuelCards),
      // Further accounts of the person become joint ones (their bookings stay).
      accounts: project.accounts.map((a) => (a.owner === id ? { ...a, owner: JOINT } : a)),
    });
  };

  return (
    <div className="panel narrow" data-tour="persons">
      <p className="muted">
        Personen im Haushalt. „{JOINT_NAME}“ gibt es immer – dafür zahlen alle anteilig nach Einkommen.
      </p>
      <table className="grid">
        <thead>
          <tr>
            <th>Name</th>
            <th className="r">Einträge</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {project.persons.map((p) => {
            const err = nameError(p.name, p.id);
            return (
              <tr key={p.id}>
                <td>
                  <input
                    value={p.name}
                    className={err ? "invalid" : ""}
                    title={err ?? ""}
                    onChange={(e) =>
                      onChange({ ...project, persons: project.persons.map((x) => (x.id === p.id ? { ...x, name: e.target.value } : x)) })
                    }
                  />
                  {err && <div className="error small">{err}</div>}
                </td>
                <td className="r">{count(p.id)}</td>
                <td>
                  <button className="icon danger" title="Entfernen" onClick={() => remove(p.id, p.name)}>
                    ✕
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <form
        className="add-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (nameError(newName)) return;
          onChange({ ...project, persons: [...project.persons, { id: newId(), name: newName.trim() }] });
          setNewName("");
        }}
      >
        <input value={newName} placeholder="Neue Person" onChange={(e) => setNewName(e.target.value)} />
        <button className="primary" type="submit" disabled={!!nameError(newName)}>
          Hinzufügen
        </button>
      </form>
    </div>
  );
}
