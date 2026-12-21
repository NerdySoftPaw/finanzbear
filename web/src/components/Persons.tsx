import { confirmDialog } from "../platform";
import { useState } from "react";
import { JOINT, JOINT_NAME, type Project } from "../types";
import { newId, jointLabel } from "../util";
import { t } from "../i18n";

export function Persons({ project, onChange }: { project: Project; onChange: (p: Project) => void }) {
  const [newName, setNewName] = useState("");

  const nameError = (name: string, selfId?: string) => {
    const n = name.trim();
    if (!n) return t("w.entries.persons.nameMissing");
    if ([JOINT_NAME, jointLabel()].some((j) => n.toLowerCase() === j.toLowerCase())) return t("w.entries.persons.reserved", { name: jointLabel() });
    if (project.persons.some((p) => p.id !== selfId && p.name.trim().toLowerCase() === n.toLowerCase()))
      return t("w.entries.persons.duplicate");
    return null;
  };

  const count = (id: string) =>
    project.costs.filter((e) => e.owner === id).length +
    project.incomes.filter((e) => e.owner === id).length +
    project.debts.filter((e) => e.owner === id).length;

  const remove = async (id: string, name: string) => {
    const n = count(id);
    const ok = await confirmDialog(
      n > 0 ? t("w.entries.persons.removeWithEntries", { name, count: n, joint: jointLabel() }) : t("w.entries.persons.remove", { name }),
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
        {t("w.entries.persons.intro", { joint: jointLabel() })}
      </p>
      <table className="grid">
        <thead>
          <tr>
            <th>{t("w.entries.persons.name")}</th>
            <th className="r">{t("w.entries.persons.entries")}</th>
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
                  <button className="icon danger" title={t("w.entries.persons.removeTitle")} onClick={() => remove(p.id, p.name)}>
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
        <input value={newName} placeholder={t("w.entries.persons.newPerson")} onChange={(e) => setNewName(e.target.value)} />
        <button className="primary" type="submit" disabled={!!nameError(newName)}>
          {t("w.entries.dialog.add")}
        </button>
      </form>
    </div>
  );
}
