// "Zuordnungsregeln": list, edit, delete and apply the assignment rules (Konten tab).
import { useMemo, useState } from "react";
import { applyRules, ruleHits } from "../core";
import { targetName } from "../import/rules";
import type { Project, Rule } from "../types";
import { t } from "../i18n";
import { newId } from "../util";
import { Sheet } from "./SavingsList";
import { accountName as accountLabel, accountOptions } from "../util";

const emptyRule = (): Rule => ({ id: newId(), target: "", account: "", payee: "", iban: "", purpose: "", tolerance: 0.3, createdBy: "" });

export function Rules({ project, onChange, onNotice }: { project: Project; onChange: (p: Project) => void; onNotice: (msg: string) => void }) {
  const rules = project.rules ?? [];
  const [editing, setEditing] = useState<Rule | null>(null);
  const accountName = (id: string) => accountLabel(project, id);
  // How many bookings a rule describes (assigned or not) – shows whether it works.
  const hits = useMemo(() => new Map(Object.entries(ruleHits({ ...project, rules }))), [rules, project]);

  const save = (r: Rule) => {
    const next = { ...project, rules: [...rules.filter((x) => x.id !== r.id), r] };
    onChange(applyRules(next) ?? next);
    setEditing(null);
  };
  const remove = (r: Rule) => {
    onChange({ ...project, rules: rules.filter((x) => x.id !== r.id) });
    setEditing(null);
  };
  const applyNow = () => {
    const before = project.bookings.filter((b) => b.matched).length;
    const next = applyRules(project);
    if (!next) return onNotice(t("w.accounts.rules.noneMatch"));
    onChange(next);
    const n = next.bookings.filter((b) => b.matched).length - before;
    onNotice(t("w.accounts.rules.applied", { count: n }));
  };

  return (
    <details className="card rules-card">
      <summary>
        <strong>{t("w.accounts.rules.title")}</strong> <span className="muted small">{rules.length ? t("w.accounts.rules.active", { count: rules.length }) : t("w.accounts.rules.none")}</span>
      </summary>
      <p className="muted small">
        {t("w.accounts.rules.intro")}
      </p>
      {rules.length > 0 && (
        <ul className="rules-list">
          {rules
            .slice()
            .sort((a, b) => targetName(project, a.target).localeCompare(targetName(project, b.target)))
            .map((r) => (
              <li key={r.id}>
                <button type="button" className="rule-row" onClick={() => setEditing(r)}>
                  <span>
                    <strong>{r.iban ? t("w.accounts.rules.iban", { iban: r.iban }) : t("w.accounts.rules.payee", { payee: r.payee })}</strong>
                    {r.purpose ? <span className="muted"> {t("w.accounts.rules.purpose", { purpose: r.purpose })}</span> : null} → {targetName(project, r.target)}
                  </span>
                  <span className="muted small">
                    {r.account ? accountName(r.account) : t("w.accounts.rules.allAccounts")} · ±{Math.round(r.tolerance * 100)} % · {t("w.accounts.bookings", { count: hits.get(r.id) ?? 0 })}
                  </span>
                </button>
              </li>
            ))}
        </ul>
      )}
      <div className="row-buttons">
        <button type="button" onClick={() => setEditing(emptyRule())}>
          {t("w.accounts.rules.add")}
        </button>
        {rules.length > 0 && (
          <button type="button" onClick={applyNow}>
            {t("w.accounts.rules.applyNow")}
          </button>
        )}
      </div>
      {editing && (
        <RuleDialog
          project={project}
          initial={editing}
          isNew={!rules.some((r) => r.id === editing.id)}
          onSave={save}
          onDelete={remove}
          onClose={() => setEditing(null)}
          accountName={accountName}
        />
      )}
    </details>
  );
}

function RuleDialog({
  project,
  initial,
  isNew,
  onSave,
  onDelete,
  onClose,
  accountName,
}: {
  project: Project;
  initial: Rule;
  isNew: boolean;
  onSave: (r: Rule) => void;
  onDelete: (r: Rule) => void;
  onClose: () => void;
  accountName: (id: string) => string;
}) {
  const [r, setR] = useState(initial);
  const set = (patch: Partial<Rule>) => setR((x) => ({ ...x, ...patch }));
  const valid = !!r.target && (!!r.payee.trim() || r.iban.replace(/\s/g, "").length >= 15);
  const targets: { value: string; label: string }[] = [
    ...project.costs.filter((e) => e.interval !== "once").map((e) => ({ value: `cost:${e.id}`, label: t("w.accounts.target.cost", { name: e.name }) })),
    ...project.incomes.map((e) => ({ value: `income:${e.id}`, label: t("w.accounts.target.income", { name: e.name }) })),
    ...project.debts.map((d) => ({ value: `debt:${d.id}`, label: t("w.accounts.target.debt", { name: d.name }) })),
  ];
  const accounts = accountOptions(project).map((o) => o.value);
  return (
    <Sheet title={isNew ? t("w.accounts.rules.new") : t("w.accounts.rules.edit")} submit={t("w.accounts.save")} valid={valid} onClose={onClose} onSubmit={() => onSave({ ...r, payee: r.payee.trim(), iban: r.iban.replace(/\s/g, "").toUpperCase(), purpose: r.purpose.trim() })}>
      <label className="field">
        <span>{t("w.accounts.rules.belongsTo")}</span>
        <select value={r.target} onChange={(e) => set({ target: e.target.value })}>
          <option value="">{t("w.accounts.rules.chooseEntry")}</option>
          <option value="none">{t("w.accounts.rules.nothing")}</option>
          {targets.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>{t("w.accounts.rules.payeeContains")}</span>
        <input value={r.payee} placeholder={t("w.accounts.rules.payeePlaceholder")} onChange={(e) => set({ payee: e.target.value })} />
      </label>
      <label className="field">
        <span>{t("w.accounts.rules.orIban")}</span>
        <input value={r.iban} placeholder="DE…" onChange={(e) => set({ iban: e.target.value })} />
      </label>
      <label className="field">
        <span>{t("w.accounts.rules.purposeContains")}</span>
        <input value={r.purpose} onChange={(e) => set({ purpose: e.target.value })} />
      </label>
      <div className="form-row">
        <label className="field">
          <span>{t("w.accounts.account")}</span>
          <select value={r.account} onChange={(e) => set({ account: e.target.value })}>
            <option value="">{t("w.accounts.rules.allAccounts")}</option>
            {accounts.map((a) => (
              <option key={a} value={a}>
                {accountName(a)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t("w.accounts.rules.tolerance")}</span>
          <select value={String(r.tolerance)} onChange={(e) => set({ tolerance: Number(e.target.value) })}>
            {[0.05, 0.1, 0.3, 0.5, 1].map((v) => (
              <option key={v} value={String(v)}>
                ±{Math.round(v * 100)} %
              </option>
            ))}
          </select>
        </label>
      </div>
      {!isNew && (
        <button type="button" className="link danger-link" onClick={() => onDelete(r)}>
          {t("w.accounts.rules.delete")}
        </button>
      )}
    </Sheet>
  );
}
