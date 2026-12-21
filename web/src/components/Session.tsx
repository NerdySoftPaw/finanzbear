import { t } from "../i18n";
import { useState } from "react";
import { Mascot } from "./Mascot";
import { api, webLoginUrl } from "../sync/http";

/** Starts the login: full page redirect through Cloudflare Access. */
export async function startLogin(): Promise<void> {
  window.location.href = webLoginUrl();
}

export function LoginScreen({ message }: { message?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="center-screen">
      <div className="card start">
        <Mascot pose="wave" size={150} label className="logo-mascot" />
        <h1>finanzbear</h1>
        <p className="muted">
          {t("w.shell.login.tagline")}
        </p>
        {message && <p className="error">{message}</p>}
        {error && <p className="error">{error}</p>}
        <div className="actions column">
          <button
            className="primary big"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await startLogin();
              } catch (e) {
                setError(String(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? t("w.shell.login.redirecting") : t("w.shell.login.signIn")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal small-modal" onMouseDown={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function TextPrompt({
  title,
  label,
  initial = "",
  confirm = "OK",
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  initial?: string;
  confirm?: string;
  onSubmit: (value: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!value.trim()) return;
          setBusy(true);
          try {
            await onSubmit(value.trim());
            onClose();
          } catch (err) {
            setError(String(err instanceof Error ? err.message : err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="field">
          <span>{label}</span>
          <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <div className="actions">
          <span className="error">{error}</span>
          <button type="button" onClick={onClose}>
            {t("w.shell.cancel")}
          </button>
          <button className="primary" type="submit" disabled={busy || !value.trim()}>
            {confirm}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Ends the session on this device. */
export async function logout(): Promise<void> {
  await api("/api/auth/logout", { method: "POST", body: {} }).catch(() => undefined);
  const { cache } = await import("../sync/cache");
  await cache.clear();
  window.location.reload();
}
