import { useMemo } from "react";
import { findRecurring, isDuplicate, type Suggestion } from "../import/recurring";
import type { Account, Entry, Project } from "../types";
import { addDays, money, newId, todayIso } from "../util";
import { emptyAccount } from "../import/bookings";
import { endedEntries, expenseCandidates, fuelMismatches, moveOwner, ownerMismatches, priceChanges, refunds, salaryHints, toExpense, type PriceChange } from "../import/hints";
import { expectedPayments, insights } from "../core";
import type { Booking } from "../types";
import { isInternal, ownIds } from "../import/internal";
import { accountName as accountLabel, accountOwner, isMainAccount } from "../util";
import { dayMonth, intervalLabel } from "@finanzbear/core";
import { t } from "../i18n";

/** Regular payments in the bank data that are not in the plan yet. */
export function NewRecurring({ project, onChange }: { project: Project; onChange: (p: Project) => void }) {
  const found = useMemo(() => {
    const since = addDays(todayIso(), -200);
    const own = ownIds(project);
    const out: { account: string; s: Suggestion }[] = [];
    for (const account of new Set(project.bookings.map((b) => b.account))) {
      const ignored = new Set(project.accounts.find((a) => a.id === account)?.ignoredRecurring ?? []);
      const txs = project.bookings
        .filter(
          (b) =>
            b.account === account &&
            b.source !== "manual" &&
            b.date >= since &&
            (!b.matched || b.matched === "none") &&
            !isInternal(project, b, own),
        )
        .map((b) => ({ date: b.date, amount: b.amount, payee: b.payee, purpose: b.purpose }));
      for (const s of findRecurring(txs)) {
        if (s.kind === "debt" || ignored.has(s.key) || isDuplicate(s, project)) continue;
        out.push({ account, s });
      }
    }
    return out.sort((a, b) => b.s.amount - a.s.amount).slice(0, 6);
  }, [project]);
  const changes = useMemo(() => priceChanges(project), [project]);
  const auslagen = useMemo(() => expenseCandidates(project, todayIso()).slice(0, 6), [project]);
  const more = useMemo(() => {
    const today = todayIso();
    const own = ownIds(project);
    // A person's regular income on their accounts (largest recurring incoming payment).
    const recurringIncome = (person: string) => {
      const txs = project.bookings
        .filter(
          (b) =>
            accountOwner(project, b.account) === person &&
            b.amount > 0 &&
            b.date >= addDays(today, -200) &&
            !isInternal(project, b, own),
        )
        .map((b) => ({ date: b.date, amount: b.amount, payee: b.payee, purpose: b.purpose }));
      const best = findRecurring(txs)
        .filter((x) => x.kind === "income" && x.interval === "monthly")
        .sort((a, b) => b.amount - a.amount)[0];
      return best ? { amount: best.amount, payee: best.name } : null;
    };
    const categoryOf = (b: Booking) => {
      if (b.category) return b.category;
      const [kind, rest = ""] = (b.matched ?? "").split(/:(.*)/s);
      return kind === "cost" ? (project.costs.find((e) => e.id === rest.replace(/:[^:]*$/, ""))?.category ?? "") : "";
    };
    return {
      insights: insights(project),
      ended: endedEntries(project, today),
      salary: salaryHints(project, recurringIncome),
      fuel: fuelMismatches(project, expectedPayments(project, addDays(today, -75), today)),
      refunds: refunds(project, today, categoryOf).slice(0, 6),
      owners: ownerMismatches(project),
    };
  }, [project]);
  const anomalies = more.insights.anomalies.filter((a) => !(project.accounts.find((x) => x.id === a.account)?.ignoredRecurring ?? []).includes(`anomaly:${a.booking}`));
  const count = found.length + changes.length + auslagen.length + more.ended.length + more.salary.length + more.fuel.length + more.refunds.length + anomalies.length + more.insights.pace.length + more.owners.length;
  if (count === 0) return null;

  const accountName = (id: string) => accountLabel(project, id);
  const add = ({ account, s }: { account: string; s: Suggestion }) => {
    const entry: Entry = {
      id: newId(),
      name: s.name,
      amount: s.amount,
      interval: s.interval,
      startDate: s.lastDate,
      endDate: null,
      // Who pays = the account's owner; a further account is kept as the entry's account.
      owner: accountOwner(project, account),
      account: isMainAccount(project, account) ? null : account,
      category: s.category,
      note: t("w.entries.recurring.fromBank"),
    };
    onChange(s.kind === "income" ? { ...project, incomes: [...project.incomes, entry] } : { ...project, costs: [...project.costs, entry] });
  };
  const dismiss = (account: string, key: string) => {
    const acc: Account = project.accounts.find((a) => a.id === account) ?? emptyAccount(account);
    onChange({ ...project, accounts: [...project.accounts.filter((a) => a.id !== account), { ...acc, ignoredRecurring: [...(acc.ignoredRecurring ?? []), key] }] });
  };
  const ignore = ({ account, s }: { account: string; s: Suggestion }) => dismiss(account, s.key);
  const adopt = (c: PriceChange) => {
    const list = c.kind === "cost" ? "costs" : "incomes";
    onChange({ ...project, [list]: project[list].map((e) => (e.id === c.entry.id ? { ...e, amount: c.amount } : e)) });
  };
  const personName = (id: string) => project.persons.find((p) => p.id === id)?.name ?? id;
  const setBooking = (id: string, patch: Partial<Booking>) => onChange({ ...project, bookings: project.bookings.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  const endEntry = (kind: "cost" | "income", id: string, end: string) => {
    const list = kind === "cost" ? "costs" : "incomes";
    onChange({ ...project, [list]: project[list].map((e) => (e.id === id ? { ...e, endDate: end } : e)) });
  };
  const row = (key: string, title: React.ReactNode, sub: React.ReactNode, amount: string | null, actions: React.ReactNode) => (
    <div key={key} className="recurring-row">
      <div className="booking-main">
        <strong>{title}</strong>
        <span className="muted small">{sub}</span>
      </div>
      {amount ? <strong className="mono">{amount}</strong> : <span />}
      {actions}
    </div>
  );
  const fmt = (d: string) => dayMonth(d);

  return (
    <div className="card new-recurring" data-tour="new-recurring">
      <h3>{t("w.entries.recurring.title")}</h3>
      {more.insights.pace.length > 0 && <h4 className="form-h">{t("w.entries.recurring.paceHead")}</h4>}
      {more.insights.pace.map((p) =>
        row(
          `pace:${p.category}`,
          p.category,
          t("w.entries.recurring.pace", { used: Math.round(p.used * 100), elapsed: Math.round(p.elapsed * 100), projected: money(p.projected), budget: money(p.budget) }),
          money(p.spent),
          <span />,
        ),
      )}
      {anomalies.length > 0 && <h4 className="form-h">{t("w.entries.recurring.anomalyHead")}</h4>}
      {anomalies.map((a) =>
        row(
          `anomaly:${a.booking}`,
          a.payee || t("w.entries.recurring.booking"),
          a.kind === "duplicate"
            ? t("w.entries.recurring.duplicate", { date: fmt(a.date) })
            : t("w.entries.recurring.unusual", { typical: money(a.typical ?? 0), date: fmt(a.date) }),
          money(-a.amount),
          <button className="icon" title={t("w.entries.recurring.fine")} onClick={() => dismiss(a.account, `anomaly:${a.booking}`)}>
            ✓
          </button>,
        ),
      )}
      {more.owners.length > 0 && <h4 className="form-h">{t("w.entries.recurring.ownerHead")}</h4>}
      {more.owners.map((o) =>
        row(
          o.key,
          o.name,
          t("w.entries.recurring.owner", { planned: accountName(o.planned), count: o.count, account: accountName(o.account), date: fmt(o.lastDate) }),
          null,
          <>
            <button className="primary small" onClick={() => onChange(moveOwner(project, o.kind, o.id, o.account))}>
              {t("w.entries.recurring.moveTo", { account: accountName(o.account) })}
            </button>
            <button className="icon" title={t("w.entries.recurring.keep")} onClick={() => dismiss(o.account, o.key)}>
              ✕
            </button>
          </>,
        ),
      )}
      {more.salary.length > 0 && <h4 className="form-h">{t("w.entries.recurring.salaryHead")}</h4>}
      {more.salary.map((h) =>
        row(
          h.key,
          t("w.entries.recurring.incomeOf", { name: personName(h.person) }),
          t("w.entries.recurring.salary", { amount: money(h.amount), payee: h.payee, planned: money(h.planned) }),
          money(h.amount),
          <>
            <button
              className="primary small"
              onClick={() =>
                h.entry
                  ? onChange({ ...project, incomes: project.incomes.map((e) => (e.id === h.entry!.id ? { ...e, amount: Math.round((h.amount - (h.planned - e.amount)) * 100) / 100 } : e)) })
                  : onChange({
                      ...project,
                      incomes: [
                        ...project.incomes,
                        { id: newId(), name: h.payee || t("w.entries.recurring.salaryName"), amount: h.amount, interval: "monthly", startDate: todayIso(), endDate: null, owner: h.person, category: "", note: t("w.entries.recurring.fromBank") },
                      ],
                    })
              }
            >
              {t("w.entries.recurring.adopt")}
            </button>
            <button className="icon" title={t("w.entries.recurring.ignore")} onClick={() => dismiss(h.person, h.key)}>
              ✕
            </button>
          </>,
        ),
      )}
      {more.ended.length > 0 && <h4 className="form-h">{t("w.entries.recurring.endedHead")}</h4>}
      {more.ended.map((e) =>
        row(
          e.key,
          e.entry.name,
          t("w.entries.recurring.ended", { date: fmt(e.lastDate) }),
          money(e.entry.amount),
          <>
            <button className="primary small" onClick={() => endEntry(e.kind, e.entry.id, e.lastDate)}>
              {t("w.entries.recurring.endInPlan")}
            </button>
            <button className="icon" title={t("w.entries.recurring.continues")} onClick={() => dismiss(e.account, e.key)}>
              ✕
            </button>
          </>,
        ),
      )}
      {more.fuel.length > 0 && <h4 className="form-h">{t("w.entries.recurring.fuelHead")}</h4>}
      {more.fuel.map((f) =>
        row(
          f.key,
          f.name,
          t(f.debited > f.recorded ? "w.entries.recurring.fuelMissing" : "w.entries.recurring.fuelExtra", { debited: money(f.debited), date: fmt(f.date), recorded: money(f.recorded) }),
          money(f.debited - f.recorded),
          <button className="icon" title={t("w.entries.recurring.fine")} onClick={() => dismiss(f.account, f.key)}>
            ✓
          </button>,
        ),
      )}
      {more.refunds.length > 0 && <h4 className="form-h">{t("w.entries.recurring.refundHead")}</h4>}
      {more.refunds.map((r) =>
        row(
          `refund:${r.booking.id}`,
          r.booking.payee || r.booking.purpose,
          t("w.entries.recurring.refund", { date: fmt(r.original.date), amount: money(-r.original.amount), category: r.category }),
          `+${money(r.booking.amount)}`,
          <>
            <button className="primary small" onClick={() => setBooking(r.booking.id, { category: r.category, note: t("w.entries.recurring.refundNote") })}>
              {t("w.entries.recurring.asRefund")}
            </button>
            <button className="icon" title={t("w.entries.recurring.noRefund")} onClick={() => setBooking(r.booking.id, { matched: "none" })}>
              ✕
            </button>
          </>,
        ),
      )}
      {changes.length > 0 && <h4 className="form-h">{t("w.entries.recurring.changedHead")}</h4>}
      {changes.map((c) => (
        <div key={c.key} className="recurring-row">
          <div className="booking-main">
            <strong>{c.entry.name}</strong>
            <span className="muted small">
              {t("w.entries.recurring.changed", { amount: money(c.amount), planned: money(c.entry.amount), diff: `${c.amount > c.entry.amount ? "+" : "−"}${money(Math.abs(c.amount - c.entry.amount))}` })}
            </span>
          </div>
          <strong className="mono">{money(c.amount)}</strong>
          <button className="primary small" onClick={() => adopt(c)}>
            {t("w.entries.recurring.adoptInPlan")}
          </button>
          <button className="icon" title={t("w.entries.recurring.ignore")} onClick={() => dismiss(c.account, c.key)}>
            ✕
          </button>
        </div>
      ))}
      {auslagen.length > 0 && <h4 className="form-h">{t("w.entries.recurring.expenseHead")}</h4>}
      {auslagen.map((b) => (
        <div key={b.id} className="recurring-row">
          <div className="booking-main">
            <strong>{b.payee || b.purpose}</strong>
            <span className="muted small">
              {t("w.entries.recurring.expense", { category: b.category, name: personName(b.account), date: fmt(b.date) })}
            </span>
          </div>
          <strong className="mono">{money(-b.amount)}</strong>
          <button className="primary small" onClick={() => onChange(toExpense(project, b))}>
            {t("w.entries.recurring.asExpense")}
          </button>
          <button
            className="icon"
            title={t("w.entries.recurring.noExpense")}
            onClick={() => onChange({ ...project, bookings: project.bookings.map((x) => (x.id === b.id ? { ...x, matched: "none" } : x)) })}
          >
            ✕
          </button>
        </div>
      ))}
      {found.length > 0 && <h4 className="form-h">{t("w.entries.recurring.foundHead")}</h4>}
      {found.map((f) => (
        <div key={`${f.account}:${f.s.key}`} className="recurring-row">
          <div className="booking-main">
            <strong>{f.s.name}</strong>
            <span className="muted small">
              {t(f.s.kind === "income" ? "w.entries.recurring.foundIncome" : "w.entries.recurring.foundCost", { interval: intervalLabel(f.s.interval), count: f.s.count, account: accountName(f.account) })}
            </span>
          </div>
          <strong className="mono">{money(f.s.amount)}</strong>
          <button className="primary small" onClick={() => add(f)}>
            {t("w.entries.recurring.toPlan")}
          </button>
          <button className="icon" title={t("w.entries.recurring.ignore")} onClick={() => ignore(f)}>
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
