import { useCallback, useEffect, useState } from "react";
import { confirmDialog } from "../platform";
import { logout } from "./Session";
import { api } from "../sync/http";
import type { Member, PlanInfo, User } from "../sync/types";
import { useAuthMethods } from "./SignIn";

interface MembersResponse {
  members: Member[];
  invites: string[];
  /** Passkey servers: the sign-up link for a newly invited person (to pass on). */
  link?: string;
}

/** Who has access to the plan (app users, not the persons of the plan). */
export function Members({
  plan,
  me,
  onMeChanged,
  onLeft,
}: {
  plan: PlanInfo;
  me: User;
  onMeChanged: (u: User) => void;
  onLeft: () => void;
}) {
  const [data, setData] = useState<MembersResponse | null>(null);
  const [email, setEmail] = useState("");
  const [myName, setMyName] = useState(me.name);
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<{ email: string; link: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const methods = useAuthMethods();
  const isOwner = plan.role === "owner";
  const base = `/api/plans/${plan.id}`;

  const run = useCallback(async (p: Promise<MembersResponse>) => {
    setError(null);
    try {
      const r = await p;
      setData(r);
      return r;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, []);

  /** Invites (again): on passkey servers this also yields a fresh sign-up link. */
  const sendInvite = async (address: string) => {
    const r = await run(api<MembersResponse>(`${base}/invites`, { method: "POST", body: { email: address } }));
    setCopied(false);
    setInvite(r?.link ? { email: address, link: r.link } : null);
    return r;
  };
  const share = async () => {
    if (!invite) return;
    const text = `Du bist zu „${plan.name}“ in finanzbear eingeladen. Leg hier deinen Zugang an: ${invite.link}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "Einladung zu finanzbear", text });
        return;
      } catch {
        /* cancelled → copy instead */
      }
    }
    await navigator.clipboard.writeText(invite.link);
    setCopied(true);
  };

  useEffect(() => {
    void run(api<MembersResponse>(`${base}/members`));
  }, [base, run]);

  const leave = async () => {
    if (!(await confirmDialog(`„${plan.name}“ verlassen? Du verlierst den Zugriff auf diesen Plan.`))) return;
    try {
      await api(`${base}/members/${me.id}`, { method: "DELETE" });
      onLeft();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="panel narrow members" data-tour="members">
      <h3>Zugriff auf diesen Plan</h3>
      <p className="muted small">
        Wer hier eingetragen ist, sieht und bearbeitet den Plan in Echtzeit.
        {methods?.mode === "access"
          ? " Neue Leute müssen zusätzlich in der Cloudflare-Access-Regel für finanzbear freigegeben sein."
          : " Neue Leute bekommen einen Einladungslink, mit dem sie ihren Zugang anlegen."}
      </p>
      {error && <p className="error">{error}</p>}
      {!data ? (
        <p className="muted">Lade … (nur online verfügbar)</p>
      ) : (
        <table className="grid">
          <tbody>
            {data.members.map((m) => (
              <tr key={m.userId}>
                <td>
                  <strong>{m.name}</strong>
                  {m.userId === me.id && <span className="muted"> (du)</span>}
                  <div className="muted small">{m.email}</div>
                </td>
                <td>{m.role === "owner" ? "Besitzer" : "Mitglied"}</td>
                <td className="r">
                  {isOwner && m.userId !== me.id && (
                    <button
                      className="icon danger"
                      title="Entfernen"
                      onClick={async () => {
                        if (await confirmDialog(`${m.name} den Zugriff entziehen?`))
                          void run(api(`${base}/members/${m.userId}`, { method: "DELETE" }));
                      }}
                    >
                      ✕
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {data.invites.map((e) => (
              <tr key={e}>
                <td>
                  {e}
                  <div className="muted small">
                    eingeladen – wird beim ersten Login hinzugefügt
                    {isOwner && methods?.mode === "local" && (
                      <>
                        {" · "}
                        <button type="button" className="link" onClick={() => void sendInvite(e)}>
                          neuer Link
                        </button>
                      </>
                    )}
                  </div>
                </td>
                <td>Einladung</td>
                <td className="r">
                  {isOwner && (
                    <button
                      className="icon danger"
                      title="Einladung zurückziehen"
                      onClick={() => void run(api(`${base}/invites/${encodeURIComponent(e)}`, { method: "DELETE" }))}
                    >
                      ✕
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {isOwner && (
        <form
          className="add-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!email.trim()) return;
            void sendInvite(email.trim()).then(() => setEmail(""));
          }}
        >
          <input type="email" value={email} placeholder="E-Mail-Adresse einladen" onChange={(e) => setEmail(e.target.value)} />
          <button className="primary" type="submit" disabled={!email.includes("@")}>
            Einladen
          </button>
        </form>
      )}
      {invite && (
        <div className="invite-link">
          <p className="small">
            Schick diesen Link an <b>{invite.email}</b> – er ist 7 Tage gültig und nur einmal nutzbar:
          </p>
          <div className="add-row">
            <input readOnly value={invite.link} onFocus={(e) => e.target.select()} aria-label="Einladungslink" />
            <button type="button" className="primary" onClick={() => void share()}>
              {copied ? "Kopiert" : "Teilen"}
            </button>
          </div>
        </div>
      )}

      <h3 className="spaced">Dein Anzeigename</h3>
      <form
        className="add-row"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            onMeChanged(await api<User>("/api/me", { method: "PATCH", body: { name: myName.trim() } }));
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
          }
        }}
      >
        <input value={myName} onChange={(e) => setMyName(e.target.value)} />
        <button type="submit" disabled={!myName.trim() || myName.trim() === me.name}>
          Speichern
        </button>
      </form>
      <p className="muted small">So sehen dich die anderen, wenn du gerade im Plan bist.</p>

      <div className="spaced">
        <button className="link danger-link" onClick={leave}>
          Plan verlassen
        </button>{" "}
        ·{" "}
        <button
          className="link"
          onClick={async () => {
            if (await confirmDialog("Auf diesem Gerät abmelden? Noch nicht synchronisierte Änderungen gehen verloren.")) await logout();
          }}
        >
          Abmelden ({me.email})
        </button>
      </div>
    </div>
  );
}
