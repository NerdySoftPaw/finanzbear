// "Belege fehlen": larger one-off purchases without a receipt – upload to Paperless
// right from the list, or mark as "no receipt needed".
import { useMemo, useState } from "react";
import { missingReceipts } from "../core";
import { dismiss } from "../import/assign";
import { uploadDoc, usePaperless } from "../paperless";
import type { Project } from "../types";
import { t } from "../i18n";
import { accountName, fmtDate, money, todayIso } from "../util";

export function MissingReceipts({ project, onChange }: { project: Project; onChange: (p: Project) => void }) {
  const paperless = usePaperless();
  const list = useMemo(() => missingReceipts(project, 100), [project]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  if (!paperless || list.length === 0) return null;
  const upload = async (id: string, file: File) => {
    const b = project.bookings.find((x) => x.id === id);
    if (!b) return;
    setBusy(id);
    try {
      const doc = await uploadDoc(paperless.planId, file, `${b.payee || b.purpose} ${b.date}`.trim());
      onChange({
        ...project,
        bookings: project.bookings.map((x) => (x.id === id ? { ...x, documents: { ...(x.documents ?? {}), [String(doc.id)]: { title: doc.title, added: todayIso() } } } : x)),
      });
    } finally {
      setBusy(null);
    }
  };
  return (
    <details className="card receipts-card" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>
        <strong>{t("w.accounts.receipts.title")}</strong> <span className="muted small">{t("w.accounts.receipts.count", { count: list.length })}</span>
      </summary>
      <ul className="close-list">
        {list.map((b) => (
          <li key={b.id}>
            <div>
              <strong>{b.payee || b.purpose || "–"}</strong> · {fmtDate(b.date)} · {money(b.amount)}
              <div className="small muted">{accountName(project, b.account)}</div>
            </div>
            <div className="row-buttons">
              <label className={`button small ${busy === b.id ? "disabled" : ""}`}>
                {busy === b.id ? t("w.accounts.receipts.uploading") : t("w.accounts.receipts.upload")}
                <input type="file" accept="image/*,application/pdf" hidden onChange={(e) => e.target.files?.[0] && void upload(b.id, e.target.files[0])} />
              </label>
              <button type="button" className="small" onClick={() => onChange(dismiss(project, b.account, `receipt:${b.id}`))}>
                {t("w.accounts.receipts.notNeeded")}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
