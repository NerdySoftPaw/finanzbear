// Monthly transfer to the joint account: done? (manual entry or detected from bookings)
import { useState } from "react";
import type { PersonSummary, Project, Transfer } from "../types";
import { currentMonth, fmtDate, money, todayIso } from "../util";
import { AmountInput, DateInput } from "./Fields";

/** Save / reset handlers for TransferStatus. */
export function transferHandlers(project: Project, onChange: (patch: Partial<Project>) => void) {
  return {
    onSave: (t: Transfer) => onChange({ transfers: [...project.transfers.filter((x) => x.id !== t.id), t] }),
    onReset: (id: string) => {
      // A detected transfer the user removes: its bookings no longer count as one.
      const t = project.transfers.find((x) => x.id === id);
      const key = t ? `transfer:${t.person}:${t.month}` : "";
      onChange({
        transfers: project.transfers.filter((x) => x.id !== id),
        ...(t?.auto ? { bookings: project.bookings.map((b) => (b.matched === key ? { ...b, matched: "none" } : b)) } : {}),
      });
    },
  };
}

/** Monatsabschluss: has this person transferred their share for the reference month? */
export function TransferStatus({
  person,
  month,
  onSave,
  onReset,
}: {
  person: PersonSummary;
  month: string;
  onSave: (t: Transfer) => void;
  onReset: (id: string) => void;
}) {
  const id = `${month}:${person.id}`;
  const done = person.transferDone;
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState(person.transferDue);
  const [date, setDate] = useState(todayIso());

  if (editing)
    return (
      <form
        className="transfer-form"
        onSubmit={(e) => {
          e.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur();
          window.setTimeout(() => {
            onSave({ id, month, person: person.id, amount, date, note: "" });
            setEditing(false);
          }, 0);
        }}
      >
        <AmountInput value={amount} onChange={(v) => setAmount(v ?? 0)} />
        <DateInput value={date} onChange={(v) => v && setDate(v)} />
        <button className="primary" type="submit">
          OK
        </button>
        <button type="button" onClick={() => setEditing(false)}>
          ✕
        </button>
      </form>
    );
  // In the running month a shortfall is still open; only afterwards it becomes a carry-over.
  const running = month >= currentMonth();
  if (done)
    return (
      <div className="transfer-status small transfer-done">
        <span className="pos-text" title={done.auto ? "Aus den Buchungen des Gemeinschaftskontos erkannt" : "Von Hand eingetragen"}>
          ✓ {money(done.amount)}
        </span>
        <span>
          {done.auto ? "bis " : ""}
          {fmtDate(done.date).slice(0, 6)}
          {done.auto ? " · Bank" : ""}
        </span>
        {Math.abs(done.difference) >= 0.01 && (
          <span className={done.difference > 0 ? "error" : "pos-text"}>
            ·{" "}
            {done.difference > 0
              ? running
                ? `noch ${money(done.difference)} offen`
                : `${money(done.difference)} fehlen → Folgemonat`
              : `${money(-done.difference)} zu viel${running ? "" : " → Folgemonat"}`}
          </span>
        )}
        <button className="icon reset-x" title="Zurücksetzen" onClick={() => onReset(id)}>
          ✕
        </button>
      </div>
    );
  return (
    <div className="transfer-status small">
      <button
        className="link small"
        onClick={() => {
          setAmount(person.transferDue);
          setDate(todayIso());
          setEditing(true);
        }}
      >
        Als überwiesen eintragen …
      </button>
    </div>
  );
}
