// Start page: first what is really on the accounts (Girokonten; PayPal and credit cards
// separately) and the last bookings, then household tiles (plan, to do, due soon, debts &
// savings), then the plan per person / joint account in tabs.
import { useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { liquidity, monthHealth } from "../core";
import type { Page } from "../nav";
import type { Reminder } from "../notifications";
import { PlanContext } from "../paperless";
import { api } from "../sync/http";
import { JOINT, type Liquidity, type Project, type Summary } from "../types";
import { currentMonth, fmtDate, money, MONTHS_LONG, percent, todayIso } from "../util";
import { MonthClose, previousMonth } from "./MonthClose";
import { MonthReport } from "./MonthReport";
import { RestCard } from "./RestCard";
import { openBookings } from "../import/candidates";
import { TransferStatus, transferHandlers } from "./Transfer";
import { fuelChecks } from "../fuel/checks";
import { usePaperless } from "../paperless";

type View = string; // person id | JOINT | "all"
const ALL = "all";

interface Segment {
  label: string;
  amount: number;
  color: string;
}
interface Detail {
  label: string;
  amount: number;
  total?: boolean;
}
interface Hero {
  eyebrow: string;
  value: number;
  valueClass: string;
  sub: string;
  segments: Segment[];
  details: Detail[];
  note?: string;
}

const C = {
  free: "var(--pos)",
  joint: "var(--accent)",
  costs: "var(--brand-yellow)",
  debt: "var(--warn)",
  savings: "#80e5f7",
};

function heroFor(requested: View, s: Summary, month: string, me: string | null): Hero {
  // A person that is not (yet) in the summary – e.g. right after loading – falls back to the household.
  const view = requested === JOINT || requested === ALL || s.persons.some((x) => x.id === requested) ? requested : ALL;
  const monthName = MONTHS_LONG[Number(month.slice(5, 7)) - 1];
  const running = month === currentMonth();
  const today = new Date();
  const daysLeft = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate();
  const left = running ? ` · noch ${daysLeft} ${daysLeft === 1 ? "Tag" : "Tage"}` : "";
  const nz = <T extends { amount: number }>(xs: T[]) => xs.filter((x) => Math.abs(x.amount) >= 0.005);

  if (view === JOINT) {
    const j = s.joint;
    return {
      eyebrow: `Gemeinschaftskonto · ${monthName}`,
      value: j.net,
      valueClass: "",
      sub: "monatlich einzahlen – deckt alle gemeinsamen Ausgaben",
      segments: nz([
        { label: "Gemeinsame Kosten", amount: j.costs, color: C.costs },
        { label: "Gemeinsame Raten & Kredite", amount: j.debt, color: C.debt },
        { label: "Gemeinsames Sparen", amount: j.savings, color: C.savings },
      ]),
      details: nz([
        ...s.persons.map((p) => ({ label: `Einzahlung ${p.name} (${percent(p.share)})`, amount: p.transferDue })),
        { label: "Gemeinsames Einkommen", amount: j.income },
        { label: "Kosten", amount: -j.costs },
        { label: "Raten & Kredite", amount: -j.debt },
        { label: "Sparen", amount: -j.savings },
      ]),
      note: j.debtRemaining > 0 ? `Restschulden gemeinsam: ${money(j.debtRemaining)}` : undefined,
    };
  }
  if (view === ALL) {
    return {
      eyebrow: `Frei verfügbar · Haushalt · ${monthName}`,
      value: s.balance,
      valueClass: s.balance < 0 ? "neg" : "pos",
      sub: `von ${money(s.totalIncome)} Einkommen${left}`,
      segments: nz([
        { label: "Frei verfügbar", amount: Math.max(0, s.balance), color: C.free },
        { label: "Kosten", amount: s.totalCosts, color: C.costs },
        { label: "Raten & Kredite", amount: s.totalDebt, color: C.debt },
        { label: "Sparen", amount: s.totalSavings, color: C.savings },
      ]),
      details: [
        ...nz([
          { label: "Einkommen", amount: s.totalIncome },
          { label: "Kosten", amount: -s.totalCosts },
          { label: "Raten & Kredite", amount: -s.totalDebt },
          { label: "Sparen", amount: -s.totalSavings },
        ]),
        { label: s.balance < 0 ? "Fehlbetrag" : "Überschuss", amount: s.balance, total: true },
      ],
    };
  }
  const p = s.persons.find((x) => x.id === view)!;
  const hidden = [p.ownCosts === 0 && "eigene Kosten", p.ownDebt === 0 && "Raten", p.ownSavings === 0 && "Sparbeträge"].filter(Boolean) as string[];
  return {
    eyebrow: `Frei verfügbar · ${monthName}${p.id === me ? "" : ` · ${p.name}`}`,
    value: p.rest,
    valueClass: p.rest < 0 ? "neg" : "pos",
    sub: p.rest < 0 ? `Plan geht nicht auf: ${money(-p.rest)} mehr aus als rein` : `von ${money(p.income)} Einkommen${left}`,
    segments: nz([
      { label: "Frei verfügbar", amount: Math.max(0, p.rest), color: C.free },
      { label: `Anteil Gemeinschaftskonto (${percent(p.share)})`, amount: p.transferDue, color: C.joint },
      { label: "Eigene Kosten", amount: p.ownCosts, color: C.costs },
      { label: "Eigene Raten & Kredite", amount: p.ownDebt, color: C.debt },
      { label: "Eigenes Sparen", amount: p.ownSavings, color: C.savings },
    ]),
    details: [
      ...nz([
        { label: "Einkommen", amount: p.income },
        { label: p.carryOver !== 0 ? `Überweisung aufs Gem.-Konto (inkl. Vortrag ${money(p.carryOver)})` : "Überweisung aufs Gemeinschaftskonto", amount: -p.transferDue },
        { label: "Eigene Kosten", amount: -p.ownCosts },
        { label: "Eigene Raten & Kredite", amount: -p.ownDebt },
        { label: "Eigenes Sparen", amount: -p.ownSavings },
      ]),
      { label: p.rest < 0 ? "Fehlt" : "Bleibt übrig", amount: p.rest, total: true },
    ],
    note: hidden.length ? `Keine ${hidden.join(", ")} – deshalb ausgeblendet.` : undefined,
  };
}

interface Todo {
  key: string;
  tone: "accent" | "warn" | "pos" | "neg";
  icon: string;
  title: string;
  sub?: string;
  action?: { label: string; run: () => void };
  extra?: { label: string; run: () => void };
  expand?: ReactNode;
}

const ICON = {
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  send: "M4 12h14M12 5l7 7-7 7",
  check: "M20 6 9 17l-5-5",
  warn: "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  people: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9",
  doc: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6",
};

export function Home({
  planId,
  project,
  summary,
  me,
  onChange,
  onReconcile,
  onOpen,
}: {
  planId: string;
  project: Project;
  summary: Summary | null;
  me: string | null;
  onChange: (patch: Partial<Project>) => void;
  onReconcile: () => void;
  onOpen: (page: Page) => void;
}) {
  const planning = !!useContext(PlanContext)?.planning;
  const paperless = usePaperless();
  const [chosen, setChosen] = useState<View | null>(null);
  const view: View = chosen ?? (me && project.persons.some((p) => p.id === me) ? me : (project.persons[0]?.id ?? JOINT));
  const [closing, setClosing] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  const today = todayIso();
  const month = today.slice(0, 7);
  const from = `${month}-01`;
  const last = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  }, [month]);
  const liquid = useMemo(() => liquidity(project, 5), [project]);
  const closeMonth = previousMonth(today);
  const hasBank = project.bookings.some((b) => b.source !== "manual");
  const health = useMemo(() => (hasBank && !planning ? monthHealth(project, closeMonth) : null), [project, closeMonth, hasBank, planning]);

  if (!summary) return <div className="panel">Berechne …</div>;
  const s = summary;
  const hero = heroFor(view, s, project.referenceMonth, me);
  const household = heroFor(ALL, s, project.referenceMonth, me);

  // ---------- to do ----------
  const todos: Todo[] = s.warnings.map((w, i) => ({ key: `w${i}`, tone: "neg", icon: ICON.warn, title: w }));
  if (health?.hasData && !health.done) {
    const open = health.open.length + health.deviations.length + health.missing.length;
    todos.push({
      key: "close",
      tone: "pos",
      icon: ICON.check,
      title: `${MONTHS_LONG[Number(closeMonth.slice(5)) - 1]} abschließen`,
      sub: `Plan-Gesundheit ${Math.round(health.ratio * 100)} % · ${open} ${open === 1 ? "Punkt" : "Punkte"} offen`,
      action: { label: "Öffnen", run: () => setClosing(true) },
      extra: { label: "Monatsbericht", run: () => setReportOpen(true) },
    });
  } else if (!hasBank && !planning && s.reconcile && s.reconcile.missing.length > 0) {
    const n = s.reconcile.missing.length;
    todos.push({
      key: "reconcile",
      tone: "warn",
      icon: ICON.doc,
      title: `${n} ${n === 1 ? "Zahlung fehlt" : "Zahlungen fehlen"} im Kontoauszug`,
      sub: `Umsätze bis ${fmtDate(s.reconcile.coveredUntil)}`,
      action: { label: "Abgleichen", run: onReconcile },
    });
  }
  const open = planning ? [] : openBookings(project, from, last, null);
  if (open.length > 0)
    todos.push({
      key: "book",
      tone: "accent",
      icon: ICON.link,
      title: `${open.length} ${open.length === 1 ? "Buchung" : "Buchungen"} zuordnen`,
      sub: "Taler und Regeln haben sie nicht sicher erkannt",
      action: { label: "Zuordnen", run: () => onOpen("accounts") },
    });
  if (project.referenceMonth === currentMonth()) {
    const handlers = transferHandlers(project, onChange);
    for (const p of s.persons) {
      if (me && p.id !== me) continue;
      const done = p.transferDone;
      if (p.transferDue < 0.005 || (done && done.difference < 0.01)) continue;
      todos.push({
        key: `transfer:${p.id}`,
        tone: "warn",
        icon: ICON.send,
        title: me ? "Überweisung aufs Gemeinschaftskonto" : `Überweisung ${p.name} → Gemeinschaftskonto`,
        sub: done ? `noch ${money(done.difference)} offen` : `${money(p.transferDue)} für ${MONTHS_LONG[Number(project.referenceMonth.slice(5)) - 1]}`,
        expand: <TransferStatus person={p} month={project.referenceMonth} {...handlers} />,
      });
    }
  }
  if (s.ledger.openCount > 0 && s.ledger.transfers.length > 0) {
    const t = s.ledger.transfers[0];
    todos.push({
      key: "ledger",
      tone: "accent",
      icon: ICON.people,
      title: "Auslagen ausgleichen",
      sub: `${t.fromName} schuldet ${t.toName} ${money(t.amount)}${s.ledger.transfers.length > 1 ? " …" : ""}`,
      action: { label: "Ansehen", run: () => onOpen("expenses") },
    });
  }

  if (!planning)
    for (const k of fuelChecks(project, s, !!paperless))
      todos.push({
        key: k.key,
        tone: k.tone,
        icon: "M4 20V5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v15M3 20h11M6 8h5M13 10h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V8l-3-3",
        title: k.title,
        sub: k.sub,
        action: { label: "Ansehen", run: () => onOpen("fuel") },
      });

  const views: { id: View; label: string }[] = [
    ...[...project.persons].sort((a, b) => (a.id === me ? -1 : b.id === me ? 1 : 0)).map((p) => ({ id: p.id, label: p.id === me ? `${p.name} (ich)` : p.name })),
    { id: JOINT, label: "Gemeinsam" },
  ];

  return (
    <div className="home">
      <div className="home-cols">
        <div className="home-col">
          <LiquidCard l={liquid} onOpen={onOpen} />
        </div>
        <div className="home-col">
          <RecentBookings l={liquid} onOpen={onOpen} />
        </div>
      </div>

      <RestCard planId={planId} project={project} onChange={onChange} />

      <div className="section-head home-group">
        <h2>Haushalt</h2>
      </div>
      <div className="home-tiles">
        <HeroCard hero={household} tour="hero" onOpen={onOpen} />
        <DebtsSavingsTile s={s} onOpen={onOpen} />
        <section className="home-section" data-tour="todo">
          <div className="section-head">
            <h2>Zu tun</h2>
            {todos.length > 0 && <span className="pill-count">{todos.length}</span>}
          </div>
          {todos.length === 0 ? (
            <div className="all-done">✓ Alles erledigt – nichts offen.</div>
          ) : (
            <div className="todo-list">
              {todos.map((t) => (
                <div key={t.key} className="todo">
                  <div className="todo-row">
                    <span className={`tone-tile tone-${t.tone}`}>
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d={t.icon} />
                      </svg>
                    </span>
                    <span className="grow">
                      <strong>{t.title}</strong>
                      {t.sub && <span className="muted small">{t.sub}</span>}
                      {t.extra && (
                        <button className="link small todo-extra" onClick={t.extra.run}>
                          {t.extra.label} ›
                        </button>
                      )}
                    </span>
                    {t.action && (
                      <button className="soft" onClick={t.action.run}>
                        {t.action.label}
                      </button>
                    )}
                  </div>
                  {t.expand && <div className="todo-expand">{t.expand}</div>}
                </div>
              ))}
            </div>
          )}
        </section>
        <Upcoming planId={planId} project={project} />
      </div>

      <div className="person-switch" role="tablist" data-tour="person-switch" style={{ gridTemplateColumns: `repeat(${views.length}, minmax(0, 1fr))` }}>
        {views.map((v) => (
          <button key={v.id} role="tab" aria-selected={view === v.id} className={view === v.id ? "active" : ""} onClick={() => setChosen(v.id)}>
            {v.label}
          </button>
        ))}
      </div>
      <HeroCard key={view} hero={hero} onOpen={onOpen} />

      {closing && <MonthClose project={project} month={closeMonth} onChange={(p) => onChange(p)} onClose={() => setClosing(false)} />}
      {reportOpen && (
        <MonthReport
          project={project}
          month={closeMonth}
          onClose={() => setReportOpen(false)}
          onCloseMonth={() => {
            setReportOpen(false);
            setClosing(true);
          }}
        />
      )}
    </div>
  );
}

/** What is due in the next two weeks (same data as the reminders). */
function Upcoming({ planId, project }: { planId: string; project: Project }) {
  const [items, setItems] = useState<Reminder[] | null>(null);
  useEffect(() => {
    let alive = true;
    api<Reminder[]>(`/api/plans/${planId}/reminders?days=14`)
      .then((r) => alive && setItems(r))
      .catch(() => alive && setItems(null));
    return () => {
      alive = false;
    };
    // Refresh when the plan data changes (e.g. a payment was marked as paid).
  }, [planId, project]);
  if (!items || items.length === 0) return null;
  return (
    <section className="home-section" data-tour="upcoming">
      <div className="section-head">
        <h2>Demnächst</h2>
        <span className="muted small">nächste 14 Tage</span>
      </div>
      <div className="list-card">
        {items.map((r) => {
          const now = r.kind === "transfer" || r.kind === "goal";
          const [, mm, dd] = r.date.split("-");
          return (
            <div key={r.key} className="list-row">
              <span className={`date-tile ${now ? "now" : ""}`}>
                {now ? (
                  <strong>jetzt</strong>
                ) : (
                  <>
                    <strong>{dd}</strong>
                    <span>{MONTHS_LONG[Number(mm) - 1].slice(0, 3).toUpperCase()}</span>
                  </>
                )}
              </span>
              <span className="grow">
                <span className="row-title">{r.title}</span>
                <span className="muted small">{r.body}</span>
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

const signed = (x: number) => (x < 0 ? `−${money(-x)}` : money(x));

/** The plan as a card: value, stacked bar, legend and the breakdown on demand. */
function HeroCard({ hero, tour, onOpen }: { hero: Hero; tour?: string; onOpen: (page: Page) => void }) {
  const [details, setDetails] = useState(false);
  const segTotal = hero.segments.reduce((a, x) => a + x.amount, 0) || 1;
  return (
    <section className="hero" data-tour={tour}>
      <div className="eyebrow accent-text">{hero.eyebrow}</div>
      <div className={`hero-value mono ${hero.valueClass}`}>{signed(hero.value)}</div>
      <div className="muted">{hero.sub}</div>
      {hero.segments.length > 0 && (
        <>
          <div className="stack-bar" aria-hidden="true">
            {hero.segments.map((g) => (
              <div key={g.label} style={{ width: `${(g.amount / segTotal) * 100}%`, background: g.color }} />
            ))}
          </div>
          <div className="legend-list">
            {hero.segments.map((g) => (
              <div key={g.label} className="legend-row">
                <span className="swatch" style={{ background: g.color }} />
                <span className="grow muted">{g.label}</span>
                <span className="mono strong">{money(g.amount)}</span>
              </div>
            ))}
          </div>
        </>
      )}
      <button className="link hero-more" onClick={() => setDetails((d) => !d)}>
        {details ? "Weniger anzeigen" : "So setzt sich das zusammen"}
      </button>
      {details && (
        <div className="hero-details">
          {hero.details.map((d) => (
            <div key={d.label} className={`legend-row ${d.total ? "total" : ""}`}>
              <span className="grow">{d.label}</span>
              <span className={`mono ${d.total ? (d.amount < 0 ? "neg" : "pos") : d.amount > 0 ? "pos" : ""}`}>
                {d.total ? money(d.amount) : `${d.amount > 0 ? "+" : "−"}${money(Math.abs(d.amount))}`}
              </span>
            </div>
          ))}
          {hero.note && <p className="muted small">{hero.note}</p>}
          <button className="link small" onClick={() => onOpen("analysis")}>
            Ausführlich in der Auswertung ›
          </button>
        </div>
      )}
    </section>
  );
}

/** What is really on the Girokonten today; PayPal, credit cards and cash below, separately. */
function LiquidCard({ l, onOpen }: { l: Liquidity; onOpen: (page: Page) => void }) {
  const stand = (d: string | null) => (d ? `Stand ${fmtDate(d)}` : "Stand fehlt");
  return (
    <section className="hero liquid">
      <div className="eyebrow accent-text">Jetzt verfügbar · Girokonten</div>
      <div className="liquid-values">
        <div>
          <div className="hero-value mono">{money(l.available)}</div>
          <div className="muted small">{l.withOverdraft != null ? "ohne Dispo" : "Guthaben"}</div>
        </div>
        {l.withOverdraft != null && (
          <div className="liquid-dispo">
            <div className={`hero-value mono ${l.withOverdraft < 0 ? "neg" : ""}`}>{signed(l.withOverdraft)}</div>
            <div className="muted small">mit Dispo</div>
          </div>
        )}
      </div>
      <div className="muted">{l.complete ? "echter Kontostand inkl. aller Buchungen bis heute" : "ohne Konten, deren Stand noch fehlt"}</div>
      <div className="list-card liquid-list">
        {l.giro.map((a) => (
          <button key={a.id} className="list-row" onClick={() => onOpen("accounts")}>
            <span className="grow">
              <span className="row-title">{a.name}</span>
              <span className="muted small">
                {a.balance != null && a.balance < 0 && <span className="warn-text strong">im Dispo · </span>}
                {a.limit != null ? `Dispo ${money(a.limit)}${a.free != null ? ` · noch ${money(a.free)} verfügbar` : ""}` : stand(a.balanceDate)}
              </span>
            </span>
            <span className={`mono strong ${a.balance != null && a.balance < 0 ? "neg" : ""}`}>{a.balance == null ? "–" : signed(a.balance)}</span>
          </button>
        ))}
      </div>
      {l.other.length > 0 && (
        <div className="list-card liquid-list">
          {l.other.map((a) => (
            <button key={a.id} className="list-row" onClick={() => onOpen("accounts")}>
              <span className="grow">
                <span className="row-title">{a.name}</span>
                <span className="muted small">
                  {a.limit != null ? `Limit ${money(a.limit)}${a.free != null ? ` · noch ${money(a.free)} frei` : ""}` : stand(a.balanceDate)}
                </span>
              </span>
              <span className={`mono strong ${a.balance != null && a.balance < 0 ? "neg" : ""}`}>{a.balance == null ? "–" : signed(a.balance)}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** The last real bookings of the household. */
function RecentBookings({ l, onOpen }: { l: Liquidity; onOpen: (page: Page) => void }) {
  return (
    <section className="home-section">
      <div className="section-head">
        <h2>Letzte Buchungen</h2>
        <button className="link" onClick={() => onOpen("accounts")}>
          Alle ›
        </button>
      </div>
      {l.recent.length === 0 ? (
        <div className="all-done">Noch keine Buchungen – Bank verbinden oder Kontoauszug importieren.</div>
      ) : (
        <div className="list-card">
          {l.recent.map((r) => {
            const [, mm, dd] = r.date.split("-");
            return (
              <div key={r.id} className="list-row">
                <span className="date-tile">
                  <strong>{dd}</strong>
                  <span>{MONTHS_LONG[Number(mm) - 1].slice(0, 3).toUpperCase()}</span>
                </span>
                <span className="grow">
                  <span className="row-title">{r.name || "Buchung"}</span>
                  <span className="muted small">{[r.accountName, r.detail].filter(Boolean).join(" · ")}</span>
                </span>
                <span className={`mono strong ${r.amount < 0 ? "" : "pos"}`}>{r.amount < 0 ? `−${money(-r.amount)}` : `+${money(r.amount)}`}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** Remaining debt and saved money of the whole household. */
function DebtsSavingsTile({ s, onOpen }: { s: Summary; onOpen: (page: Page) => void }) {
  const debt = s.persons.reduce((a, p) => a + p.debtRemaining, s.joint.debtRemaining);
  const saved = s.persons.reduce((a, p) => a + p.savingsBalance, s.joint.savingsBalance);
  return (
    <section className="home-section">
      <div className="section-head">
        <h2>Schulden &amp; Sparen</h2>
      </div>
      <div className="list-card">
        <button className="list-row" onClick={() => onOpen("debts")}>
          <span className="grow">
            <span className="row-title">Restschuld</span>
            <span className="muted small">{debt > 0.005 ? (s.debtFreeOn ? `schuldenfrei ${fmtDate(s.debtFreeOn)}` : "laut Plan") : "keine Schulden"}</span>
          </span>
          <span className="mono strong">{money(debt)}</span>
          <span className="chev">›</span>
        </button>
        <button className="list-row" onClick={() => onOpen("savings")}>
          <span className="grow">
            <span className="row-title">Gespart</span>
            <span className="muted small">{s.savings.length} {s.savings.length === 1 ? "Sparziel" : "Sparziele"}</span>
          </span>
          <span className="mono strong pos">{money(saved)}</span>
          <span className="chev">›</span>
        </button>
      </div>
    </section>
  );
}
