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

  const where = "auf diesem Gerät";
  return (
    <div className="panel narrow members" data-tour="notifications">
      <h3>Erinnerungen (Push)</h3>
      <p className="muted small">
        Du bekommst Erinnerungen zu deinen eigenen Raten, Kosten, Sparzielen und deiner Monatsüberweisung – und zu allem Gemeinsamen.
      </p>

      {state === "unsupported" && <p className="hint">Dieser Browser unterstützt keine Push-Benachrichtigungen.</p>}
      {state === "needs-install" && (
        <p className="hint">
          Am iPhone gibt es Benachrichtigungen nur für die installierte App: in Safari <strong>Teilen → Zum Home-Bildschirm</strong>, dann
          finanzbear vom Home-Bildschirm öffnen und hier aktivieren.
        </p>
      )}
      {state === "denied" && <p className="hint">Benachrichtigungen sind in den Browser-/Systemeinstellungen blockiert.</p>}

      {(state === "off" || state === "on") && (
        <>
          <div className="form-row">
            <label className="field">
              <span>Vorlauf</span>
              <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {[0, 1, 2, 3, 5, 7].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? "am Tag selbst" : n === 1 ? "1 Tag vorher" : `${n} Tage vorher`}
                  </option>
                ))}
              </select>
            </label>
            <div className="field">
              <span>Status {where}</span>
              <strong className={state === "on" ? "pos-text" : "muted"}>{state === "on" ? "aktiv" : "aus"}</strong>
            </div>
          </div>
          <div className="row-buttons">
            {state === "off" ? (
              <button className="primary" disabled={busy} onClick={() => run(() => enablePush(days))}>
                Benachrichtigungen aktivieren
              </button>
            ) : (
              <>
                <button disabled={busy} onClick={() => run(() => enablePush(days).then(() => "Gespeichert."))}>
                  Vorlauf speichern
                </button>
                <button disabled={busy} onClick={() => run(testPush)}>
                  Test senden
                </button>
                <button disabled={busy} onClick={() => run(disablePush)}>
                  Deaktivieren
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
