import { t } from "../i18n";
import { useCallback, useEffect, useState } from "react";
import { confirmDialog } from "../platform";
import { logout } from "./Session";
import { api } from "../sync/http";
import type { Member, PlanInfo, User } from "../sync/types";

interface MembersResponse {
  members: Member[];
  invites: string[];
  /** Passkey servers: the sign-up link for a newly invited person (to pass on). */
  link?: string;
}

/** Placeholder marker: the translated sentence is split there to put a bold value in. */
const MARK = "\u0001";
const withBold = (text: string, value: string) => {
  const [a, b = ""] = text.split(MARK);
  return (
    <>
      {a}
      <b>{value}</b>
      {b}
    </>
  );
};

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
    const text = t("w.shell.members.shareText", { plan: plan.name, link: invite.link });
    if (navigator.share) {
      try {
        await navigator.share({ title: t("w.shell.members.shareTitle"), text });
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
    if (!(await confirmDialog(t("w.shell.members.leaveConfirm", { plan: plan.name })))) return;
    try {
      await api(`${base}/members/${me.id}`, { method: "DELETE" });
      onLeft();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="panel narrow members" data-tour="members">
      <h3>{t("w.shell.members.title")}</h3>
      <p className="muted small">
        {t("w.shell.members.intro")}
      </p>
      {error && <p className="error">{error}</p>}
      {!data ? (
        <p className="muted">{t("w.shell.members.loading")}</p>
      ) : (
        <table className="grid">
          <tbody>
            {data.members.map((m) => (
              <tr key={m.userId}>
                <td>
                  <strong>{m.name}</strong>
                  {m.userId === me.id && <span className="muted">{t("w.shell.members.you")}</span>}
                  <div className="muted small">{m.email}</div>
                </td>
                <td>{m.role === "owner" ? t("w.shell.members.owner") : t("w.shell.members.member")}</td>
                <td className="r">
                  {isOwner && m.userId !== me.id && (
                    <button
                      className="icon danger"
                      title={t("w.shell.members.remove")}
                      onClick={async () => {
                        if (await confirmDialog(t("w.shell.members.removeConfirm", { name: m.name })))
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
                    {t("w.shell.members.invited")}
                    {isOwner && (
                      <>
                        {" · "}
                        <button type="button" className="link" onClick={() => void sendInvite(e)}>
                          {t("w.shell.members.newLink")}
                        </button>
                      </>
                    )}
                  </div>
                </td>
                <td>{t("w.shell.members.invite")}</td>
                <td className="r">
                  {isOwner && (
                    <button
                      className="icon danger"
                      title={t("w.shell.members.revoke")}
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
          <input type="email" value={email} placeholder={t("w.shell.members.emailPlaceholder")} onChange={(e) => setEmail(e.target.value)} />
          <button className="primary" type="submit" disabled={!email.includes("@")}>
            {t("w.shell.members.inviteButton")}
          </button>
        </form>
      )}
      {invite && (
        <div className="invite-link">
          <p className="small">
            {withBold(t("w.shell.members.sendLink", { email: MARK }), invite.email)}
          </p>
          <div className="add-row">
            <input readOnly value={invite.link} onFocus={(e) => e.target.select()} aria-label={t("w.shell.members.inviteLink")} />
            <button type="button" className="primary" onClick={() => void share()}>
              {copied ? t("w.shell.members.copied") : t("w.shell.members.share")}
            </button>
          </div>
        </div>
      )}

      <h3 className="spaced">{t("w.shell.members.displayName")}</h3>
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
          {t("w.shell.save")}
        </button>
      </form>
      <p className="muted small">{t("w.shell.members.displayNameHint")}</p>

      <div className="spaced">
        <button className="link danger-link" onClick={leave}>
          {t("w.shell.members.leave")}
        </button>{" "}
        ·{" "}
        <button
          className="link"
          onClick={async () => {
            if (await confirmDialog(t("w.shell.members.logoutConfirm"))) await logout();
          }}
        >
          {t("w.shell.members.logout", { email: me.email })}
        </button>
      </div>
    </div>
  );
}
