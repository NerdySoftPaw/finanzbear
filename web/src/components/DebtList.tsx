import { confirmDialog } from "../platform";
import { useState } from "react";
import type { Debt, Project, Summary } from "../types";
import { JOINT } from "../types";
import { intervalLabel } from "@finanzbear/core";
import { fmtDate, money, ownerOptions, formatLocale } from "../util";
import { t } from "../i18n";
import { DebtDialog, newDebt } from "./DebtDialog";
import { PaymentPlan } from "./PaymentPlan";
import { DocCount } from "./Documents";
import { EmptyState } from "./Mascot";
import { Payoff } from "./Payoff";
import { Refinance } from "./Refinance";
import { Afford } from "./Afford";

export function DebtList({
  project,
  summary,
  onChange,
}: {
  project: Project;
  summary: Summary | null;
  onChange: (debts: Debt[]) => void;
}) {
  const owners = ownerOptions(project);
  const [ownerFilter, setOwnerFilter] = useState("all");
  const [providerFilter, setProviderFilter] = useState("all");
  const [editing, setEditing] = useState<Debt | null>(null);
  const [refinancing, setRefinancing] = useState(false);
  const [affording, setAffording] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());

  const providers = [...new Set(project.debts.map((d) => d.provider.trim() || "Sonstiges"))].sort();
  const plans = new Map(summary?.debts.map((s) => [s.id, s]) ?? []);
  const save = (d: Debt) => {
    const exists = project.debts.some((x) => x.id === d.id);
    onChange(exists ? project.debts.map((x) => (x.id === d.id ? d : x)) : [...project.debts, d]);
    setEditing(null);
  };
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const groups = owners
    .map((o) => ({
      ...o,
      debts: project.debts.filter(
        (d) =>
          (plans.get(d.id)?.owner ?? d.owner) === o.value &&
          (ownerFilter === "all" || ownerFilter === o.value) &&
          (providerFilter === "all" || (d.provider.trim() || "Sonstiges") === providerFilter),
      ),
    }))
    .filter((g) => g.debts.length > 0);

  const all = summary?.debts ?? [];
  const totalLeft = all.reduce((a, d) => a + d.plan.remaining, 0);
  const interestLeft = all.reduce((a, d) => a + Math.max(0, d.plan.remainingPayable - d.plan.remaining), 0);
  const lastEnd = all.map((d) => d.plan.endDate).filter((x): x is string => !!x).sort().pop() ?? null;
  const perInterval = (d: Debt) => `${money(d.rate)} ${d.interval ? intervalLabel(d.interval) : ""}`.trim();
  const providerLabel = (p: string) => (p === "Sonstiges" ? t("w.planning.providerOther") : p);
  const ownerLabel = (o: { value: string; label: string }) => (o.value === JOINT ? t("w.planning.joint") : o.label);
  const monthYear = (iso?: string | null) => (iso ? `${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "–");

  return (
    <div className="panel debts-view">
      {project.debts.length > 0 && summary && (
        <div className="page-hero tone-debt">
          <div className="eyebrow">{t("w.planning.debts.totalLeft")}</div>
          <div className="page-hero-value mono">{money(totalLeft)}</div>
          <div className="muted">
            {t("w.planning.debts.perMonth", { amount: money(summary.totalDebt) })}
            {lastEnd && ` · ${t("w.planning.debts.debtFree", { date: fmtDate(lastEnd) })}`}
            {interestLeft >= 0.01 && ` · ${t("w.planning.debts.interestLeft", { amount: money(interestLeft) })}`}
          </div>
        </div>
      )}

      <div className="panel-head" data-tour="debt-add">
        <div className="chips">
          <button className={ownerFilter === "all" ? "chip active" : "chip"} onClick={() => setOwnerFilter("all")}>
            {t("w.planning.all")}
          </button>
          {owners.map((o) => (
            <button key={o.value} className={ownerFilter === o.value ? "chip active" : "chip"} onClick={() => setOwnerFilter(o.value)}>
              {ownerLabel(o)}
            </button>
          ))}
          {providers.length > 1 && (
            <select className="chip-select" value={providerFilter} onChange={(e) => setProviderFilter(e.target.value)}>
              <option value="all">{t("w.planning.debts.allProviders")}</option>
              {providers.map((p) => (
                <option key={p} value={p}>
                  {providerLabel(p)}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="row-buttons">
          <button onClick={() => setAffording(true)} title={t("w.planning.debts.affordTitle")}>
            {t("w.planning.debts.afford")}
          </button>
          {project.debts.length > 0 && summary && (
            <button onClick={() => setRefinancing(true)} title={t("w.planning.debts.refinanceTitle")}>
              {t("w.planning.debts.refinance")}
            </button>
          )}
          <button className="primary" onClick={() => setEditing(newDebt(project, ownerFilter !== "all" ? ownerFilter : undefined))}>
            {t("w.planning.debts.add")}
          </button>
        </div>
      </div>

      {groups.length === 0 && (
        <EmptyState>{t("w.planning.debts.empty")}</EmptyState>
      )}

      {affording && (
        <Afford
          project={project}
          onClose={() => setAffording(false)}
          onAdd={(d) => {
            onChange([...project.debts, d]);
            setAffording(false);
          }}
        />
      )}
      {refinancing && summary && (
        <Refinance project={project} summaryRemaining={new Map(summary.debts.map((d) => [d.id, d.plan.remaining]))} onClose={() => setRefinancing(false)} />
      )}

      {groups.map((g) => {
        const sum = g.debts.reduce(
          (a, d) => {
            const s = plans.get(d.id);
            return { due: a.due + (s?.refMonthPayment ?? 0), left: a.left + (s?.plan.remaining ?? 0) };
          },
          { due: 0, left: 0 },
        );
        return (
          <section key={g.value} className="debt-group">
            <div className="group-head">
              <span className="eyebrow">{ownerLabel(g)}</span>
              <span className="muted small">
                {t("w.planning.debts.inRefMonth", { amount: money(sum.due) })} · <strong className="mono">{money(sum.left)}</strong> {t("w.planning.debts.open")}
              </span>
            </div>
            {g.debts.map((d) => {
              const s = plans.get(d.id);
              const plan = s?.plan;
              const isOpen = open.has(d.id);
              const done = !!plan && plan.openCount === 0;
              const progress = plan && plan.totalPayable > 0 ? Math.min(1, plan.paidAmount / plan.totalPayable) : 0;
              const status = !plan
                ? null
                : done
                  ? { cls: "ok", text: t("w.planning.debts.paidOff") }
                  : plan.warning
                    ? { cls: "bad", text: plan.warning }
                    : plan.openCount <= 3
                      ? { cls: "ok", text: t("w.planning.debts.soonPaidOff") }
                      : null;
              return (
                <div key={d.id} className={`debt-card ${done ? "done" : ""} ${isOpen ? "open" : ""}`} data-tour={d.id === groups[0]?.debts[0]?.id ? "debt-card" : undefined}>
                  <button className="debt-head" onClick={() => toggle(d.id)} aria-expanded={isOpen}>
                    <span className="debt-line">
                      <strong className="debt-name">
                        {d.name} <DocCount docs={d.documents} />
                      </strong>
                      <strong className="mono">{money(plan?.remaining ?? 0)}</strong>
                    </span>
                    <span className="bar debt-bar">
                      <span style={{ width: `${progress * 100}%` }} />
                    </span>
                    <span className="debt-line muted small">
                      <span>
                        {[providerLabel(d.provider || "Sonstiges"), perInterval(d), d.interestRate > 0 ? `${d.interestRate.toLocaleString(formatLocale())} %` : s?.kindLabel].filter(Boolean).join(" · ")}
                      </span>
                      <span>{t("w.planning.debts.until", { date: monthYear(plan?.endDate) })}</span>
                    </span>
                    <span className="debt-line small">
                      <span className="debt-status">
                        {status && <span className={`badge ${status.cls}`}>{status.text}</span>}
                        {plan?.nextDue && <span className="muted">{t("w.planning.debts.nextRate", { date: fmtDate(plan.nextDue) })}</span>}
                      </span>
                      <span className="chev">{isOpen ? "▾" : "›"}</span>
                    </span>
                  </button>
                  {isOpen && (
                    <div className="debt-detail">
                      <div className="kv-grid">
                        <div className="kv">
                          <span>{t("w.planning.debts.refMonth")}</span>
                          <strong className="mono">{money(s?.refMonthPayment ?? 0)}</strong>
                        </div>
                        <div className="kv">
                          <span>{t("w.planning.debts.openRates")}</span>
                          <strong>
                            {plan?.openCount ?? 0} / {plan?.payments.length ?? 0}
                          </strong>
                        </div>
                        <div className="kv">
                          <span>{t("w.planning.debts.end")}</span>
                          <strong>{fmtDate(plan?.endDate)}</strong>
                        </div>
                        {d.kind === "loan" && (
                          <div className="kv">
                            <span>{t("w.planning.debts.totalInterest")}</span>
                            <strong className="mono">{money(plan?.totalInterest ?? 0)}</strong>
                          </div>
                        )}
                      </div>
                      <div className="debt-actions">
                        <button onClick={() => setEditing(d)}>{t("w.planning.edit")}</button>
                        <button
                          className="danger-button"
                          onClick={async () => {
                            if (await confirmDialog(t("w.planning.debts.confirmDelete", { name: d.name }))) onChange(project.debts.filter((x) => x.id !== d.id));
                          }}
                        >
                          {t("w.planning.delete")}
                        </button>
                      </div>
                      {plan && (
                        <PaymentPlan
                          debt={d}
                          plan={plan}
                          matched={new Set(project.matches.filter((m) => m.id.startsWith(`debt:${d.id}:`)).map((m) => m.id.split(":")[2]))}
                          allowance={summary?.contracts[d.id]?.extraAllowance ?? null}
                          onChange={(nd) => onChange(project.debts.map((x) => (x.id === nd.id ? nd : x)))}
                        />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}

      {project.debts.length > 0 && <Payoff project={project} />}

      {editing && <DebtDialog project={project} initial={editing} contractStatus={summary?.contracts[editing.id]} onSave={save} onClose={() => setEditing(null)} />}
    </div>
  );
}
