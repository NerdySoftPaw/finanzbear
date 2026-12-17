import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { assemble, compute, explode, exportXlsx } from "./core";
import { DebtDialog, newDebt } from "./components/DebtDialog";
import { DebtList } from "./components/DebtList";
import { ImportDialog } from "./components/ImportDialog";
import { clearQuickAddParams, readQuickAddParams } from "./components/QuickAdd";
import { QuickActions } from "./quick/QuickActions";
import { api } from "./sync/http";
import { entityKey, type Member } from "./sync/types";
import { Analysis } from "./components/Analysis";
import { Home } from "./components/Home";
import { Fixed, type FixedKind } from "./components/Fixed";
import { MoreHub, PlanHub, Settings } from "./components/Hubs";
import { BottomBar, PageBack, Sidebar } from "./components/Nav";
import { ReserveCard } from "./components/ReserveCard";
import { pageInfo, readPinned, savePinned, toPage, type Page } from "./nav";
import { useIsMobile } from "./useIsMobile";
import { PlanSwitcher } from "./components/PlanSwitcher";
import { SavingsList } from "./components/SavingsList";
import { Expenses } from "./components/Expenses";
import { Accounts } from "./components/Accounts";
import { autoAssignChain } from "./import/chain";
import { takeBankResult } from "./bank";
import { completeLink, takeLinkResult } from "./components/Logins";
import { startLogin } from "./components/Session";
import { SyncStatus } from "./components/SyncStatus";
import { saveFile } from "./platform";
import { PlanStore } from "./sync/store";
import {
  applyScenario,
  applySelected,
  deleteScenarioOp,
  entryField,
  listChanges,
  newScenarioFields,
  routeEdit,
  scenarioChangesFor,
  scenarioOp,
  scenariosOf,
  type Scenario,
} from "./sync/scenario";
import { ScenarioApply, ScenarioBanner, ScenarioMenu } from "./components/Scenarios";
import { Forecast } from "./components/Forecast";
import { MonthReport, takeReportParam } from "./components/MonthReport";
import type { Entity, PlanInfo, User } from "./sync/types";
import type { Debt, Entry, Project, Summary } from "./types";
import { PlanContext } from "./paperless";
import { useTours } from "./tour/useTours";
import { FuelView } from "./fuel/FuelView";
import { VideoModal } from "./components/VideoModal";
import { currentMonth, MONTHS_LONG, newId, nextOccurrence, todayIso } from "./util";

/** Shortcut link parameters, read once at start-up and kept until the form was used
 * (the plan view may mount more than once while loading). */
let pendingQuickAdd = readQuickAddParams();
/** Result of the bank's redirect after connecting an account (read once). */
const bankResult = takeBankResult();
/** Back from Auth0 after linking another login method (read once). */
let linkResult = takeLinkResult();
/** Monthly report requested by the monthly push (`?bericht=YYYY-MM`, read once). */
let pendingReport = takeReportParam();

const TAB_KEY = "finanzbear.tab";
const FIXED_KIND_KEY = "finanzbear.fixed.kind";
/** Active scenario per plan and device (planning mode is view state, not synced). */
const scenarioKey = (planId: string) => `finanzbear.scenario.${planId}`;
function loadScenario(planId: string): string | null {
  try {
    return localStorage.getItem(scenarioKey(planId));
  } catch {
    return null;
  }
}
const toMap = (entities: Entity[]) => new Map(entities.map((e) => [entityKey(e.kind, e.id), e]));

/** Reference month and plan year are per device (not synced). */
interface ViewState {
  year: number;
  referenceMonth: string;
}

function loadView(planId: string): ViewState {
  try {
    const v = JSON.parse(localStorage.getItem(`finanzbear.view.${planId}`) ?? "null");
    if (v?.year && v?.referenceMonth) return v;
  } catch {
    /* ignore */
  }
  const month = currentMonth();
  return { year: Number(month.slice(0, 4)), referenceMonth: month };
}

interface PlanViewProps {
  plan: PlanInfo;
  plans: PlanInfo[];
  me: User;
  onSelectPlan: (id: string) => void;
  onNewPlan: () => void;
  onImport: () => void;
  onRename: () => void;
  onMeChanged: (u: User) => void;
  onLeft: () => void;
}

/** Owns the PlanStore: created and disposed by the effect (safe under StrictMode). */
export function PlanView(props: PlanViewProps) {
  const { plan, me } = props;
  const [store, setStore] = useState<PlanStore | null>(null);
  useEffect(() => {
    const s = new PlanStore(plan.id, me.id);
    setStore(s);
    return () => s.dispose();
  }, [plan.id, me.id]);
  if (!store || store.planId !== plan.id) return <div className="center-screen muted">Lade …</div>;
  return (
    <PlanContext.Provider value={{ planId: plan.id }}>
      <PlanViewInner {...props} store={store} />
    </PlanContext.Provider>
  );
}

function PlanViewInner({
  store,
  plan,
  plans,
  me,
  onSelectPlan,
  onNewPlan,
  onImport,
  onRename,
  onMeChanged,
  onLeft,
}: PlanViewProps & { store: PlanStore }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);

  const [view, setView] = useState<ViewState>(() => loadView(plan.id));
  useEffect(() => setView(loadView(plan.id)), [plan.id]);
  useEffect(() => {
    try {
      localStorage.setItem(`finanzbear.view.${plan.id}`, JSON.stringify(view));
    } catch {
      /* ignore */
    }
  }, [plan.id, view]);

  const savedTab = (() => {
    try {
      return localStorage.getItem(TAB_KEY);
    } catch {
      return null;
    }
  })();
  const [page, setPage] = useState<Page>(() => toPage(savedTab) ?? "overview");
  const [fixedKind, setFixedKindState] = useState<FixedKind>(() => {
    try {
      return savedTab === "incomes" || localStorage.getItem(FIXED_KIND_KEY) === "incomes" ? "incomes" : "costs";
    } catch {
      return "costs";
    }
  });
  const setFixedKind = (k: FixedKind) => {
    setFixedKindState(k);
    try {
      localStorage.setItem(FIXED_KIND_KEY, k);
    } catch {
      /* ignore */
    }
  };
  useEffect(() => {
    try {
      localStorage.setItem(TAB_KEY, page);
    } catch {
      /* ignore */
    }
    store.setPresence(page);
    // Each page starts at the top (the scroll container is <main> on desktop, the page on phones).
    document.querySelector("main")?.scrollTo(0, 0);
    window.scrollTo(0, 0);
  }, [page, store]);

  // Tours and old links still use the tab ids of earlier versions ("costs", "persons" …).
  const selectTab = useCallback((t: string) => {
    if (t === "costs" || t === "incomes") setFixedKindState(t);
    setPage(toPage(t) ?? "overview");
  }, []);
  const isMobile = useIsMobile();
  const [pinned, setPinnedState] = useState<Page[]>(readPinned);
  const setPinned = (ids: Page[]) => {
    savePinned(ids);
    setPinnedState(ids);
  };
  const [video, setVideo] = useState(false);
  const tours = useTours({ userId: me.id, name: me.name, tab: page === "fixed" ? fixedKind : page, ready: snap.loaded, setTab: selectTab });

  // Planning mode: the active scenario laid over the real data. Everything below works
  // on `project`; only `realProject` is the truth (bank matching, apply dialog).
  const [scenarioId, setScenarioIdState] = useState<string | null>(() => loadScenario(plan.id));
  useEffect(() => setScenarioIdState(loadScenario(plan.id)), [plan.id]);
  const setScenarioId = useCallback(
    (id: string | null) => {
      setScenarioIdState(id);
      try {
        if (id) localStorage.setItem(scenarioKey(plan.id), id);
        else localStorage.removeItem(scenarioKey(plan.id));
      } catch {
        /* ignore */
      }
    },
    [plan.id],
  );
  const realMap = useMemo(() => toMap(snap.entities), [snap.entities]);
  const scenarios = useMemo(() => scenariosOf(snap.entities), [snap.entities]);
  const scenario = scenarios.find((s) => s.id === scenarioId) ?? null;
  // Deleted elsewhere: back to the real data – but only when the deletion is known.
  // A scenario that is merely not loaded yet keeps planning mode on (and blocks writes).
  const scenarioDeleted = !!scenarioId && snap.entities.some((e) => e.kind === "scenario" && e.id === scenarioId && e.deleted);
  const scenarioMissing = !!scenarioId && !scenario;
  useEffect(() => {
    if (scenarioDeleted) setScenarioId(null);
  }, [scenarioDeleted, setScenarioId]);
  // A scenario straight from a computed project (rescheduling, payoff strategy): one op
  // with all differences, so there is no "scenario still loading" gap.
  const createScenarioFrom = useCallback(
    (name: string, next: Project) => {
      const id = newId();
      const empty: Scenario = { id, name, note: "", entries: new Map() };
      const changes = scenarioChangesFor(toMap(store.getSnapshot().entities), empty, explode(next));
      store.write([scenarioOp(id, { ...newScenarioFields(name, me.id), ...changes })]);
      setScenarioId(id);
      setPage("forecast");
    },
    [store, me.id, setScenarioId],
  );
  const planContext = useMemo(() => ({ planId: plan.id, planning: !!scenarioId, createScenarioFrom }), [plan.id, scenarioId, createScenarioFrom]);
  const changes = useMemo(() => (scenario ? listChanges(realMap, scenario) : []), [realMap, scenario]);
  const [applying, setApplying] = useState(false);
  // Other scenarios as projects – only needed in the forecast tab of planning mode.
  const otherScenarios = useMemo(
    () =>
      scenario && page === "forecast"
        ? scenarios
            .filter((s) => s.id !== scenario.id)
            .map((s) => ({ id: s.id, name: s.name, project: assemble([...applyScenario(realMap, s).values()], view.year, view.referenceMonth) }))
        : [],
    [scenario, scenarios, realMap, page, view.year, view.referenceMonth],
  );
  const [report, setReport] = useState<string | null>(pendingReport);

  const realProject: Project = useMemo(
    () => assemble(snap.entities, view.year, view.referenceMonth),
    [snap.entities, view.year, view.referenceMonth],
  );
  const project: Project = useMemo(
    () => (scenario ? assemble([...applyScenario(realMap, scenario).values()], view.year, view.referenceMonth) : realProject),
    [scenario, realMap, realProject, view.year, view.referenceMonth],
  );

  const [summary, setSummary] = useState<Summary | null>(null);
  useEffect(() => {
    let alive = true;
    compute(project).then((s) => alive && setSummary(s));
    return () => {
      alive = false;
    };
  }, [project]);

  const update = useCallback(
    (next: Project) => {
      setView((v) =>
        v.year === next.year && v.referenceMonth === next.referenceMonth
          ? v
          : { year: next.year, referenceMonth: next.referenceMonth },
      );
      const entities = explode(next);
      // Read the latest state from the store: several updates may happen before a re-render.
      const live = store.getSnapshot().entities;
      const sc = scenarioId ? scenariosOf(live).find((s) => s.id === scenarioId) : undefined;
      if (scenarioId && !sc) {
        // Planning mode, but the scenario is not loaded (yet): never fall back to real data.
        setToast("Planspiel wird noch geladen – Änderung nicht gespeichert");
        window.setTimeout(() => setToast(null), 4000);
      } else if (sc) {
        // Facts (bookings, assignments, paid marks …) stay real even in planning mode.
        const { realOps, scenarioFields } = routeEdit(toMap(live), sc, entities);
        if (realOps.length > 0) store.write(realOps);
        if (Object.keys(scenarioFields).length > 0) store.write([scenarioOp(sc.id, scenarioFields)]);
      } else {
        store.update(entities);
      }
    },
    [store, scenarioId],
  );

  const createScenario = (name: string, copyOf?: Scenario) => {
    const id = newId();
    store.write([scenarioOp(id, newScenarioFields(name, me.id, copyOf))]);
    setScenarioId(id);
  };
  const applyScenarioChanges = (keys: Set<string>) => {
    if (!scenario) return;
    const { next, scenarioFields } = applySelected(realMap, scenario, keys);
    store.update(next);
    store.write([scenarioOp(scenario.id, scenarioFields)]);
    setToast(`${keys.size} ${keys.size === 1 ? "Änderung" : "Änderungen"} in die echten Daten übernommen`);
    window.setTimeout(() => setToast(null), 4000);
  };

  // Bank bookings fetched by the server: confirm sure matches with the plan, pair returned
  // debits. Transfers to the joint account are detected before matching (no planned payments).
  // Always on the real data, also in planning mode.
  const unmatchedBank = realProject.bookings
    .filter((b) => b.source !== "manual" && (!b.matched || b.matched.startsWith("transfer:")))
    .map((b) => `${b.id}:${b.amount}`)
    .join(",");
  useEffect(() => {
    if (!unmatchedBank) return;
    // Rules → returned debits → transfers → sure matches (order: packages/client/src/import/chain.ts).
    const next = autoAssignChain(realProject, todayIso());
    if (next) store.update(explode(next));
    // Only when new unmatched bank bookings arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unmatchedBank]);

  // Back from the bank: show the result on the accounts tab.
  useEffect(() => {
    if (!bankResult) return;
    setPage("accounts");
    setToast(bankResult.ok ? "Bank verbunden – Kontostand und Buchungen werden abgerufen" : `Bank nicht verbunden: ${bankResult.detail || "abgebrochen"}`);
    window.setTimeout(() => setToast(null), 6000);
  }, []);

  // Back from Auth0: finish the link and show the result in the settings.
  useEffect(() => {
    const r = linkResult;
    if (!r) return;
    linkResult = null;
    setPage("settings");
    void completeLink(r).then((msg) => {
      setToast(msg);
      window.setTimeout(() => setToast(null), 6000);
    });
  }, []);

  // Cost → instalment payment: the form opens prefilled; saving swaps the entries.
  const [converting, setConverting] = useState<{ from: Entry; draft: Debt } | null>(null);
  const startConvert = (e: Entry) => {
    const once = e.interval === "once";
    setConverting({
      from: e,
      draft: {
        ...newDebt(project, e.owner),
        name: e.name,
        provider: "Sonstiges",
        kind: "installments",
        rate: e.amount,
        interval: once ? "monthly" : e.interval,
        // The remaining amount is "as of today", so the next payment is the next date from today on.
        firstDueDate: once ? e.startDate : nextOccurrence(e.startDate, e.interval, todayIso()),
        purchaseDate: null,
        currentBalance: once ? null : 0,
        note: e.note,
      },
    });
  };

  const [importing, setImporting] = useState(false);
  // Shortcut link (/?add=auslage&betrag=…): opened once; the URL parameters stay until
  // used, because a service worker update reloads the page right after the start.
  const [initialQuick] = useState(pendingQuickAdd);
  const quickUsed = useCallback(() => {
    pendingQuickAdd = null;
    clearQuickAddParams();
  }, []);
  const [myPerson, setMyPerson] = useState<string | null>(null);
  useEffect(() => {
    api<{ members: Member[] }>(`/api/plans/${plan.id}/members`)
      .then((r) => setMyPerson(r.members.find((m) => m.userId === me.id)?.personId ?? null))
      .catch(() => undefined);
  }, [plan.id, me.id]);
  const [toast, setToast] = useState<string | null>(null);
  const exportFile = async () => {
    const [y, m] = view.referenceMonth.split("-").map(Number);
    try {
      const ok = await saveFile(
        await exportXlsx(project),
        `${snap.name ?? plan.name} ${MONTHS_LONG[m - 1]} ${y}.xlsx`,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      if (ok) {
        setToast("Excel exportiert");
        window.setTimeout(() => setToast(null), 3000);
      }
    } catch (e) {
      setToast(`Export fehlgeschlagen: ${e}`);
    }
  };

  const counts: Partial<Record<Page, number>> = {
    accounts: scenario ? 0 : project.bookings.filter((b) => b.source !== "manual" && !b.matched).length,
    expenses: summary?.ledger.openCount,
  };

  const planSwitcher = (
    <PlanSwitcher
      plans={plans}
      current={plan}
      name={snap.name ?? plan.name}
      onSelect={onSelectPlan}
      onNew={onNewPlan}
      onImport={onImport}
      onRename={onRename}
      onTour={tours.restart}
      onVideo={() => setVideo(true)}
    />
  );
  const scenarioMenu = (
    <ScenarioMenu
      scenarios={scenarios}
      active={scenario}
      changes={changes.filter((c) => c.type !== "stale").length}
      onSelect={setScenarioId}
      onCreate={createScenario}
      onRename={(sc, name) => store.write([scenarioOp(sc.id, { name })])}
      onDelete={(sc) => {
        store.write([deleteScenarioOp(sc.id)]);
        setScenarioId(null);
      }}
      onApply={() => setApplying(true)}
      stale={changes.filter((c) => c.type === "stale").length}
      onCleanup={() => {
        if (!scenario) return;
        const stale = changes.filter((c) => c.type === "stale");
        store.write([scenarioOp(scenario.id, Object.fromEntries(stale.map((c) => [entryField(c.kind, c.id), null])))]);
        setToast(`${stale.length} veraltete Einträge aus dem Planspiel entfernt`);
        window.setTimeout(() => setToast(null), 3000);
      }}
    />
  );
  const info = pageInfo(page);

  return (
    <PlanContext.Provider value={planContext}>
    <div className={`app ${scenario ? "planning" : ""} ${isMobile ? "is-mobile" : "is-desktop"}`}>
      {!isMobile && (
        <Sidebar
          top={planSwitcher}
          active={page}
          counts={counts}
          onSelect={setPage}
          footer={
            <button className="side-item" onClick={exportFile} title="Plan als Excel-Datei mit Formeln">
              <svg className="tab-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6" />
              </svg>
              <span>Excel-Export</span>
            </button>
          }
        />
      )}
      <div className="app-main">
      <header className="topbar">
        {isMobile ? planSwitcher : <h1 className="page-title">{info.label}</h1>}
        <div className="top-actions" data-tour="actions">
          {scenarioMenu}
          <SyncStatus snap={snap} />
        </div>
      </header>

      {scenarioMissing && !scenarioDeleted && (
        <div className="banner scenario-banner" role="status">
          Planspiel wird geladen … Änderungen sind so lange gesperrt.
          <button onClick={() => setScenarioId(null)}>Planmodus beenden</button>
        </div>
      )}
      {scenario && (
        <ScenarioBanner
          scenario={scenario}
          changes={changes.filter((c) => c.type !== "stale").length}
          onApply={() => setApplying(true)}
          onExit={() => setScenarioId(null)}
        />
      )}
      {snap.status === "unauthorized" && (
        <div className="banner">
          Deine Anmeldung ist abgelaufen. Änderungen bleiben auf diesem Gerät gespeichert.
          <button
            className="primary"
            onClick={async () => {
              await startLogin();
              store.reconnect();
            }}
          >
            Neu anmelden
          </button>
        </div>
      )}
      {snap.status === "gone" && (
        <div className="banner">
          Dieser Plan wurde gelöscht oder du hast keinen Zugriff mehr.
          <button onClick={onLeft}>Anderen Plan wählen</button>
        </div>
      )}

      <main>
        {isMobile && (info.parent ? <PageBack page={page} onSelect={setPage} /> : page !== "overview" && <h1 className="page-h1">{info.label}</h1>)}
        {!snap.loaded ? (
          <div className="empty">Lade Plan …</div>
        ) : (
          <>
            {page === "overview" && (
              <Home
                planId={plan.id}
                project={project}
                summary={summary}
                me={myPerson}
                onChange={(patch) => update({ ...project, ...patch })}
                onReconcile={() => setImporting(true)}
                onOpen={setPage}
              />
            )}
            {page === "accounts" && <Accounts project={project} me={myPerson} onChange={update} onImport={() => setImporting(true)} />}
            {page === "fixed" && (
              <Fixed
                project={project}
                summary={summary}
                kind={fixedKind}
                onKind={setFixedKind}
                onChange={(kind, entries) => update({ ...project, [kind]: entries })}
                onConvert={startConvert}
                onImport={() => setImporting(true)}
                onShowFuel={() => setPage("fuel")}
                onShowDebts={() => setPage("debts")}
              />
            )}
            {page === "plan" && (
              <PlanHub
                project={project}
                summary={summary}
                scenarioMenu={scenarioMenu}
                onOpen={setPage}
                onAddDebt={(d) => update({ ...project, debts: [...project.debts, d] })}
              />
            )}
            {page === "forecast" && <Forecast project={project} real={scenario ? realProject : null} scenarioName={scenario?.name} others={otherScenarios} />}
            {page === "debts" && <DebtList project={project} summary={summary} onChange={(debts) => update({ ...project, debts })} />}
            {page === "savings" && (
              <SavingsList
                project={project}
                summary={summary}
                onChange={(savings) => update({ ...project, savings })}
                extra={summary && <ReserveCard project={project} summary={summary} onChange={(patch) => update({ ...project, ...patch })} />}
              />
            )}
            {page === "analysis" && (
              <Analysis
                planId={plan.id}
                project={project}
                summary={summary}
                onChange={(patch) => update({ ...project, ...patch })}
                onReconcile={() => setImporting(true)}
              />
            )}
            {page === "more" && <MoreHub pinned={pinned} counts={counts} onOpen={setPage} onExport={exportFile} />}
            {page === "expenses" && (
              <Expenses project={project} summary={summary} defaultPayer={myPerson} onChange={(expenses) => update({ ...project, expenses })} />
            )}
            {page === "fuel" && <FuelView project={project} summary={summary} onChange={update} />}
            {page === "settings" && (
              <Settings
                plan={plan}
                me={me}
                project={project}
                planning={!!scenario}
                pinned={pinned}
                onChange={update}
                onPinnedChange={setPinned}
                onMyPerson={setMyPerson}
                onMeChanged={onMeChanged}
                onLeft={onLeft}
                onExport={exportFile}
                onTour={tours.restart}
                onVideo={() => setVideo(true)}
              />
            )}
          </>
        )}
      </main>
      </div>
      {isMobile && <BottomBar pinned={pinned} active={page} counts={counts} onSelect={setPage} />}

      {tours.element}
      {video && <VideoModal onClose={() => setVideo(false)} />}
      {snap.loaded && (
        <QuickActions
          project={project}
          summary={summary}
          me={myPerson}
          tab={page === "fixed" ? fixedKind : page}
          initial={initialQuick}
          onUsed={quickUsed}
          onChange={update}
          onImport={() => setImporting(true)}
          onToast={(msg) => {
            setToast(msg);
            window.setTimeout(() => setToast(null), 3000);
          }}
        />
      )}

      {report && snap.loaded && (
        <MonthReport
          project={realProject}
          month={report}
          onClose={() => {
            pendingReport = null;
            setReport(null);
          }}
        />
      )}

      {applying && scenario && (
        <ScenarioApply scenario={scenario} changes={changes} onApply={applyScenarioChanges} onClose={() => setApplying(false)} />
      )}

      {importing && scenario && (
        <div className="modal-backdrop" onMouseDown={() => setImporting(false)}>
          <div className="modal small-modal" onMouseDown={(e) => e.stopPropagation()}>
            <h2>Im Planspiel nicht verfügbar</h2>
            <p>Kontoauszüge und Abgleich arbeiten mit echten Buchungen. Beende das Planspiel, um zu importieren.</p>
            <div className="actions">
              <span />
              <button className="primary" onClick={() => setImporting(false)}>
                OK
              </button>
            </div>
          </div>
        </div>
      )}
      {importing && !scenario && (
        <ImportDialog
          project={project}
          onClose={() => setImporting(false)}
          onReconcile={(next, summary) => {
            update(next);
            setImporting(false);
            setToast(`Kontoabgleich: ${summary}`);
            window.setTimeout(() => setToast(null), 4000);
          }}
          onImport={(add) => {
            update({
              ...project,
              costs: [...project.costs, ...add.costs],
              incomes: [...project.incomes, ...add.incomes],
              debts: [...project.debts, ...add.debts],
            });
            setImporting(false);
            const n = add.costs.length + add.incomes.length + add.debts.length;
            setToast(`${n} Einträge aus dem Kontoauszug übernommen`);
            window.setTimeout(() => setToast(null), 3000);
          }}
        />
      )}

      {converting && (
        <DebtDialog
          project={project}
          initial={converting.draft}
          onClose={() => setConverting(null)}
          onSave={(d) => {
            update({
              ...project,
              costs: project.costs.filter((c) => c.id !== converting.from.id),
              debts: [...project.debts, d],
            });
            setConverting(null);
            setPage("debts");
            setToast(`„${d.name}“ ist jetzt unter Kredite & Raten`);
            window.setTimeout(() => setToast(null), 3000);
          }}
        />
      )}

      <div className="toasts">
        {snap.notices.map((n) => (
          <div key={n.id} className="toast">
            {n.text}
          </div>
        ))}
        {toast && <div className="toast">{toast}</div>}
      </div>
    </div>
    </PlanContext.Provider>
  );
}
