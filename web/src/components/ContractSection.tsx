import { useState } from "react";
import { hasContract } from "../contract";
import type { Contract, ContractStatus, NoticeUnit } from "../types";
import { fmtDate, money } from "../util";
import { AmountInput, DateInput } from "./Fields";

type Kind = "debt" | "cost" | "income" | "saving";

/** "Vertrag & Fristen": terms of the contract behind an entry (collapsed when empty). */
export function ContractSection({
  value,
  onChange,
  kind,
  status,
}: {
  value: Contract | null | undefined;
  onChange: (c: Contract) => void;
  kind: Kind;
  status?: ContractStatus;
}) {
  const c = value ?? {};
  const [open, setOpen] = useState(hasContract(value));
  const set = (patch: Partial<Contract>) => onChange({ ...c, ...patch });
  const int = (v: string) => {
    const n = parseInt(v, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const isLoan = kind === "debt";

  return (
    <div className="span2 contract-section">
      <button type="button" className="link" onClick={() => setOpen(!open)}>
        {open ? "▾" : "▸"} Vertrag & Fristen
        {status?.noticeBy && <span className="muted small"> · kündbar bis {fmtDate(status.noticeBy)}</span>}
        {isLoan && status?.fixedRateUntil && <span className="muted small"> · Zinsbindung bis {fmtDate(status.fixedRateUntil)}</span>}
      </button>
      {open && (
        <div className="contract-fields">
          {c.summary && <p className="contract-summary small">{c.summary}</p>}
          <div className="form-row">
            <label className="field">
              <span>Vertragsnummer</span>
              <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.number ?? ""} onChange={(e) => set({ number: e.target.value })} />
            </label>
            <div className="field">
              <span>Vertragsbeginn</span>
              <DateInput optional value={c.startDate} onChange={(v) => set({ startDate: v })} />
            </div>
          </div>
          {kind !== "income" && (
            <>
              <div className="form-row">
                <div className="field">
                  <span>Vertragsende</span>
                  <DateInput optional value={c.endDate} onChange={(v) => set({ endDate: v })} />
                </div>
                <label className="field">
                  <span>Mindestlaufzeit (Monate)</span>
                  <input data-1p-ignore data-lpignore="true" autoComplete="off" inputMode="numeric" value={c.minTermMonths ?? ""} onChange={(e) => set({ minTermMonths: int(e.target.value) })} />
                </label>
              </div>
              <div className="form-row">
                <label className="field">
                  <span>Kündigungsfrist</span>
                  <span className="inline-fields">
                    <input data-1p-ignore data-lpignore="true" autoComplete="off" className="tiny" inputMode="numeric" value={c.noticeValue ?? ""} onChange={(e) => set({ noticeValue: int(e.target.value) })} />
                    <select value={c.noticeUnit ?? "months"} onChange={(e) => set({ noticeUnit: e.target.value as NoticeUnit })}>
                      <option value="days">Tage</option>
                      <option value="weeks">Wochen</option>
                      <option value="months">Monate</option>
                    </select>
                  </span>
                </label>
                <label className="field">
                  <span>Verlängert sich um (Monate)</span>
                  <input data-1p-ignore data-lpignore="true" autoComplete="off" inputMode="numeric" placeholder="endet" value={c.renewalMonths ?? ""} onChange={(e) => set({ renewalMonths: int(e.target.value) })} />
                </label>
              </div>
            </>
          )}
          {isLoan && (
            <>
              <div className="form-row">
                <div className="field">
                  <span>Zinsbindung bis</span>
                  <DateInput optional value={c.fixedRateUntil} onChange={(v) => set({ fixedRateUntil: v })} />
                </div>
                <label className="field">
                  <span>Effektivzins %</span>
                  <AmountInput allowEmpty value={c.effectiveRate} onChange={(v) => set({ effectiveRate: v })} />
                </label>
              </div>
              <div className="form-row">
                <label className="field">
                  <span>Sondertilgung frei (% p. a.)</span>
                  <AmountInput allowEmpty value={c.extraFreePercent} onChange={(v) => set({ extraFreePercent: v })} />
                </label>
                <label className="field">
                  <span>oder (€ p. a.)</span>
                  <AmountInput allowEmpty value={c.extraFreeAmount} onChange={(v) => set({ extraFreeAmount: v })} />
                </label>
              </div>
              {status?.extraAllowance != null && <p className="muted small">Kostenlos pro Kalenderjahr: {money(status.extraAllowance)}</p>}
              <label className="field">
                <span>Sondertilgung darüber hinaus</span>
                <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.extraConditions ?? ""} onChange={(e) => set({ extraConditions: e.target.value })} />
              </label>
              <label className="field">
                <span>Vorfälligkeitsentschädigung</span>
                <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.prepaymentPenalty ?? ""} onChange={(e) => set({ prepaymentPenalty: e.target.value })} />
              </label>
            </>
          )}
          <label className="field">
            <span>Gebühren</span>
            <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.fees ?? ""} onChange={(e) => set({ fees: e.target.value })} />
          </label>
          <h4 className="form-h">Für den Bankabgleich</h4>
          <div className="form-row">
            <label className="field">
              <span>Name auf dem Kontoauszug</span>
              <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.payee ?? ""} onChange={(e) => set({ payee: e.target.value })} />
            </label>
            <label className="field">
              <span>Mandatsreferenz</span>
              <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.mandateRef ?? ""} onChange={(e) => set({ mandateRef: e.target.value })} />
            </label>
          </div>
          <div className="form-row">
            <label className="field">
              <span>Gläubiger-ID</span>
              <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.creditorId ?? ""} onChange={(e) => set({ creditorId: e.target.value })} />
            </label>
            <label className="field">
              <span>IBAN Empfänger</span>
              <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.iban ?? ""} onChange={(e) => set({ iban: e.target.value })} />
            </label>
          </div>
          <label className="field">
            <span>Zusammenfassung</span>
            <textarea data-1p-ignore rows={3} value={c.summary ?? ""} onChange={(e) => set({ summary: e.target.value })} />
          </label>
        </div>
      )}
    </div>
  );
}
