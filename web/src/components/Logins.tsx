// "Anmeldung": further login methods (Apple, Google) for the own account, linked in Auth0
// through the finanzbear server. After linking, every method opens the same account.
import { useEffect, useState } from "react";
import { confirmDialog } from "../platform";
import { api } from "../sync/http";

export interface Login {
  provider: string;
  userId: string;
  label: string;
  email: string | null;
  primary: boolean;
}
interface Logins {
  enabled: boolean;
  logins: Login[];
  linkable: { connection: string; label: string; linked: boolean }[];
}

/** `?link=<token>` or `?link_error=…` after the return from Auth0: read once and removed from the URL. */
export function takeLinkResult(): { token: string } | { error: string } | null {
  const q = new URLSearchParams(window.location.search);
  const token = q.get("link");
  const error = q.get("link_error");
  if (token === null && error === null) return null;
  q.delete("link");
  q.delete("link_error");
  const rest = q.toString();
  window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash);
  return token !== null ? { token } : { error: error ?? "" };
}

interface Notice {
  ok: boolean;
  text: string;
}
const LINK_EVENT = "finanzbear:link";

/** Finishes a link started on this device; returns the message for a toast. The result
 * also stays visible in the "Anmeldung" section (a toast is easy to miss). */
export async function completeLink(r: { token: string } | { error: string }): Promise<string> {
  let notice: Notice;
  if ("error" in r) notice = { ok: false, text: `Nicht verknüpft: ${r.error || "abgebrochen"}` };
  else {
    try {
      const done = await api<{ already: boolean; logins: Login[] }>("/api/me/logins/complete", { method: "POST", body: { token: r.token } });
      const last = done.logins[done.logins.length - 1];
      notice = { ok: true, text: done.already ? "Diese Anmeldung gehört schon zu deinem Konto." : `${last?.label ?? "Anmeldung"} verknüpft – du kannst dich jetzt auch so anmelden.` };
    } catch (e) {
      notice = { ok: false, text: `Nicht verknüpft: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  window.dispatchEvent(new CustomEvent<Notice>(LINK_EVENT, { detail: notice }));
  return notice.text;
}

export function LoginMethods() {
  const [data, setData] = useState<Logins | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => {
    const load = () =>
      api<Logins>("/api/me/logins")
        .then(setData)
        .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    void load();
    const onLink = (e: Event) => {
      setNotice((e as CustomEvent<Notice>).detail);
      void load();
    };
    window.addEventListener(LINK_EVENT, onLink);
    return () => window.removeEventListener(LINK_EVENT, onLink);
  }, []);
  if (!data?.enabled && !error) return null;

  const link = async (connection: string) => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api<{ url: string }>("/api/me/logins/link", { method: "POST", body: { connection } });
      window.location.href = url;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const remove = async (l: Login) => {
    if (!(await confirmDialog(`Anmeldung mit ${l.label}${l.email ? ` (${l.email})` : ""} entfernen?`))) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ logins: Login[] }>(`/api/me/logins/${encodeURIComponent(l.provider)}/${encodeURIComponent(l.userId)}`, { method: "DELETE" });
      setData((d) => d && { ...d, logins: r.logins, linkable: d.linkable.map((x) => ({ ...x, linked: r.logins.some((y) => y.provider === x.connection) })) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="settings-section">
      <h4>Anmeldung</h4>
      {notice && <p className={notice.ok ? "hint" : "error small"}>{notice.text}</p>}
      {error && <p className="error small">{error}</p>}
      {data && (
        <>
          <div className="list-card">
            {data.logins.map((l) => (
              <div key={`${l.provider}|${l.userId}`} className="list-row">
                <span className="grow">
                  <span className="row-title">{l.label}</span>
                  <span className="muted small">{l.primary ? `Hauptanmeldung · ${l.email ?? ""}` : (l.email ?? "verknüpft")}</span>
                </span>
                {!l.primary && (
                  <button type="button" className="link danger-link" disabled={busy} onClick={() => remove(l)}>
                    entfernen
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="row-buttons">
            {data.linkable
              .filter((x) => !x.linked)
              .map((x) => (
                <button key={x.connection} type="button" disabled={busy} onClick={() => link(x.connection)}>
                  Mit {x.label} verknüpfen
                </button>
              ))}
          </div>
          <p className="muted small">Verknüpfte Anmeldungen öffnen dasselbe Konto – auch mit „E-Mail verbergen“ bei Apple.</p>
        </>
      )}
    </section>
  );
}

/** Deletes the own account (plans only this user is in go with it, shared plans stay). */
export function DeleteAccount() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    const ok = await confirmDialog(
      "Konto endgültig löschen?\n\nPläne, in denen nur du bist, werden gelöscht. Geteilte Pläne bleiben für die anderen Mitglieder erhalten – wer übrig ist, wird Besitzer. Das lässt sich nicht rückgängig machen.",
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/me", { method: "DELETE" });
      const { cache } = await import("../sync/cache");
      await cache.clear();
      window.location.href = "/";
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <section className="settings-section">
      <h4>Konto</h4>
      <div className="list-card">
        <button className="list-row" disabled={busy} onClick={run}>
          <span className="grow row-title danger-link">{busy ? "Lösche …" : "Konto löschen …"}</span>
        </button>
      </div>
      {error && <p className="error small">{error}</p>}
    </section>
  );
}
