import { t } from "../i18n";
import { useEffect, useState } from "react";
import { disablePush, enablePush, leadDays, pushState, testPush, type PushState } from "../notifications";
import type { PlanInfo } from "../sync/types";

/** Reminders on this device ("Ich bin" decides which ones: see Settings). */
export function NotificationSettings({ plan }: { plan: PlanInfo }) {
  const [state, setState] = useState<PushState | null>(null);
  const [days, setDays] = useState(leadDays());
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void pushState().then(setState);
  }, [plan.id]);

  const run = async (f: () => Promise<string | void>) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await f();
      if (r) setMsg(r);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setState(await pushState());
    }
  };

  const where = t("w.shell.push.where");
  const [installA, installB = ""] = t("w.shell.push.needsInstall", { steps: "\u0001" }).split("\u0001");
  return (
    <div className="panel narrow members" data-tour="notifications">
      <h3>{t("w.shell.push.title")}</h3>
      <p className="muted small">
        {t("w.shell.push.intro")}
      </p>

      {state === "unsupported" && <p className="hint">{t("w.shell.push.unsupported")}</p>}
      {state === "needs-install" && (
        <p className="hint">
          {installA}
          <strong>{t("w.shell.push.needsInstallSteps")}</strong>
          {installB}
        </p>
      )}
      {state === "denied" && <p className="hint">{t("w.shell.push.denied")}</p>}

      {(state === "off" || state === "on") && (
        <>
          <div className="form-row">
            <label className="field">
              <span>{t("w.shell.push.lead")}</span>
              <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {[0, 1, 2, 3, 5, 7].map((n) => (
                  <option key={n} value={n}>
                    {t("w.shell.push.leadDays", { count: n })}
                  </option>
                ))}
              </select>
            </label>
            <div className="field">
              <span>{t("w.shell.push.status", { where })}</span>
              <strong className={state === "on" ? "pos-text" : "muted"}>{state === "on" ? t("w.shell.push.on") : t("w.shell.push.off")}</strong>
            </div>
          </div>
          <div className="row-buttons">
            {state === "off" ? (
              <button className="primary" disabled={busy} onClick={() => run(() => enablePush(days))}>
                {t("w.shell.push.enable")}
              </button>
            ) : (
              <>
                <button disabled={busy} onClick={() => run(() => enablePush(days).then(() => t("w.shell.push.saved")))}>
                  {t("w.shell.push.saveLead")}
                </button>
                <button disabled={busy} onClick={() => run(testPush)}>
                  {t("w.shell.push.test")}
                </button>
                <button disabled={busy} onClick={() => run(disablePush)}>
                  {t("w.shell.push.disable")}
                </button>
              </>
            )}
          </div>
        </>
      )}
      {msg && <p className="muted small">{msg}</p>}
    </div>
  );
}
