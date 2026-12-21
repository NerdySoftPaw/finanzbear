// "Bankzugang": the user's own Enable Banking application (BYOK). The key is sent to the
// server once, checked there and stored encrypted; it is never shown again.
import { useEffect, useState } from "react";
import { BANK_GUIDE, bankKey, deleteBankKey, saveBankKey, type BankKeyInfo } from "../bank";
import { t } from "../i18n";
import { confirmDialog } from "../platform";
import { fmtDate } from "../util";

export function BankKeySettings() {
  const [info, setInfo] = useState<BankKeyInfo | null>(null);
  const [off, setOff] = useState(false);
  const [editing, setEditing] = useState(false);
  const [appId, setAppId] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const load = () =>
    bankKey()
      .then((i) => {
        setInfo(i);
        setEditing(!i.configured);
      })
      .catch(() => setOff(true));
  useEffect(() => {
    void load();
  }, []);
  if (off || !info) return null;

  const readFile = async (f: File | undefined) => {
    if (!f) return;
    setKey(await f.text());
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await saveBankKey(appId.trim(), key);
      setKey("");
      setAppId("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!(await confirmDialog(t("w.accounts.bankKey.confirmRemove"))))
      return;
    await deleteBankKey().catch((e) => setError(String(e)));
    await load();
  };
  const copy = async () => {
    await navigator.clipboard.writeText(info.redirectUrl).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <section className="settings-section bank-key">
      <h4>{t("w.accounts.bankKey.title")}</h4>
      <div className="card">
        <p className="small muted">
          {t("w.accounts.bankKey.intro")}{" "}
          <a href={BANK_GUIDE} target="_blank" rel="noreferrer">
            {t("w.accounts.bankKey.guide")}
          </a>
        </p>
        <p className="small">
          {t("w.accounts.bankKey.redirect")} <code>{info.redirectUrl}</code>{" "}
          <button type="button" className="link small" onClick={copy}>
            {copied ? t("w.accounts.bankKey.copied") : t("w.accounts.bankKey.copy")}
          </button>
        </p>
        {info.configured && !editing && (
          <>
            <p className="small">
              {info.readable ? t("w.accounts.bankKey.stored") : t("w.accounts.bankKey.unreadable")} · {t("w.accounts.bankKey.appId")} <code>{info.appId}</code>
              {info.updatedAt && ` · ${t("w.accounts.bankKey.since", { date: fmtDate(new Date(info.updatedAt * 1000).toISOString().slice(0, 10)) })}`}
            </p>
            <div className="row-buttons">
              <button type="button" onClick={() => setEditing(true)}>
                {t("w.accounts.bankKey.replace")}
              </button>
              <button type="button" className="link danger-link" onClick={remove}>
                {t("w.accounts.bankKey.remove")}
              </button>
            </div>
          </>
        )}
        {editing && (
          <>
            <label className="field">
              <span>{t("w.accounts.bankKey.appIdLabel")}</span>
              <input value={appId} autoComplete="off" spellCheck={false} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" onChange={(e) => setAppId(e.target.value)} />
            </label>
            <label className="field">
              <span>{t("w.accounts.bankKey.keyFile")}</span>
              <input type="file" accept=".pem,.key,.txt" onChange={(e) => readFile(e.target.files?.[0])} />
            </label>
            <label className="field">
              <span>{t("w.accounts.bankKey.keyPaste")}</span>
              <textarea
                rows={4}
                value={key}
                spellCheck={false}
                autoComplete="off"
                placeholder="-----BEGIN PRIVATE KEY-----"
                onChange={(e) => setKey(e.target.value)}
              />
            </label>
            <p className="small muted">{t("w.accounts.bankKey.storedNote")}</p>
            <div className="row-buttons">
              <button type="button" className="primary" disabled={busy || !appId.trim() || !key.includes("PRIVATE KEY")} onClick={save}>
                {busy ? t("w.accounts.bankKey.checking") : t("w.accounts.bankKey.save")}
              </button>
              {info.configured && (
                <button type="button" className="link" onClick={() => setEditing(false)}>
                  {t("w.accounts.cancel")}
                </button>
              )}
            </div>
          </>
        )}
        {error && <p className="error small">{error}</p>}
      </div>
    </section>
  );
}
