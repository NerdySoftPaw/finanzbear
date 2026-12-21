// Hub pages on phones: "Planen" (forecast, loans, savings, analysis, planning mode) and
// "Mehr" (everything not in the bottom bar); "Einstellungen" for person, people and device.
import { BankKeySettings } from "./BankKeySettings";
import { FintsServer } from "./FintsServer";
import { useEffect, useState, type ReactNode } from "react";
import { morePages, pageInfo, type Page } from "../nav";
import { api } from "../sync/http";
import { browserLang, effectiveLang, langPref, setLangPref, t, type LangPref } from "../i18n";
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
          <strong className="plan-text">{t("w.shell.hub.planspiel")}</strong>
          <p className="muted small">{t("w.shell.hub.planspielIntro")}</p>
        </div>
        {scenarioMenu}
      </div>
      {tile("forecast", s ? t("w.shell.hub.perMonth", { amount: money(s.balance) }) : "…", t("w.shell.hub.forecastSub"))}
      {tile(
        "debts",
        project.debts.length ? t("w.shell.hub.debtOpen", { amount: money(debt) }) : t("w.shell.hub.noDebts"),
        project.debts.length
          ? t("w.shell.hub.debtsRunning", { count: project.debts.length, amount: money(s?.totalDebt ?? 0) })
          : t("w.shell.hub.debtsEmpty"),
      )}
      {tile(
        "savings",
        project.savings.length ? money(saved) : t("w.shell.hub.noGoal"),
        project.savings.length
          ? t("w.shell.hub.savingsRunning", { count: project.savings.length, amount: money(s?.totalSavings ?? 0) })
          : t("w.shell.hub.savingsEmpty"),
      )}
      {tile("analysis", null, t("w.shell.hub.analysisSub"))}
      <button className="hub-tile" onClick={() => setAffording(true)}>
        <span className="hub-tile-head">
          <strong>{t("w.shell.hub.afford")}</strong>
          <span className="chev">›</span>
        </span>
        <span className="muted small">{t("w.shell.hub.affordSub")}</span>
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
  const SUB = new Set<Page>(["overview", "accounts", "fixed", "forecast", "debts", "savings", "analysis", "expenses", "fuel", "settings"]);
  return (
    <div className="panel hub">
      <div className="list-card">
        {morePages(pinned).map((id) => (
          <button key={id} className="list-row" onClick={() => onOpen(id)}>
            <NavIcon d={pageInfo(id).icon} className="tab-icon accent-text" />
            <span className="grow">
              <span className="row-title">{pageInfo(id).label}</span>
              <span className="muted small">{SUB.has(id) ? t(`w.shell.more.${id}`) : null}</span>
            </span>
            {counts[id] ? <span className="count-badge">{counts[id]}</span> : null}
            <span className="chev">›</span>
          </button>
        ))}
        <button className="list-row" onClick={onExport}>
          <NavIcon d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6" className="tab-icon accent-text" />
          <span className="grow">
            <span className="row-title">{t("w.shell.more.export")}</span>
            <span className="muted small">{t("w.shell.more.exportSub")}</span>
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
  const options = [...project.persons.map((p) => ({ id: p.id as string | null, label: p.name })), { id: null, label: t("w.shell.settings.nobody") }];
  return (
    <section className="settings-section">
      <h4>{t("w.shell.settings.whoAmI")}</h4>
      <div className="person-switch" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
        {options.map((o) => (
          <button key={o.id ?? "none"} className={personId === o.id ? "active" : ""} disabled={personId === undefined} onClick={() => pick(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
      <p className="muted small">{t("w.shell.settings.whoAmIHint")}</p>
    </section>
  );
}

/** Language of this browser; the server gets it for reminders and push. Reloads so every text follows. */
function LanguageSetting() {
  const change = async (v: LangPref) => {
    setLangPref(v);
    await api("/api/me", { method: "PATCH", body: { lang: effectiveLang() } }).catch(() => undefined);
    location.reload();
  };
  return (
    <section className="settings-section">
      <h4>{t("settings.language")}</h4>
      <select value={langPref()} onChange={(e) => void change(e.target.value as LangPref)} aria-label={t("settings.language")}>
        <option value="auto">{t("settings.language.auto", { lang: t(`settings.language.${browserLang()}`) })}</option>
        <option value="de">{t("settings.language.de")}</option>
        <option value="en">{t("settings.language.en")}</option>
      </select>
      <p className="muted small">{t("w.shell.settings.languageHint")}</p>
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
        <h4>{t("w.shell.settings.persons")}</h4>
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
        <h4>{t("w.shell.settings.bar")}</h4>
        <PinEditor pinned={pinned} onChange={onPinnedChange} />
      </section>
      <LanguageSetting />
      <section className="settings-section">
        <h4>{t("w.shell.settings.exportHelp")}</h4>
        <div className="list-card">
          <button className="list-row" onClick={onExport}>
            <span className="grow row-title">{t("w.shell.more.export")}</span>
            <span className="chev">›</span>
          </button>
          <button className="list-row" onClick={onTour}>
            <span className="grow row-title">{t("w.shell.settings.tour")}</span>
            <span className="chev">›</span>
          </button>
          <button className="list-row" onClick={onVideo}>
            <span className="grow row-title">{t("w.shell.settings.video")}</span>
            <span className="chev">›</span>
          </button>
        </div>
      </section>
      {!planning && <DeleteAccount />}
    </div>
  );
}
