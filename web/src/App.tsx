import { useCallback, useEffect, useState } from "react";
import { coreReady } from "./core";
import { LoginScreen, logout, TextPrompt } from "./components/Session";
import { Wizard } from "./components/Wizard";
import { pickTextFile } from "./platform";
import { PlanView } from "./PlanView";
import { cache } from "./sync/cache";
import { api, HttpError } from "./sync/http";
import type { PlanInfo, User } from "./sync/types";
import { Mascot } from "./components/Mascot";
import { lang, t } from "./i18n";
import type { Project } from "./types";

const PLAN_KEY = "finanzbear.plan";

type Boot =
  | { state: "loading" }
  | { state: "login"; message?: string }
  | { state: "error"; message: string }
  | { state: "ready"; me: User; plans: PlanInfo[]; offline: boolean };

async function loadSession(): Promise<Boot> {
  await coreReady;
  try {
    const [me, plans] = await Promise.all([api<User>("/api/me"), api<PlanInfo[]>("/api/plans")]);
    void cache.setMe(me);
    // The server sends push notifications and reminders in this language.
    const l = lang();
    if ((me as User & { lang?: string | null }).lang !== l) void api("/api/me", { method: "PATCH", body: { lang: l } }).catch(() => undefined);
    void cache.setPlans(plans);
    return { state: "ready", me, plans, offline: false };
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) return { state: "login" };
    // Offline: continue with the cached state.
    const [me, plans] = await Promise.all([cache.getMe(), cache.getPlans()]);
    if (me && plans) return { state: "ready", me, plans, offline: true };
    return { state: "error", message: t("w.shell.app.noServer") };
  }
}

export default function App() {
  const [boot, setBoot] = useState<Boot>({ state: "loading" });
  const [planId, setPlanId] = useState<string | null>(() => localStorage.getItem(PLAN_KEY));
  const [dialog, setDialog] = useState<"new" | "rename" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    void loadSession().then(setBoot);
  }, []);
  useEffect(reload, [reload]);

  const selectPlan = (id: string | null) => {
    setPlanId(id);
    if (id) localStorage.setItem(PLAN_KEY, id);
    else localStorage.removeItem(PLAN_KEY);
  };

  if (boot.state === "loading") return <div className="center-screen muted">{t("w.shell.app.loading")}</div>;
  if (boot.state === "login") return <LoginScreen message={boot.message} />;
  if (boot.state === "error")
    return (
      <div className="center-screen">
        <div className="card start">
          <h2>{t("w.shell.app.noConnection")}</h2>
          <p className="muted">{boot.message}</p>
          <div className="actions column">
            <button className="primary" onClick={reload}>
              {t("w.shell.app.retry")}
            </button>
            <button onClick={() => void logout()}>{t("w.shell.app.logoutServer")}</button>
          </div>
        </div>
      </div>
    );

  const { me, plans } = boot;
  const setPlans = (next: PlanInfo[]) => {
    setBoot({ ...boot, plans: next });
    void cache.setPlans(next);
  };
  const refreshPlans = async () => {
    const next = await api<PlanInfo[]>("/api/plans");
    setPlans(next);
    return next;
  };

  const createFromProject = async (project: Project, name: string) => {
    setBusy(true);
    setError(null);
    try {
      const plan = await api<PlanInfo>("/api/plans/import", { method: "POST", body: { name, project } });
      await refreshPlans();
      selectPlan(plan.id);
      setDialog(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const importFile = async () => {
    const file = await pickTextFile(".kostenplan,.json,application/json");
    if (!file) return;
    try {
      const project = JSON.parse(file.text) as Project;
      await createFromProject(project, file.name.replace(/\.(kostenplan|json)$/i, ""));
    } catch (e) {
      setError(t("w.shell.app.fileUnreadable", { error: String(e) }));
    }
  };

  const current = plans.find((p) => p.id === planId) ?? plans[0];

  if (!current || dialog === "new") {
    return (
      <Wizard
        busy={busy}
        onDone={createFromProject}
        onCancel={current ? () => setDialog(null) : undefined}
        footer={
          <>
            {boot.offline && <Mascot pose="sleep" size={100} />}
            {boot.offline && (
              <p className="error">
                {t("w.shell.app.offlineNewPlan")}{" "}
                <button className="link" onClick={reload}>
                  {t("w.shell.app.reconnect")}
                </button>{" "}
                ·{" "}
                <button className="link" onClick={() => void logout()}>
                  {t("w.shell.app.logout")}
                </button>
              </p>
            )}
            {error && <p className="error">{error}</p>}
            <button className="link" onClick={importFile}>
              {t("w.shell.app.importExisting")}
            </button>
          </>
        }
      />
    );
  }

  return (
    <>
      <PlanView
        key={current.id}
        plan={current}
        plans={plans}
        me={me}
        onSelectPlan={selectPlan}
        onNewPlan={() => setDialog("new")}
        onImport={importFile}
        onRename={() => setDialog("rename")}
        onMeChanged={(u) => {
          setBoot({ ...boot, me: u });
          void cache.setMe(u);
        }}
        onLeft={async () => {
          await cache.dropPlan(current.id);
          const next = await refreshPlans().catch(() => plans.filter((p) => p.id !== current.id));
          setPlans(next);
          selectPlan(next[0]?.id ?? null);
        }}
      />
      {dialog === "rename" && (
        <TextPrompt
          title={t("w.shell.app.renameTitle")}
          label={t("w.shell.app.name")}
          initial={current.name}
          confirm={t("w.shell.app.rename")}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await api(`/api/plans/${current.id}`, { method: "PATCH", body: { name } });
            await refreshPlans();
          }}
        />
      )}
      {error && (
        <div className="toasts">
          <div className="toast error" onClick={() => setError(null)}>
            {error}
          </div>
        </div>
      )}
    </>
  );
}
