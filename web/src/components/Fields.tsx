import { useEffect, useState } from "react";
import { INTERVALS, type Interval } from "../types";
import { formatAmount, parseAmount } from "../util";
import { accountName, accountOf, accountOptions, furtherAccounts } from "../util";
import type { Project } from "../types";
import { intervalLabel } from "@finanzbear/core";
import { t } from "../i18n";

/** Money/number input that accepts German formatting and commits on blur/Enter. */
export function AmountInput({
  value,
  onChange,
  className = "",
  placeholder,
  allowEmpty = false,
}: {
  value: number | null | undefined;
  onChange: (v: number | null) => void;
  className?: string;
  placeholder?: string;
  allowEmpty?: boolean;
}) {
  const shown = value === null || value === undefined ? "" : formatAmount(value);
  const [text, setText] = useState(shown);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(shown);
  }, [shown, focused]);

  const commit = () => {
    const n = parseAmount(text);
    if (n === null) {
      if (allowEmpty) onChange(null);
      else setText(shown);
    } else {
      onChange(Math.round(n * 100) / 100);
    }
  };
  return (
    <input
      className={`num ${className}`}
      inputMode="decimal"
      value={text}
      placeholder={placeholder}
      onFocus={(e) => {
        setFocused(true);
        e.currentTarget.select();
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

export function IntervalSelect({
  value,
  onChange,
  recurringOnly = false,
}: {
  value: Interval;
  onChange: (v: Interval) => void;
  recurringOnly?: boolean;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as Interval)}>
      {INTERVALS.filter((i) => !recurringOnly || i.value !== "once").map((i) => (
        <option key={i.value} value={i.value}>
          {intervalLabel(i.value)}
        </option>
      ))}
    </select>
  );
}

export function OwnerSelect({
  value,
  options,
  onChange,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Optional account of a plan entry: empty = the owner's main account. Only shown when
 * further accounts exist (or the entry already has one). */
export function AccountField({
  project,
  owner,
  value,
  onChange,
  label,
}: {
  project: Project;
  owner: string;
  value: string | null | undefined;
  onChange: (v: string | null) => void;
  label?: string;
}) {
  if (furtherAccounts(project).length === 0 && !value) return null;
  const main = accountOf(project, owner, null);
  return (
    <label className="field">
      <span>{label ?? t("w.entries.fields.account")}</span>
      <select value={value && value !== main ? value : ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{t("w.entries.fields.mainAccount", { name: accountName(project, main) })}</option>
        {accountOptions(project)
          .filter((o) => o.value !== main)
          .map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
      </select>
    </label>
  );
}

export function DateInput({
  value,
  onChange,
  optional = false,
}: {
  value: string | null | undefined;
  onChange: (v: string | null) => void;
  optional?: boolean;
}) {
  // WebKit shows today's date in an empty date field, which looks like a real value.
  // Optional dates therefore start as a button until one is picked.
  const [editing, setEditing] = useState(false);
  if (optional && !value && !editing) {
    return (
      <button type="button" className="link small" onClick={() => setEditing(true)}>
        + {t("w.entries.fields.set")}
      </button>
    );
  }
  return (
    <span className="date-field">
      <input
        type="date"
        autoFocus={editing && !value}
        value={value ?? ""}
        onChange={(e) => {
          if (e.target.value) onChange(e.target.value);
          else if (optional) onChange(null);
        }}
        onBlur={() => setEditing(false)}
      />
      {optional && value && (
        <button type="button" className="icon small" title={t("w.entries.persons.removeTitle")} onClick={() => onChange(null)}>
          ✕
        </button>
      )}
    </span>
  );
}
