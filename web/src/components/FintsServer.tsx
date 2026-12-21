// "FinTS auf dem Server": connections the server fetches about hourly. They are set up in the
// iPhone/Mac app ("Auf Server-Abruf umstellen"); here: status, fetch now, remove.
import { useEffect, useState } from "react";
import { ago, bankConfig, fintsLinks, removeFints, syncFints, type FintsServerLink } from "../bank";
import { confirmDialog } from "../platform";

export function FintsServer({ planId }: { planId: string }) {
  const [on, setOn] = useState(false);
  const [list, setList] = useState<FintsServerLink[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const load = () =>
    fintsLinks(planId)
      .then(setList)
      .catch(() => undefined);
  useEffect(() => {
    bankConfig().then((c) => {
      setOn(!!c.fints);
      if (c.fints) void load();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planId]);
  if (!on || list.length === 0) return null;

  const sync = async (id: string) => {
    const r = await syncFints(planId, id).catch(() => ({ started: false }));
    setNote(r.started ? "Abruf gestartet – die Buchungen kommen gleich." : "Gerade erst abgerufen – in ein paar Minuten noch einmal.");
    setTimeout(() => void load(), 4000);
  };
  const remove = async (l: FintsServerLink) => {
    if (!(await confirmDialog(`${l.bankName} nicht mehr vom Server abrufen?\n\nDie gespeicherte PIN wird vom Server gelöscht. Abgerufene Buchungen bleiben. In der App kannst du die Verbindung wieder auf dem Gerät nutzen.`)))
      return;
    await removeFints(planId, l.id).catch(() => undefined);
    void load();
  };

  return (
    <section className="settings-section">
      <h4>FinTS auf dem Server</h4>
      <div className="list-card">
        {list.map((l) => (
          <div key={l.id} className="list-row">
            <span className="grow">
              <span className="row-title">{l.bankName}</span>
              <br />
              <span className="small muted">
                {l.links.filter((x) => x.planAccount).map((x) => x.name).join(", ")} · abgerufen {ago(l.lastSync)}
              </span>
              {l.lastError && (
                <>
                  <br />
                  <span className={l.needsTan ? "error small" : "warn-text small"}>{l.lastError}</span>
                </>
              )}
            </span>
            <button type="button" className="link small" onClick={() => sync(l.id)}>
              Jetzt abrufen
            </button>
            {l.mine && (
              <button type="button" className="link small danger-link" onClick={() => remove(l)}>
                Entfernen
              </button>
            )}
          </div>
        ))}
      </div>
      <p className="muted small">
        Der Server ruft diese Verbindungen stündlich zwischen 6 und 23 Uhr ab. Einrichten und umstellen geht in der iPhone- und Mac-App (Konten → Bankzugang
        FinTS).
      </p>
      {note && <p className="small">{note}</p>}
    </section>
  );
}
