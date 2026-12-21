// "Verbindungen": read-only access for Home Assistant (token) and a private calendar
// link (iCal). Tokens are shown once and can be revoked.
import { t } from "../i18n";
import { useEffect, useState } from "react";
import { api } from "../sync/http";
import { fmtDate } from "../util";

interface TokenInfo {
  id: string;
  kind: "ha" | "ical";
  createdAt: number;
  lastUsed: number | null;
}

const when = (ts: number | null) => (ts ? fmtDate(new Date(ts * 1000).toISOString().slice(0, 10)) : t("w.shell.conn.never"));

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
  const ical = tokens.find((x) => x.kind === "ical");
  const ha = tokens.filter((x) => x.kind === "ha");
  const [haA, haB = "", haC = ""] = t("w.shell.conn.haIntro", { endpoint: "\u0001", header: "\u0002" }).split(/[\u0001\u0002]/);
  return (
    <div className="panel narrow connections">
      <h3>{t("w.shell.conn.title")}</h3>
      {error && <p className="error small">{error}</p>}
      <div className="card">
        <strong>{t("w.shell.conn.calendar")}</strong>
        <p className="small muted">
          {t("w.shell.conn.calendarIntro")}
        </p>
        {ical && <p className="small">{t("w.shell.conn.calendarActive", { since: when(ical.createdAt), used: when(ical.lastUsed) })}</p>}
        <div className="row-buttons">
          <button type="button" onClick={() => create("ical")}>
            {ical ? t("w.shell.conn.newLink") : t("w.shell.conn.createLink")}
          </button>
          {ical && (
            <button type="button" className="link danger-link" onClick={() => revoke(ical.id)}>
              {t("w.shell.conn.deleteLink")}
            </button>
          )}
        </div>
      </div>
      <div className="card">
        <strong>Home Assistant</strong>
        <p className="small muted">
          {haA}
          <code>GET /api/public/ha</code>
          {haB}
          <code>{"Authorization: Bearer <Token>"}</code>
          {haC}
        </p>
        {ha.map((tk) => (
          <div key={tk.id} className="settled-row small">
            <span>{t("w.shell.conn.token", { id: tk.id, created: when(tk.createdAt), used: when(tk.lastUsed) })}</span>
            <button type="button" className="link danger-link" onClick={() => revoke(tk.id)}>
              {t("w.shell.conn.revoke")}
            </button>
          </div>
        ))}
        <button type="button" onClick={() => create("ha")}>
          {t("w.shell.conn.createToken")}
        </button>
      </div>
      {shown && (
        <div className="modal-backdrop" onMouseDown={() => setShown(null)}>
          <div className="modal small-modal" onMouseDown={(e) => e.stopPropagation()}>
            <h2>{shown.kind === "ical" ? t("w.shell.conn.calendarLink") : t("w.shell.conn.haToken")}</h2>
            <p className="small">{t("w.shell.conn.shownOnce")}</p>
            <input className="token-box" readOnly value={shown.value} onFocus={(e) => e.target.select()} />
            <div className="actions">
              <span />
              <button type="button" onClick={() => void navigator.clipboard?.writeText(shown.value)}>
                {t("w.shell.conn.copy")}
              </button>
              <button type="button" className="primary" onClick={() => setShown(null)}>
                {t("w.shell.conn.done")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
