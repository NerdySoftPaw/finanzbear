import { useContext, useMemo, useState } from "react";
import { payoff, payoffSchedule } from "../core";
import { PlanContext } from "../paperless";
import type { PayoffResult, PayoffStrategy, Project } from "../types";
import { money, formatLocale } from "../util";
import { AmountInput } from "./Fields";

const LABELS: Record<PayoffStrategy, { title: string; hint: string }> = {
  plan: { title: "Wie geplant", hint: "nur die regulären Raten" },
  avalanche: { title: "Lawine", hint: "höchster Zins zuerst – spart am meisten Zinsen" },
  snowball: { title: "Schneeball", hint: "kleinste Restschuld zuerst – schnelle Erfolge" },
};

const monthLabel = (m: string | null) => {
  if (!m) return "über 50 Jahre";
  const [y, mo] = m.split("-").map(Number);
  return new Date(y, mo - 1, 1).toLocaleDateString(formatLocale(), { month: "short", year: "numeric" });
};

const monthsBetween = (a: string | null, b: string | null) => {
  if (!a || !b) return 0;
  const [ya, ma] = a.split("-").map(Number);
  const [yb, mb] = b.split("-").map(Number);
  return (yb - ya) * 12 + (mb - ma);
};

/** Avalanche vs. snowball: extra money plus every freed rate goes to the next debt. */
export function Payoff({ project }: { project: Project }) {
  // 0 by default: then only the freed rates roll on to the next debt.
  const [extra, setExtra] = useState<number | null>(0);
  const createScenarioFrom = useContext(PlanContext)?.createScenarioFrom;
  /** The strategy as a scenario: its extra repayments recorded on the debts. */
  const asScenario = (strategy: PayoffStrategy) => {
    if (!createScenarioFrom) return;
    const add = payoffSchedule(project, extra ?? 0, strategy);
    const debts = project.debts.map((d) => {
      const mine = add.filter((x) => x.debt === d.id);
      if (mine.length === 0) return d;
      const extraPayments = { ...(d.extraPayments ?? {}) };
      for (const x of mine) extraPayments[x.date] = Math.round(((extraPayments[x.date] ?? 0) + x.amount) * 100) / 100;
      return { ...d, extraPayments };
    });
    const name = `${LABELS[strategy].title}${extra ? ` + ${money(extra)}/Monat` : ""}`;
    createScenarioFrom(name, { ...project, debts });
  };
  const [open, setOpen] = useState(false);
  const results = useMemo(
    () => (open ? (["plan", "avalanche", "snowball"] as const).map((s) => payoff(project, s === "plan" ? 0 : (extra ?? 0), s)) : []),
    [project, extra, open],
  );
  const base = results[0];
  const count = base?.order.length ?? 0;

  return (
    <section className="payoff" data-tour="payoff">
      <button className="link" onClick={() => setOpen(!open)}>
        {open ? "▾" : "▸"} Abbauplan: schneller schuldenfrei
      </button>
      {open && (
        <>
          <p className="muted small">
            Rechnet alle laufenden Kredite und Ratenzahlungen Monat für Monat durch. Bei Lawine und Schneeball fließt der Zusatzbetrag
            und jede frei gewordene Rate in die nächste Schuld.
          </p>
          <label className="field payoff-extra">
            <span>Zusätzlich pro Monat</span>
            <AmountInput allowEmpty value={extra} onChange={setExtra} />
          </label>
          {count === 0 ? (
            <p className="muted">Keine offenen Kredite oder Raten.</p>
          ) : (
            <div className="payoff-grid">
              {results.map((r) => (
                <PayoffColumn key={r.strategy} r={r} base={base} onScenario={createScenarioFrom ? () => asScenario(r.strategy) : undefined} />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function PayoffColumn({ r, base, onScenario }: { r: PayoffResult; base: PayoffResult; onScenario?: () => void }) {
  const faster = monthsBetween(r.debtFree, base.debtFree);
  const saved = Math.round((base.totalInterest - r.totalInterest) * 100) / 100;
  return (
    <div className="payoff-col">
      <strong>{LABELS[r.strategy].title}</strong>
      <span className="muted small">{LABELS[r.strategy].hint}</span>
      <div className="kv">
        <span>Schuldenfrei</span>
        <strong>{monthLabel(r.debtFree)}</strong>
      </div>
      <div className="kv">
        <span>Zinsen</span>
        <strong className="mono">{money(r.totalInterest)}</strong>
      </div>
      {r.strategy !== "plan" && (
        <p className="small">
          {faster > 0 ? `${faster} Monate früher` : "nicht früher"}
          {saved > 0 && ` · ${money(saved)} Zinsen gespart`}
        </p>
      )}
      {onScenario && r.strategy !== "plan" && (
        <button type="button" className="small" onClick={onScenario} title="Sondertilgungen der Strategie in einem Planspiel eintragen und mit der echten Planung vergleichen">
          Als Planspiel anlegen
        </button>
      )}
      <ol className="small payoff-order">
        {r.order.map((o) => (
          <li key={o.id}>
            {o.name} <span className="muted">{monthLabel(o.month)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
