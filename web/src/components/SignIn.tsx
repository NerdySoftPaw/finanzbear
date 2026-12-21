// "Passkeys & Anmeldung": the own passkeys and linked accounts at the server's OIDC
// provider (see apps/server/src/passkey.ts and oidc.ts). Shown in the settings.
import { t } from "../i18n";
import { useCallback, useEffect, useState } from "react";
import { confirmDialog } from "../platform";
import { api } from "../sync/http";
import { fmtDate, toIso } from "../util";

export interface AuthMethods {
  /** Always "local" since 1.6.1 (Cloudflare Access is gone). */
  mode: "local" | "access";
  passkeys: boolean;
  oidc: { name: string } | null;
}

let methodsPromise: Promise<AuthMethods | null> | null = null;

/** What this server offers for signing in (cached; null for servers without the endpoint). */
export function useAuthMethods(): AuthMethods | null {
  const [m, setM] = useState<AuthMethods | null>(null);
  useEffect(() => {
    methodsPromise ??= api<AuthMethods>("/api/auth/methods").catch(() => null);
    void methodsPromise.then(setM);
  }, []);
  return m;
}

interface Passkey {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
}
interface OidcLink {
  id: string;
  name: string;
  email: string;
  createdAt: number;
}

const day = (secs: number | null) => (secs ? fmtDate(toIso(new Date(secs * 1000))) : t("w.shell.signin.never"));

/** Browsers with passkeys and the WebAuthn JSON helpers (Safari 18+, Chrome 129+, Firefox 119+). */
export const canPasskey = () =>
  typeof window !== "undefined" && !!window.PublicKeyCredential && typeof PublicKeyCredential.parseCreationOptionsFromJSON === "function";

/** Creates a further passkey for the logged-in account. */
export async function addPasskey(): Promise<void> {
  const o = await api<{ flow: string; options: PublicKeyCredentialCreationOptionsJSON }>("/api/auth/passkey/register/options", { method: "POST", body: { kind: "add" } });
  const cred = (await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(o.options) })) as PublicKeyCredential | null;
  if (!cred) throw new Error(t("w.shell.signin.cancelled"));
  await api("/api/auth/passkey/register/verify", { method: "POST", body: { flow: o.flow, response: cred.toJSON() } });
}

/** Browser errors of a passkey ceremony in plain words. */
export function passkeyError(e: unknown): string {
  if (e instanceof DOMException) {
    if (e.name === "NotAllowedError") return t("w.shell.signin.cancelledDot");
    if (e.name === "InvalidStateError") return t("w.shell.signin.exists");
    if (e.name === "SecurityError") return t("w.shell.signin.security");
  }
  return e instanceof Error ? e.message : String(e);
}

export function SignInMethods() {
  const methods = useAuthMethods();
  const [keys, setKeys] = useState<Passkey[] | null>(null);
  const [links, setLinks] = useState<OidcLink[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setKeys(await api<Passkey[]>("/api/me/passkeys"));
      setLinks(methods?.oidc ? await api<OidcLink[]>("/api/me/oidc") : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [methods]);
  useEffect(() => {
    if (methods) void load();
  }, [methods, load]);
  if (!methods) return null;

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(passkeyError(e));
    } finally {
      setBusy(false);
    }
  };
  const rename = (k: Passkey) => {
    const name = window.prompt(t("w.shell.signin.renamePrompt"), k.name);
    if (name && name.trim() && name.trim() !== k.name) void act(() => api(`/api/me/passkeys/${encodeURIComponent(k.id)}`, { method: "PATCH", body: { name: name.trim() } }));
  };
  const removeKey = async (k: Passkey) => {
    if (await confirmDialog(t("w.shell.signin.deleteConfirm", { name: k.name })))
      void act(() => api(`/api/me/passkeys/${encodeURIComponent(k.id)}`, { method: "DELETE" }));
  };
  const unlink = async (l: OidcLink) => {
    if (await confirmDialog(t("w.shell.signin.unlinkConfirm", { provider: l.name, email: l.email }))) void act(() => api(`/api/me/oidc/${encodeURIComponent(l.id)}`, { method: "DELETE" }));
  };
  const linkOidc = () => {
    const next = window.location.pathname + window.location.search;
    window.location.href = `/auth/oidc/start?link=1&next=${encodeURIComponent(next)}`;
  };

  return (
    <section className="settings-section" data-tour="signin">
      <h4>{t("w.shell.signin.title")}</h4>
      {error && <p className="error small">{error}</p>}
      <div className="list-card">
        {keys?.length === 0 && (
          <div className="list-row">
            <span className="grow muted small">{t("w.shell.signin.none")}</span>
          </div>
        )}
        {keys?.map((k) => (
          <div key={k.id} className="list-row">
            <span className="grow">
              <span className="row-title">{k.name}</span>
              <span className="muted small">
                {t("w.shell.signin.dates", { created: day(k.createdAt), used: day(k.lastUsedAt) })}
              </span>
            </span>
            <button type="button" className="link" disabled={busy} onClick={() => rename(k)}>
              {t("w.shell.signin.rename")}
            </button>
            <button type="button" className="link danger-link" disabled={busy} onClick={() => removeKey(k)}>
              {t("w.shell.signin.delete")}
            </button>
          </div>
        ))}
        {links.map((l) => (
          <div key={l.id} className="list-row">
            <span className="grow">
              <span className="row-title">{l.name}</span>
              <span className="muted small">{l.email}</span>
            </span>
            <button type="button" className="link danger-link" disabled={busy} onClick={() => unlink(l)}>
              {t("w.shell.signin.unlink")}
            </button>
          </div>
        ))}
      </div>
      <div className="row-buttons">
        {canPasskey() ? (
          <button type="button" className="primary" disabled={busy} onClick={() => void act(addPasskey)}>
            {t("w.shell.signin.add")}
          </button>
        ) : (
          <p className="muted small">{t("w.shell.signin.unsupported")}</p>
        )}
        {methods.oidc && (
          <button type="button" disabled={busy} onClick={linkOidc}>
            {links.length === 0 ? t("w.shell.signin.link", { provider: methods.oidc.name }) : t("w.shell.signin.linkMore", { provider: methods.oidc.name })}
          </button>
        )}
      </div>
      <p className="muted small">
        {t("w.shell.signin.explain")}
      </p>
    </section>
  );
}
