import { useEffect, useState } from "react";
import { compute } from "../core";
import type { Project, Savings } from "../types";
import { addMonths, money, newId, todayIso } from "../util";
import { i18n, monthName as coreMonthName, type Lang } from "@finanzbear/core";
import { lang, t } from "../i18n";
import { AmountInput } from "./Fields";
import { Mascot } from "./Mascot";

const DAYS = 7;
const dismissKey = (planId: string, month: string) => `finanzbear.rest.${planId}.${month}`;

/** First days of a month: what was left over last month per person, and save it with one click. */
export function RestCard({ planId, project, onChange }: { planId: string; project: Project; onChange: (p: Partial<Project>) => void }) {
  const today = todayIso();
  const prev = addMonths(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
  const prevM = Number(prev.slice(5, 7));
  const monthName = coreMonthName(prevM);
  const [rest, setRest] = useState<{ id: string; name: string; rest: number }[] | null>(null);
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(dismissKey(planId, prev)) === "1";
    } catch {
      return false;
    }
  });
  const active = Number(today.slice(8, 10)) <= DAYS && !hidden && project.savings.length > 0;
  useEffect(() => {
    if (!active) return;
    let alive = true;
    compute({ ...project, referenceMonth: prev }).then((s) => alive && setRest(s.persons.map((p) => ({ id: p.id, name: p.name, rest: p.rest }))));
    return () => {
      alive = false;
    };
    // Last month's figures only change with the plan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, project.costs, project.incomes, project.debts, project.savings, project.transfers]);
  if (!active || !rest) return null;
  // Note on the deposit; also how an already saved rest is recognised (in either language).
  const noteIn = (l: Lang, name: string) => i18n.t(l, "w.planning.rest.note", { month: coreMonthName(prevM, l), name });
  const note = (name: string) => noteIn(lang(), name);
  const saved = (name: string) => [noteIn("de", name), noteIn("en", name)];
  const open = rest.filter((r) => r.rest >= 10 && !project.savings.some((s) => Object.values(s.transactions ?? {}).some((tx) => saved(r.name).includes(tx.note))));
  if (open.length === 0) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(dismissKey(planId, prev), "1");
    } catch {
      /* ignore */
    }
    setHidden(true);
  };
  return (
    <div className="card rest-card">
      <div className="mascot-row">
        <Mascot pose="piggy" size={56} />
        <div>
          <h3>{t("w.planning.rest.title", { month: monthName })}</h3>
          <p className="muted small">{t("w.planning.rest.hint")}</p>
        </div>
        <button className="icon" title={t("w.planning.rest.dismiss")} onClick={dismiss}>
          ✕
        </button>
      </div>
      {open.map((r) => (
        <RestRow
          key={r.id}
          name={r.name}
          rest={r.rest}
          savings={project.savings.filter((s) => s.owner === r.id || s.owner === "joint")}
          onSave={(id, amount) =>
            onChange({
              savings: project.savings.map((s) =>
                s.id === id ? { ...s, transactions: { ...(s.transactions ?? {}), [newId()]: { date: today, amount, note: note(r.name) } } } : s,
              ),
            })
          }
        />
      ))}
    </div>
  );
}

function RestRow({ name, rest, savings, onSave }: { name: string; rest: number; savings: Savings[]; onSave: (id: string, amount: number) => void }) {
  // Accounts with a goal first.
  const sorted = [...savings].sort((a, b) => Number(!!b.goalAmount) - Number(!!a.goalAmount));
  const [target, setTarget] = useState(sorted[0]?.id ?? "");
  const [amount, setAmount] = useState<number | null>(Math.floor(rest));
  if (sorted.length === 0) return null;
  return (
    <div className="rest-row">
      <span>
        <strong>{name}</strong> <span className="muted small">{t("w.planning.rest.left", { amount: money(rest) })}</span>
      </span>
      <AmountInput value={amount} onChange={setAmount} />
      <select value={target} onChange={(e) => setTarget(e.target.value)}>
        {sorted.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <button className="primary small" disabled={!amount || amount <= 0} onClick={() => amount && onSave(target, amount)}>
        {t("w.planning.savings.deposit")}
      </button>
    </div>
  );
}
