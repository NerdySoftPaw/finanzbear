// "FinTS auf dem Server": connections the server fetches about hourly. They are set up in the
// iPhone/Mac app ("Auf Server-Abruf umstellen"); here: status, fetch now, remove.
import { useEffect, useState } from "react";
import { ago, bankConfig, fintsLinks, removeFints, syncFints, type FintsServerLink } from "../bank";
import { t } from "../i18n";
import { confirmDialog } from "../platform";

export function FintsServer({ planId }: { planId: string }) {
  const [on, setOn] = useState(false);
  const [list, setList] = useState<FintsServerLink[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const load = () =>
    fintsLinks(planId)
      .then(setList)
      .catch(() => undefined);
  useEffect(() => {
    bankConfig().then((c) => {
      setOn(!!c.fints);
      if (c.fints) void load();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planId]);
  if (!on || list.length === 0) return null;

  const sync = async (id: string) => {
    const r = await syncFints(planId, id).catch(() => ({ started: false }));
    setNote(r.started ? t("w.accounts.fints.started") : t("w.accounts.fints.tooSoon"));
    setTimeout(() => void load(), 4000);
  };
  const remove = async (l: FintsServerLink) => {
    if (!(await confirmDialog(t("w.accounts.fints.confirmRemove", { bank: l.bankName }))))
      return;
    await removeFints(planId, l.id).catch(() => undefined);
    void load();
  };

  return (
    <section className="settings-section">
      <h4>{t("w.accounts.fints.title")}</h4>
      <div className="list-card">
        {list.map((l) => (
          <div key={l.id} className="list-row">
            <span className="grow">
              <span className="row-title">{l.bankName}</span>
              <br />
              <span className="small muted">
                {l.links.filter((x) => x.planAccount).map((x) => x.name).join(", ")} · {t("w.accounts.fints.fetched", { ago: ago(l.lastSync) })}
              </span>
              {l.lastError && (
                <>
                  <br />
                  <span className={l.needsTan ? "error small" : "warn-text small"}>{l.lastError}</span>
                </>
              )}
            </span>
            <button type="button" className="link small" onClick={() => sync(l.id)}>
              {t("w.accounts.fints.syncNow")}
            </button>
            {l.mine && (
              <button type="button" className="link small danger-link" onClick={() => remove(l)}>
                {t("w.accounts.fints.remove")}
              </button>
            )}
          </div>
        ))}
      </div>
      <p className="muted small">
        {t("w.accounts.fints.hint")}
      </p>
      {note && <p className="small">{note}</p>}
    </section>
  );
}
