// All accounts, equally weighted, grouped by person (… · Gemeinsam) with today's
// balance and the expected balance at the end of the month.
import type { ReactNode } from "react";
import { JOINT, type AccountStatus, type Project } from "../types";
import { accountKindLabel } from "@finanzbear/core";
import { t } from "../i18n";
import { accountOwner, money } from "../util";

export interface AccountGroup {
  owner: string;
  name: string;
  total: number | null;
  accounts: AccountStatus[];
}

const KIND_COLOR: Record<string, string> = {
  giro: "var(--accent)",
  credit: "var(--warn)",
  paypal: "var(--muted)",
  savings: "var(--pos)",
  depot: "var(--pos)",
  cash: "var(--muted)",
};

export function kindOf(project: Project, id: string): string {
  return project.accounts.find((a) => a.id === id)?.kind ?? "giro";
}

export function groupAccounts(project: Project, accounts: AccountStatus[], me: string | null): AccountGroup[] {
  const owners = [...project.persons.map((p) => ({ id: p.id, name: p.id === me ? t("w.accounts.me", { name: p.name }) : p.name })), { id: JOINT, name: t("w.accounts.joint") }];
  // Own accounts first.
  owners.sort((a, b) => (a.id === me ? -1 : b.id === me ? 1 : 0));
  return owners
    .map((o) => {
      const list = accounts.filter((a) => accountOwner(project, a.id) === o.id);
      const known = list.filter((a) => a.balance !== null);
      return { owner: o.id, name: o.name, accounts: list, total: known.length ? known.reduce((s, a) => s + (a.balance ?? 0), 0) : null };
    })
    .filter((g) => g.accounts.length > 0);
}

export function AccountList({
  project,
  accounts,
  me,
  compact = false,
  selected,
  onSelect,
  onEdit,
  detail,
}: {
  project: Project;
  accounts: AccountStatus[];
  me: string | null;
  compact?: boolean;
  selected?: string | null;
  onSelect?: (id: string) => void;
  onEdit?: (id: string) => void;
  /** Extra line under the account name (bank status, forecast warning). */
  detail?: (a: AccountStatus) => ReactNode;
}) {
  const groups = groupAccounts(project, accounts, me);
  const kindLabel = (id: string) => accountKindLabel(kindOf(project, id));
  return (
    <div className={`account-list ${compact ? "compact" : ""}`}>
      {groups.map((g) => (
        <section key={g.owner} className="account-group">
          <div className="group-head">
            <span className="eyebrow">{g.name}</span>
            {g.total !== null && <span className={`mono strong ${g.total < 0 ? "neg" : ""}`}>{money(g.total)}</span>}
          </div>
          <div className="list-card">
            {g.accounts.map((a) => {
              const color = KIND_COLOR[kindOf(project, a.id)] ?? "var(--accent)";
              const Row = onSelect ? "button" : "div";
              return (
                <Row
                  key={a.id}
                  className={`list-row account-row ${selected === a.id ? "selected" : ""}`}
                  onClick={onSelect ? () => onSelect(a.id) : undefined}
                  type={onSelect ? "button" : undefined}
                >
                  {compact ? (
                    <span className="dot" style={{ background: color }} />
                  ) : (
                    <span className="avatar-tile" style={{ color, background: `color-mix(in srgb, ${color} 15%, transparent)` }}>
                      {a.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="grow">
                    <span className="row-title">{a.name}</span>
                    {!compact && (
                      <span className="muted small">
                        {[kindLabel(a.id), a.bank].filter(Boolean).join(" · ")}
                        {detail && <> {detail(a)}</>}
                      </span>
                    )}
                  </span>
                  <span className="row-amount">
                    {a.balance !== null ? (
                      <strong className={`mono ${a.balance < 0 ? "neg" : ""}`}>{money(a.balance)}</strong>
                    ) : (
                      <span className="small accent-text">{t("w.accounts.balanceMissing")}</span>
                    )}
                    {!compact && a.balance !== null && a.monthEnd !== null && (
                      <span className={`small mono ${a.monthEnd < 0 ? "neg" : "muted"}`}>{t("w.accounts.monthEnd", { amount: money(a.monthEnd) })}</span>
                    )}
                  </span>
                  {onEdit && (
                    <span
                      role="button"
                      tabIndex={0}
                      className="icon-btn"
                      title={t("w.accounts.edit")}
                      onClick={(e) => {
                        e.stopPropagation();
                        onEdit(a.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.stopPropagation();
                          onEdit(a.id);
                        }
                      }}
                    >
                      ✎
                    </span>
                  )}
                </Row>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
