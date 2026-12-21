import { useState } from "react";
import { hasContract } from "../contract";
import type { Contract, ContractStatus, NoticeUnit } from "../types";
import { fmtDate, money } from "../util";
import { AmountInput, DateInput } from "./Fields";
import { t } from "../i18n";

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
        {open ? "▾" : "▸"} {t("w.entries.contract.title")}
        {status?.noticeBy && <span className="muted small"> · {t("w.entries.contract.noticeBy", { date: fmtDate(status.noticeBy) })}</span>}
        {isLoan && status?.fixedRateUntil && <span className="muted small"> · {t("w.entries.contract.fixedRateUntilDate", { date: fmtDate(status.fixedRateUntil) })}</span>}
      </button>
      {open && (
        <div className="contract-fields">
          {c.summary && <p className="contract-summary small">{c.summary}</p>}
          <div className="form-row">
            <label className="field">
              <span>{t("w.entries.contract.number")}</span>
              <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.number ?? ""} onChange={(e) => set({ number: e.target.value })} />
            </label>
            <div className="field">
              <span>{t("w.entries.contract.start")}</span>
              <DateInput optional value={c.startDate} onChange={(v) => set({ startDate: v })} />
            </div>
          </div>
          {kind !== "income" && (
            <>
              <div className="form-row">
                <div className="field">
                  <span>{t("w.entries.contract.end")}</span>
                  <DateInput optional value={c.endDate} onChange={(v) => set({ endDate: v })} />
                </div>
                <label className="field">
                  <span>{t("w.entries.contract.minTerm")}</span>
                  <input data-1p-ignore data-lpignore="true" autoComplete="off" inputMode="numeric" value={c.minTermMonths ?? ""} onChange={(e) => set({ minTermMonths: int(e.target.value) })} />
                </label>
              </div>
              <div className="form-row">
                <label className="field">
                  <span>{t("w.entries.contract.notice")}</span>
                  <span className="inline-fields">
                    <input data-1p-ignore data-lpignore="true" autoComplete="off" className="tiny" inputMode="numeric" value={c.noticeValue ?? ""} onChange={(e) => set({ noticeValue: int(e.target.value) })} />
                    <select value={c.noticeUnit ?? "months"} onChange={(e) => set({ noticeUnit: e.target.value as NoticeUnit })}>
                      <option value="days">{t("w.entries.contract.days")}</option>
                      <option value="weeks">{t("w.entries.contract.weeks")}</option>
                      <option value="months">{t("w.entries.contract.months")}</option>
                    </select>
                  </span>
                </label>
                <label className="field">
                  <span>{t("w.entries.contract.renewal")}</span>
                  <input data-1p-ignore data-lpignore="true" autoComplete="off" inputMode="numeric" placeholder={t("w.entries.contract.renewalNone")} value={c.renewalMonths ?? ""} onChange={(e) => set({ renewalMonths: int(e.target.value) })} />
                </label>
              </div>
            </>
          )}
          {isLoan && (
            <>
              <div className="form-row">
                <div className="field">
                  <span>{t("w.entries.contract.fixedRateUntil")}</span>
                  <DateInput optional value={c.fixedRateUntil} onChange={(v) => set({ fixedRateUntil: v })} />
                </div>
                <label className="field">
                  <span>{t("w.entries.contract.effectiveRate")}</span>
                  <AmountInput allowEmpty value={c.effectiveRate} onChange={(v) => set({ effectiveRate: v })} />
                </label>
              </div>
              <div className="form-row">
                <label className="field">
                  <span>{t("w.entries.contract.extraFreePercent")}</span>
                  <AmountInput allowEmpty value={c.extraFreePercent} onChange={(v) => set({ extraFreePercent: v })} />
                </label>
                <label className="field">
                  <span>{t("w.entries.contract.extraFreeAmount")}</span>
                  <AmountInput allowEmpty value={c.extraFreeAmount} onChange={(v) => set({ extraFreeAmount: v })} />
                </label>
              </div>
              {status?.extraAllowance != null && <p className="muted small">{t("w.entries.contract.extraAllowance", { amount: money(status.extraAllowance) })}</p>}
              <label className="field">
                <span>{t("w.entries.contract.extraConditions")}</span>
                <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.extraConditions ?? ""} onChange={(e) => set({ extraConditions: e.target.value })} />
              </label>
              <label className="field">
                <span>{t("w.entries.contract.prepaymentPenalty")}</span>
                <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.prepaymentPenalty ?? ""} onChange={(e) => set({ prepaymentPenalty: e.target.value })} />
              </label>
            </>
          )}
          <label className="field">
            <span>{t("w.entries.contract.fees")}</span>
            <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.fees ?? ""} onChange={(e) => set({ fees: e.target.value })} />
          </label>
          <h4 className="form-h">{t("w.entries.contract.bankHead")}</h4>
          <div className="form-row">
            <label className="field">
              <span>{t("w.entries.contract.payee")}</span>
              <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.payee ?? ""} onChange={(e) => set({ payee: e.target.value })} />
            </label>
            <label className="field">
              <span>{t("w.entries.contract.mandateRef")}</span>
              <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.mandateRef ?? ""} onChange={(e) => set({ mandateRef: e.target.value })} />
            </label>
          </div>
          <div className="form-row">
            <label className="field">
              <span>{t("w.entries.contract.creditorId")}</span>
              <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.creditorId ?? ""} onChange={(e) => set({ creditorId: e.target.value })} />
            </label>
            <label className="field">
              <span>{t("w.entries.contract.iban")}</span>
              <input data-1p-ignore data-lpignore="true" autoComplete="off" value={c.iban ?? ""} onChange={(e) => set({ iban: e.target.value })} />
            </label>
          </div>
          <label className="field">
            <span>{t("w.entries.contract.summary")}</span>
            <textarea data-1p-ignore rows={3} value={c.summary ?? ""} onChange={(e) => set({ summary: e.target.value })} />
          </label>
        </div>
      )}
    </div>
  );
}
