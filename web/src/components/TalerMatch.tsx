import { useEffect, useState } from "react";
import { setOverride } from "../debt";
import { api } from "../sync/http";
import type { Booking, Expected, Project, Rule } from "../types";
import { fmtDate, money } from "../util";
import { talerSetup } from "../import/candidates";
import { moveOwner } from "../import/hints";
import { Mascot } from "./Mascot";
import { Sheet } from "./SavingsList";
import { addRules, hasRule, ruleFor } from "../import/rules";
import { accountName as accountLabel } from "../util";

interface Suggestion {
  booking: string;
  payment: string;
  reason: string;
  sure: boolean;
}

const byDate = (list: Booking[]) => [...list].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
const key = (e: Expected) => `${e.kind}:${e.entity}:${e.due}`;
/** "Taler, ordne zu": gpt-5-nano suggests planned payments for bookings the rules left open. */
export function TalerMatch({
  planId,
  project,
  bookings,
  onApply,
  onClose,
}: {
  planId: string;
  project: Project;
  bookings: Booking[];
  onApply: (p: Project, count: number) => void;
  onClose: () => void;
}) {
  const [payments, setPayments] = useState<Expected[]>([]);
  const [rows, setRows] = useState<{ e: Expected; c: Booking[]; more: Booking[]; taken: Booking[] }[]>([]);
  const [without, setWithout] = useState<Expected[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  /** Planned payment key → chosen booking id. */
  const [picks, setPicks] = useState<Map<string, string>>(new Map());
  /** Planned payments whose booked amount is taken over into the plan. */
  const [adopt, setAdopt] = useState<Set<string>>(new Set());
  /** Planned payments moved to the account their booking comes from. */
  const [moves, setMoves] = useState<Set<string>>(new Set());
  // Payments whose booking should create an assignment rule ("künftig immer so").
  const [always, setAlways] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const { payments: list, rows: all, without, ask: withCandidates, sent } = talerSetup(project, bookings);
    setPayments(list);
    setRows(all);
    setWithout(without);
    if (withCandidates.length === 0) {
      setSuggestions([]);
      return;
    }
    api<Suggestion[]>(`/api/plans/${planId}/bank/suggest`, {
      method: "POST",
      body: {
        bookings: sent.map((b) => ({ id: b.id, date: b.date, amount: b.amount, payee: b.payee, purpose: b.purpose })),
        payments: withCandidates.map(({ e, c }) => ({
          id: key(e),
          name: e.name,
          kind: e.kind,
          date: e.date,
          amount: e.amount,
          payee: e.names.find((n) => n !== e.name) ?? "",
          reference: [e.mandateRef, e.creditorId].filter(Boolean).join(" "),
          candidates: c.map((b) => b.id),
        })),
      },
    })
      .then((s) => {
        setSuggestions(s);
        // Sure suggestions are preselected – unless the user already picked something.
        setPicks((cur) => {
          const next = new Map(cur);
          const taken = new Set(next.values());
          for (const x of s.filter((x) => x.sure && !next.has(x.payment) && !taken.has(x.booking))) {
            next.set(x.payment, x.booking);
            taken.add(x.booking);
          }
          return next;
        });
      })
      .catch((e) => {
        setSuggestions([]);
        setError(String(e instanceof Error ? e.message : e));
      });
    // Once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const apply = () => {
    const picked = [...picks.entries()].map(([payment, booking]) => ({ payment, booking }));
    const byBooking = new Map(picked.map((s) => [s.booking, s.payment]));
    // Re-assigned bookings free their old payment again.
    const freed = new Set(project.bookings.filter((b) => byBooking.has(b.id) && b.matched && b.matched !== byBooking.get(b.id)).map((b) => b.matched!));
    let p: Project = {
      ...project,
      bookings: project.bookings.map((b) => (byBooking.has(b.id) ? { ...b, matched: byBooking.get(b.id)! } : b)),
      matches: [
        ...project.matches.filter((m) => !freed.has(m.id)),
        ...picked.map((s) => {
          const b = project.bookings.find((x) => x.id === s.booking)!;
          return { id: s.payment, txDate: b.date, amount: b.amount, payee: b.payee.slice(0, 80), purpose: b.purpose.slice(0, 120), auto: false };
        }),
      ],
    };
    for (const s of picked) {
      const e = payments.find((x) => key(x) === s.payment);
      if (e?.kind === "debt") p = { ...p, debts: p.debts.map((d) => (d.id === e.entity ? setOverride(d, e.due, { paid: true }) : d)) };
      if (e && e.kind !== "debt" && adopt.has(s.payment)) {
        const amount = Math.round(Math.abs(bookings.concat(project.bookings).find((x) => x.id === s.booking)!.amount) * 100) / 100;
        const list = e.kind === "cost" ? "costs" : "incomes";
        p = { ...p, [list]: p[list].map((x) => (x.id === e.entity ? { ...x, amount } : x)) };
      }
    }
    for (const s of picked) {
      const e = payments.find((x) => key(x) === s.payment);
      const account = project.bookings.find((x) => x.id === s.booking)?.account;
      if (e && account && moves.has(s.payment) && !e.entity.startsWith("fuel:")) p = moveOwner(p, e.kind, e.entity, account);
    }
    const rules = picked
      .filter((s) => always.has(s.payment))
      .map((s) => {
        const b = bookings.concat(project.bookings).find((x) => x.id === s.booking);
        return b ? ruleFor({ ...b, matched: s.payment }) : null;
      })
      .filter((r): r is Rule => !!r);
    if (rules.length) p = addRules(p, rules);
    onApply(p, picked.length);
  };

  const pick = (payment: string, booking: string) => {
    const next = new Map(picks);
    if (booking) next.set(payment, booking);
    else next.delete(payment);
    setPicks(next);
  };
  const accountName = (id: string) => accountLabel(project, id);
  const label = (b: Booking) =>
    `${fmtDate(b.date)} · ${money(b.amount)} · ${(b.payee || b.purpose || "–").slice(0, 40)}} · ${accountName(b.account)}`;
  const matchedName = (m: string | null) => {
    const [kind, rest = ""] = (m ?? "").split(/:(.*)/s);
    const id = rest.replace(/:[^:]*$/, "");
    const list = kind === "cost" ? project.costs : kind === "income" ? project.incomes : kind === "debt" ? project.debts : [];
    return list.find((x) => x.id === id)?.name ?? "anderes";
  };

  return (
    <Sheet title="Taler ordnet zu" submit={`${picks.size} übernehmen`} valid={picks.size > 0} onClose={onClose} onSubmit={apply}>
      {rows.length === 0 && suggestions !== null ? (
        <div className="mascot-row">
          <Mascot pose="sleep" size={64} />
          <p className="muted">
            {payments.length === 0
              ? "Für diese Konten gibt es im Zeitraum keine offenen geplanten Zahlungen. Gehören die Kosten im Plan vielleicht einer anderen Person bzw. dem Gemeinschaftskonto?"
              : `Zu den ${payments.length} offenen geplanten Zahlungen gibt es keine Buchung mit ähnlichem Betrag (±30 %) und Datum (±12 Tage) auf dem Konto. Stimmen Betrag, Fälligkeit oder Konto im Plan?`}
          </p>
        </div>
      ) : (
        <>
          <p className="muted small">
            Offene geplante Zahlungen mit möglichen Buchungen (ähnlicher Betrag und Datum, gleiches Konto). Wähle die passende Buchung –{" "}
            <strong>★</strong> ist Talers Vorschlag. Was du bestätigst, erkennt finanzbear künftig von selbst.
          </p>
          {suggestions === null ? (
            <div className="mascot-row">
              <Mascot pose="think" size={48} />
              <p className="muted small">Taler denkt nach … du kannst schon selbst auswählen.</p>
            </div>
          ) : (
            error && <p className="muted small">Taler ist gerade nicht erreichbar ({error}) – du kannst selbst auswählen.</p>
          )}
          {rows.map(({ e, c, more, taken }) => {
            const k = key(e);
            const s = suggestions?.find((x) => x.payment === k);
            const takenElsewhere = new Set([...picks.entries()].filter(([pk]) => pk !== k).map(([, b]) => b));
            return (
              <div key={k} className={`taler-row ${picks.has(k) ? "picked" : ""}`}>
                <div className="rec-main">
                  <span>
                    <strong>{e.name}</strong> <span className="muted small">fällig {fmtDate(e.date)} · {money(e.amount)}</span>
                  </span>
                  <select value={picks.get(k) ?? ""} onChange={(ev) => pick(k, ev.target.value)}>
                    <option value="">– nicht zuordnen –</option>
                    {c.length > 0 && (
                      <optgroup label="Passend (ähnlicher Betrag und Datum)">
                        {byDate(c).map((b) => (
                          <option key={b.id} value={b.id} disabled={takenElsewhere.has(b.id)}>
                            {s?.booking === b.id ? "★ " : ""}
                            {label(b)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {taken.length > 0 && (
                      <optgroup label="Schon anders zugeordnet (wird umgehängt)">
                        {byDate(taken).map((b) => (
                          <option key={b.id} value={b.id} disabled={takenElsewhere.has(b.id)}>
                            {label(b)} → jetzt: {matchedName(b.matched)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {more.length > 0 && (
                      <optgroup label="Weitere Buchungen (±45 Tage)">
                        {byDate(more).map((b) => (
                          <option key={b.id} value={b.id} disabled={takenElsewhere.has(b.id)}>
                            {label(b)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  {s && (
                    <span className="muted small">
                      ★ Taler: {s.sure ? "sicher" : "vermutlich"} · {s.reason}
                    </span>
                  )}
                  {(() => {
                    const chosen = [...c, ...more, ...taken].find((b) => b.id === picks.get(k));
                    const rule = chosen ? ruleFor({ ...chosen, matched: k }) : null;
                    if (!rule || hasRule(project, rule)) return null;
                    return (
                      <label className="inline-check small">
                        <input
                          type="checkbox"
                          checked={always.has(k)}
                          onChange={() => {
                            const n = new Set(always);
                            if (n.has(k)) n.delete(k);
                            else n.add(k);
                            setAlways(n);
                          }}
                        />{" "}
                        Künftig immer so zuordnen{rule.iban ? " (gleiche IBAN)" : ` („${rule.payee}“)`}
                      </label>
                    );
                  })()}
                  {(() => {
                    const chosen = [...c, ...more, ...taken].find((b) => b.id === picks.get(k));
                    if (!chosen || chosen.account === e.account || e.entity.startsWith("fuel:")) return null;
                    return (
                      <label className="inline-check small">
                        <input
                          type="checkbox"
                          checked={moves.has(k)}
                          onChange={() => {
                            const n = new Set(moves);
                            if (n.has(k)) n.delete(k);
                            else n.add(k);
                            setMoves(n);
                          }}
                        />{" "}
                        läuft über {accountName(chosen.account)} – im Plan umstellen (statt {accountName(e.account)})
                      </label>
                    );
                  })()}
                  {(() => {
                    const chosen = [...c, ...more, ...taken].find((b) => b.id === picks.get(k));
                    if (!chosen || e.kind === "debt") return null;
                    const booked = Math.abs(chosen.amount);
                    if (Math.abs(booked - e.amount) <= Math.max(e.amount * 0.05, 1)) return null;
                    return (
                      <label className="inline-check small">
                        <input
                          type="checkbox"
                          checked={adopt.has(k)}
                          onChange={() => {
                            const n = new Set(adopt);
                            if (n.has(k)) n.delete(k);
                            else n.add(k);
                            setAdopt(n);
                          }}
                        />{" "}
                        Neuen Betrag {money(booked)} im Plan übernehmen (statt {money(e.amount)})
                      </label>
                    );
                  })()}
                </div>
              </div>
            );
          })}
        </>
      )}
      {without.length > 0 && (
        <details className="small">
          <summary>Ohne passende Buchung ({without.length})</summary>
          <p className="muted">Keine offene Buchung auf dem Konto innerhalb von ±45 Tagen (andere Person bzw. anderes Konto im Plan?):</p>
          {without.map((e) => (
            <div key={key(e)} className="settled-row">
              <span>{fmtDate(e.date)}</span>
              <span>{e.name}</span>
              <span className="mono r">{money(e.amount)}</span>
            </div>
          ))}
        </details>
      )}
    </Sheet>
  );
}
