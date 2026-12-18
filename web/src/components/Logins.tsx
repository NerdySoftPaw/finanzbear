// "Konto": delete the own account. (Sign-in methods: SignIn.tsx.)
import { useState } from "react";
import { confirmDialog } from "../platform";
import { api } from "../sync/http";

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
