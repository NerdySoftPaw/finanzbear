// Hub pages on phones: "Planen" (forecast, loans, savings, analysis, planning mode) and
// "Mehr" (everything not in the bottom bar); "Einstellungen" for person, people and device.
import { BankKeySettings } from "./BankKeySettings";
import { FintsServer } from "./FintsServer";
import { useEffect, useState, type ReactNode } from "react";
import { morePages, pageInfo, type Page } from "../nav";
import { api } from "../sync/http";
import type { Member, PlanInfo, User } from "../sync/types";
import type { Debt, Project, Summary } from "../types";
import { money } from "../util";
import { Afford } from "./Afford";
import { Connections } from "./Connections";
import { DeleteAccount } from "./Logins";
import { Members } from "./Members";
import { NavIcon, PinEditor } from "./Nav";
import { NotificationSettings } from "./NotificationSettings";
import { Persons } from "./Persons";
import { SignInMethods } from "./SignIn";

const sum = (xs: { amount: number }[]) => xs.reduce((a, x) => a + x.amount, 0);

export function PlanHub({
  project,
  summary,
  scenarioMenu,
  onOpen,
  onAddDebt,
}: {
  project: Project;
  summary: Summary | null;
  scenarioMenu: ReactNode;
  onOpen: (p: Page) => void;
  onAddDebt: (d: Debt) => void;
}) {
  const [affording, setAffording] = useState(false);
  const s = summary;
  const debt = s ? sum(s.debtByOwner) : 0;
  const saved = s ? sum(s.savingsByOwner) : 0;
  const tile = (page: Page, value: ReactNode, sub: ReactNode) => (
    <button key={page} className="hub-tile" data-tour={`hub-${page}`} onClick={() => onOpen(page)}>
      <span className="hub-tile-head">
        <NavIcon d={pageInfo(page).icon} />
        <strong>{pageInfo(page).label}</strong>
        <span className="chev">›</span>
      </span>
      {value && <span className="hub-value mono">{value}</span>}
      <span className="muted small">{sub}</span>
    </button>
  );
  return (
    <div className="panel hub">
      <div className="planspiel-card">
        <div>
          <strong className="plan-text">Planspiel</strong>
          <p className="muted small">Was wäre, wenn … Umschuldung, Sondertilgung oder neue Kosten ausprobieren, ohne echte Daten zu ändern.</p>
        </div>
        {scenarioMenu}
      </div>
      {tile("forecast", s ? `${money(s.balance)} / Monat` : "…", "Rest diesen Monat · Vorhersage für 12 bis 60 Monate")}
      {tile(
        "debts",
        project.debts.length ? `${money(debt)} offen` : "Keine Kredite",
        project.debts.length ? `${project.debts.length} laufend · ${money(s?.totalDebt ?? 0)} / Monat` : "Kredite, Ratenkäufe, später bezahlen",
      )}
      {tile(
        "savings",
        project.savings.length ? money(saved) : "Noch kein Sparziel",
        project.savings.length ? `${project.savings.length} Sparkonten · ${money(s?.totalSavings ?? 0)} / Monat` : "Notgroschen, Urlaub, Rücklage für Jahreskosten",
      )}
      {tile("analysis", null, "Kategorien, Budgets, Vermögen, Abos, Monatsvergleich, Verlauf, Monatsplan")}
      <button className="hub-tile" onClick={() => setAffording(true)}>
        <span className="hub-tile-head">
          <strong>Kann ich mir das leisten?</strong>
          <span className="chev">›</span>
        </span>
        <span className="muted small">Kauf oder Ratenkauf eingeben – Taler rechnet gegen Plan und Kontostand</span>
      </button>
      {affording && (
        <Afford
          project={project}
          onClose={() => setAffording(false)}
          onAdd={(d) => {
            onAddDebt(d);
            setAffording(false);
          }}
        />
      )}
    </div>
  );
}

export function MoreHub({
  pinned,
  counts,
  onOpen,
  onExport,
}: {
  pinned: Page[];
  counts: Partial<Record<Page, number>>;
  onOpen: (p: Page) => void;
  onExport: () => void;
}) {
  const SUB: Partial<Record<Page, string>> = {
    overview: "Frei verfügbar, Zu tun, Konten",
    accounts: "Kontostände und Buchungen",
    fixed: "Kosten und Einkommen",
    forecast: "Rest, Kontostand und Schulden vorausrechnen",
    debts: "Kredite, Ratenkäufe, Umschuldung",
    savings: "Sparziele, Notgroschen, Rücklage",
    analysis: "Kategorien, Budgets, Vermögen, Verlauf",
    expenses: "Wer hat für wen bezahlt",
    fuel: "Tankkarten, Karte, Preise",
    settings: "Ich bin, Personen, Push, Verbindungen, Leiste",
  };
  return (
    <div className="panel hub">
      <div className="list-card">
        {morePages(pinned).map((id) => (
          <button key={id} className="list-row" onClick={() => onOpen(id)}>
            <NavIcon d={pageInfo(id).icon} className="tab-icon accent-text" />
            <span className="grow">
              <span className="row-title">{pageInfo(id).label}</span>
              <span className="muted small">{SUB[id]}</span>
            </span>
            {counts[id] ? <span className="count-badge">{counts[id]}</span> : null}
            <span className="chev">›</span>
          </button>
        ))}
        <button className="list-row" onClick={onExport}>
          <NavIcon d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6" className="tab-icon accent-text" />
          <span className="grow">
            <span className="row-title">Excel-Export</span>
            <span className="muted small">Plan als .xlsx mit Formeln</span>
          </span>
          <span className="chev">›</span>
        </button>
      </div>
    </div>
  );
}

/** "Ich bin …": which person the logged-in user is (start view, reminders). */
function WhoAmI({ plan, me, project, onChange }: { plan: PlanInfo; me: User; project: Project; onChange: (personId: string | null) => void }) {
  const [personId, setPersonId] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    api<{ members: Member[] }>(`/api/plans/${plan.id}/members`)
      .then((r) => setPersonId(r.members.find((m) => m.userId === me.id)?.personId ?? null))
      .catch(() => setPersonId(null));
  }, [plan.id, me.id]);
  const pick = async (v: string | null) => {
    setPersonId(v);
    onChange(v);
    await api(`/api/plans/${plan.id}/me`, { method: "PATCH", body: { personId: v } }).catch(() => undefined);
  };
  const options = [...project.persons.map((p) => ({ id: p.id as string | null, label: p.name })), { id: null, label: "keiner" }];
  return (
    <section className="settings-section">
      <h4>Ich bin</h4>
      <div className="person-switch" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
        {options.map((o) => (
          <button key={o.id ?? "none"} className={personId === o.id ? "active" : ""} disabled={personId === undefined} onClick={() => pick(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
      <p className="muted small">Bestimmt deine Startansicht, „ich“ in Listen und welche Erinnerungen du bekommst – für deinen Login auf allen Geräten.</p>
    </section>
  );
}

export function Settings({
  plan,
  me,
  project,
  planning,
  pinned,
  onChange,
  onPinnedChange,
  onMyPerson,
  onMeChanged,
  onLeft,
  onExport,
  onTour,
  onVideo,
}: {
  plan: PlanInfo;
  me: User;
  project: Project;
  planning: boolean;
  pinned: Page[];
  onChange: (p: Project) => void;
  onPinnedChange: (ids: Page[]) => void;
  onMyPerson: (id: string | null) => void;
  onMeChanged: (u: User) => void;
  onLeft: () => void;
  onExport: () => void;
  onTour: () => void;
  onVideo: () => void;
}) {
  return (
    <div className="panel narrow settings">
      {!planning && <WhoAmI plan={plan} me={me} project={project} onChange={onMyPerson} />}
      <section className="settings-section" data-tour="persons">
        <h4>Personen im Haushalt</h4>
        <Persons project={project} onChange={onChange} />
      </section>
      {!planning && (
        <>
          <NotificationSettings plan={plan} />
          <Members plan={plan} me={me} onMeChanged={onMeChanged} onLeft={onLeft} />
          <SignInMethods />
          <BankKeySettings />
          <FintsServer planId={plan.id} />
          <Connections planId={plan.id} />
        </>
      )}
      <section className="settings-section">
        <h4>Untere Leiste (Handy, dieses Gerät)</h4>
        <PinEditor pinned={pinned} onChange={onPinnedChange} />
      </section>
      <section className="settings-section">
        <h4>Export &amp; Hilfe</h4>
        <div className="list-card">
          <button className="list-row" onClick={onExport}>
            <span className="grow row-title">Excel-Export</span>
            <span className="chev">›</span>
          </button>
          <button className="list-row" onClick={onTour}>
            <span className="grow row-title">Rundgang starten</span>
            <span className="chev">›</span>
          </button>
          <button className="list-row" onClick={onVideo}>
            <span className="grow row-title">Erklärvideo</span>
            <span className="chev">›</span>
          </button>
        </div>
      </section>
      {!planning && <DeleteAccount />}
    </div>
  );
}
