// "Verbindungen": read-only access for Home Assistant (token) and a private calendar
// link (iCal). Tokens are shown once and can be revoked.
import { useEffect, useState } from "react";
import { api } from "../sync/http";
import { fmtDate } from "../util";

interface TokenInfo {
  id: string;
  kind: "ha" | "ical";
  createdAt: number;
  lastUsed: number | null;
}

const when = (ts: number | null) => (ts ? fmtDate(new Date(ts * 1000).toISOString().slice(0, 10)) : "nie");

export function Connections({ planId }: { planId: string }) {
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [shown, setShown] = useState<{ kind: string; value: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () =>
    api<TokenInfo[]>(`/api/plans/${planId}/tokens`)
      .then(setTokens)
      .catch((e) => setError(String(e)));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planId]);
  const create = async (kind: "ha" | "ical") => {
    const r = await api<{ token: string }>(`/api/plans/${planId}/tokens`, { method: "POST", body: { kind } });
    const value = kind === "ical" ? `${window.location.origin}/api/public/calendar/${r.token}.ics` : r.token;
    setShown({ kind, value });
    void load();
  };
  const revoke = async (id: string) => {
    await api(`/api/plans/${planId}/tokens/${id}`, { method: "DELETE" });
    void load();
  };
  const ical = tokens.find((t) => t.kind === "ical");
  const ha = tokens.filter((t) => t.kind === "ha");
  return (
    <div className="panel narrow connections">
      <h3>Verbindungen</h3>
      {error && <p className="error small">{error}</p>}
      <div className="card">
        <strong>Kalender-Abo</strong>
        <p className="small muted">
          Alle anstehenden Raten, Abbuchungen, Einnahmen und Kündigungsfristen (deine und die gemeinsamen) als Kalender, z. B. in Apple- oder
          Google-Kalender abonnieren. Wer den Link kennt, sieht Termine und Beträge – bei Bedarf neu erzeugen, dann gilt der alte nicht mehr.
        </p>
        {ical && <p className="small">Aktiver Link seit {when(ical.createdAt)} · zuletzt abgerufen {when(ical.lastUsed)}</p>}
        <div className="row-buttons">
          <button type="button" onClick={() => create("ical")}>
            {ical ? "Neuen Link erzeugen" : "Kalender-Link erzeugen"}
          </button>
          {ical && (
            <button type="button" className="link danger-link" onClick={() => revoke(ical.id)}>
              Link löschen
            </button>
          )}
        </div>
      </div>
      <div className="card">
        <strong>Home Assistant</strong>
        <p className="small muted">
          Lese-Token für Sensoren wie „Rest diesen Monat“, „nächste Abbuchung“, „Kontostände“ und „schuldenfrei am“: Abruf über
          <code> GET /api/public/ha</code> mit <code>Authorization: Bearer &lt;Token&gt;</code>.
        </p>
        {ha.map((t) => (
          <div key={t.id} className="settled-row small">
            <span>
              Token {t.id}… · erstellt {when(t.createdAt)} · zuletzt genutzt {when(t.lastUsed)}
            </span>
            <button type="button" className="link danger-link" onClick={() => revoke(t.id)}>
              widerrufen
            </button>
          </div>
        ))}
        <button type="button" onClick={() => create("ha")}>
          Token erzeugen
        </button>
      </div>
      {shown && (
        <div className="modal-backdrop" onMouseDown={() => setShown(null)}>
          <div className="modal small-modal" onMouseDown={(e) => e.stopPropagation()}>
            <h2>{shown.kind === "ical" ? "Kalender-Link" : "Home-Assistant-Token"}</h2>
            <p className="small">Wird nur jetzt angezeigt – kopieren und sicher aufbewahren.</p>
            <input className="token-box" readOnly value={shown.value} onFocus={(e) => e.target.select()} />
            <div className="actions">
              <span />
              <button type="button" onClick={() => void navigator.clipboard?.writeText(shown.value)}>
                Kopieren
              </button>
              <button type="button" className="primary" onClick={() => setShown(null)}>
                Fertig
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
