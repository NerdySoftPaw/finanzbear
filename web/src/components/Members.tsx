import { useCallback, useEffect, useState } from "react";
import { confirmDialog } from "../platform";
import { logout } from "./Session";
import { api } from "../sync/http";
import type { Member, PlanInfo, User } from "../sync/types";

interface MembersResponse {
  members: Member[];
  invites: string[];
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
  const isOwner = plan.role === "owner";
  const base = `/api/plans/${plan.id}`;

  const run = useCallback(async (p: Promise<MembersResponse>) => {
    setError(null);
    try {
      setData(await p);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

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
        Wer hier eingetragen ist, sieht und bearbeitet den Plan in Echtzeit. Neue Leute müssen zusätzlich in der
        Cloudflare-Access-Regel für finanzbear freigegeben sein.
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
                  <div className="muted small">eingeladen – wird beim ersten Login hinzugefügt</div>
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
            void run(api(`${base}/invites`, { method: "POST", body: { email: email.trim() } })).then(() => setEmail(""));
          }}
        >
          <input type="email" value={email} placeholder="E-Mail-Adresse einladen" onChange={(e) => setEmail(e.target.value)} />
          <button className="primary" type="submit" disabled={!email.includes("@")}>
            Einladen
          </button>
        </form>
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
