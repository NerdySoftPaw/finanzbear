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

const INTERVAL: Record<string, string> = {
  weekly: "wöchentlich",
  biweekly: "2-wöchentlich",
  monthly: "monatlich",
  bimonthly: "2-monatlich",
  quarterly: "vierteljährlich",
  halfyearly: "halbjährlich",
  yearly: "jährlich",
};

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
      note: "aus den Bankdaten",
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
  const fmt = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.`;

  return (
    <div className="card new-recurring" data-tour="new-recurring">
      <h3>Taler hat etwas gefunden</h3>
      {more.insights.pace.length > 0 && <h4 className="form-h">Budget läuft schneller als der Monat</h4>}
      {more.insights.pace.map((p) =>
        row(
          `pace:${p.category}`,
          p.category,
          `${Math.round(p.used * 100)} % des Budgets nach ${Math.round(p.elapsed * 100)} % des Monats · so geht's weiter: ca. ${money(p.projected)} von ${money(p.budget)}`,
          money(p.spent),
          <span />,
        ),
      )}
      {anomalies.length > 0 && <h4 className="form-h">Auffällig</h4>}
      {anomalies.map((a) =>
        row(
          `anomaly:${a.booking}`,
          a.payee || "Buchung",
          a.kind === "duplicate"
            ? `zweimal derselbe Betrag kurz hintereinander (${fmt(a.date)}) – doppelt abgebucht?`
            : `sonst meist ${money(a.typical ?? 0)} – diesmal deutlich mehr (${fmt(a.date)})`,
          money(-a.amount),
          <button className="icon" title="Passt so" onClick={() => dismiss(a.account, `anomaly:${a.booking}`)}>
            ✓
          </button>,
        ),
      )}
      {more.owners.length > 0 && <h4 className="form-h">Läuft über ein anderes Konto</h4>}
      {more.owners.map((o) =>
        row(
          o.key,
          o.name,
          `im Plan bei ${accountName(o.planned)}, zuletzt ${o.count}× von ${accountName(o.account)} (${fmt(o.lastDate)})`,
          null,
          <>
            <button className="primary small" onClick={() => onChange(moveOwner(project, o.kind, o.id, o.account))}>
              Auf {accountName(o.account)} umstellen
            </button>
            <button className="icon" title="So lassen" onClick={() => dismiss(o.account, o.key)}>
              ✕
            </button>
          </>,
        ),
      )}
      {more.salary.length > 0 && <h4 className="form-h">Einkommen anders als im Plan</h4>}
      {more.salary.map((h) =>
        row(
          h.key,
          `Einkommen ${personName(h.person)}`,
          `kommt regelmäßig mit ${money(h.amount)} (${h.payee}) – im Plan: ${money(h.planned)}. Davon hängt auch der Anteil am Gemeinschaftskonto ab.`,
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
                        { id: newId(), name: h.payee || "Gehalt", amount: h.amount, interval: "monthly", startDate: todayIso(), endDate: null, owner: h.person, category: "", note: "aus den Bankdaten" },
                      ],
                    })
              }
            >
              Übernehmen
            </button>
            <button className="icon" title="Ignorieren" onClick={() => dismiss(h.person, h.key)}>
              ✕
            </button>
          </>,
        ),
      )}
      {more.ended.length > 0 && <h4 className="form-h">Nicht mehr abgebucht</h4>}
      {more.ended.map((e) =>
        row(
          e.key,
          e.entry.name,
          `zuletzt am ${fmt(e.lastDate)} – gekündigt oder anderes Konto?`,
          money(e.entry.amount),
          <>
            <button className="primary small" onClick={() => endEntry(e.kind, e.entry.id, e.lastDate)}>
              Im Plan beenden
            </button>
            <button className="icon" title="Läuft weiter" onClick={() => dismiss(e.account, e.key)}>
              ✕
            </button>
          </>,
        ),
      )}
      {more.fuel.length > 0 && <h4 className="form-h">Tankkarte stimmt nicht</h4>}
      {more.fuel.map((f) =>
        row(
          f.key,
          f.name,
          `abgebucht ${money(f.debited)} am ${fmt(f.date)}, erfasst ${money(f.recorded)} – ${f.debited > f.recorded ? "fehlt ein Tankvorgang?" : "ein Tankvorgang zu viel erfasst?"}`,
          money(f.debited - f.recorded),
          <button className="icon" title="Passt so" onClick={() => dismiss(f.account, f.key)}>
            ✓
          </button>,
        ),
      )}
      {more.refunds.length > 0 && <h4 className="form-h">Rückerstattung?</h4>}
      {more.refunds.map((r) =>
        row(
          `refund:${r.booking.id}`,
          r.booking.payee || r.booking.purpose,
          `Geld zurück zum Kauf vom ${fmt(r.original.date)} (${money(-r.original.amount)}) – zählt dann gegen „${r.category}“`,
          `+${money(r.booking.amount)}`,
          <>
            <button className="primary small" onClick={() => setBooking(r.booking.id, { category: r.category, note: "Erstattung" })}>
              Als Erstattung
            </button>
            <button className="icon" title="Keine Erstattung" onClick={() => setBooking(r.booking.id, { matched: "none" })}>
              ✕
            </button>
          </>,
        ),
      )}
      {changes.length > 0 && <h4 className="form-h">Betrag geändert</h4>}
      {changes.map((c) => (
        <div key={c.key} className="recurring-row">
          <div className="booking-main">
            <strong>{c.entry.name}</strong>
            <span className="muted small">
              die letzten zwei Buchungen: {money(c.amount)} statt {money(c.entry.amount)} ({c.amount > c.entry.amount ? "+" : "−"}
              {money(Math.abs(c.amount - c.entry.amount))})
            </span>
          </div>
          <strong className="mono">{money(c.amount)}</strong>
          <button className="primary small" onClick={() => adopt(c)}>
            Im Plan übernehmen
          </button>
          <button className="icon" title="Ignorieren" onClick={() => dismiss(c.account, c.key)}>
            ✕
          </button>
        </div>
      ))}
      {auslagen.length > 0 && <h4 className="form-h">Auslage für den Haushalt?</h4>}
      {auslagen.map((b) => (
        <div key={b.id} className="recurring-row">
          <div className="booking-main">
            <strong>{b.payee || b.purpose}</strong>
            <span className="muted small">
              {b.category} · bezahlt von {personName(b.account)} am {b.date.slice(8, 10)}.{b.date.slice(5, 7)}.
            </span>
          </div>
          <strong className="mono">{money(-b.amount)}</strong>
          <button className="primary small" onClick={() => onChange(toExpense(project, b))}>
            Als Auslage
          </button>
          <button
            className="icon"
            title="Keine Auslage"
            onClick={() => onChange({ ...project, bookings: project.bookings.map((x) => (x.id === b.id ? { ...x, matched: "none" } : x)) })}
          >
            ✕
          </button>
        </div>
      ))}
      {found.length > 0 && <h4 className="form-h">Neu erkannt – noch nicht im Plan</h4>}
      {found.map((f) => (
        <div key={`${f.account}:${f.s.key}`} className="recurring-row">
          <div className="booking-main">
            <strong>{f.s.name}</strong>
            <span className="muted small">
              {f.s.kind === "income" ? "Einnahme" : "Kosten"} · {INTERVAL[f.s.interval] ?? f.s.interval} · {f.s.count}× gesehen · {accountName(f.account)}
            </span>
          </div>
          <strong className="mono">{money(f.s.amount)}</strong>
          <button className="primary small" onClick={() => add(f)}>
            Zum Plan
          </button>
          <button className="icon" title="Ignorieren" onClick={() => ignore(f)}>
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
