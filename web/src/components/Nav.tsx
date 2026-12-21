// Navigation: sidebar on the desktop, bottom bar (four pinned pages + "Mehr") on phones.
import { t } from "../i18n";
import { type ReactNode } from "react";
import { barSlot, MAX_PINNED, DEFAULT_PINNED, pageInfo, PAGES, PINNABLE, type Page } from "../nav";

export const NavIcon = ({ d, className = "tab-icon" }: { d: string; className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} />
  </svg>
);

type Counts = Partial<Record<Page, number>>;

function NavButton({ id, active, counts, onSelect, sub }: { id: Page; active: Page; counts: Counts; onSelect: (p: Page) => void; sub?: boolean }) {
  const p = pageInfo(id);
  return (
    <button className={`side-item ${sub ? "sub" : ""} ${active === id ? "active" : ""}`} data-tour={`tab-${id}`} onClick={() => onSelect(id)}>
      <NavIcon d={p.icon} />
      <span>{p.label}</span>
      {counts[id] ? <span className="count-badge">{counts[id]}</span> : null}
    </button>
  );
}

/** Desktop: all pages, grouped like the phone areas. */
export function Sidebar({
  top,
  active,
  counts,
  onSelect,
  footer,
}: {
  top: ReactNode;
  active: Page;
  counts: Counts;
  onSelect: (p: Page) => void;
  footer: ReactNode;
}) {
  const item = (id: Page, sub = false) => <NavButton key={id} id={id} active={active} counts={counts} onSelect={onSelect} sub={sub} />;
  return (
    <aside className="sidebar" data-tour="tabs">
      <div className="sidebar-top">{top}</div>
      <nav className="side-nav">
        {item("overview")}
        {item("accounts")}
        {item("fixed")}
        <button className={`side-group ${active === "plan" ? "active" : ""}`} onClick={() => onSelect("plan")}>
          {t("w.shell.page.plan")}
        </button>
        {item("forecast", true)}
        {item("debts", true)}
        {item("savings", true)}
        {item("analysis", true)}
        <div className="side-group static">{t("w.shell.nav.daily")}</div>
        {item("expenses", true)}
        {item("fuel", true)}
      </nav>
      <div className="side-bottom">
        {item("settings")}
        {footer}
      </div>
    </aside>
  );
}

/** Phones: pinned pages + "Mehr". */
export function BottomBar({ pinned, active, counts, onSelect }: { pinned: Page[]; active: Page; counts: Counts; onSelect: (p: Page) => void }) {
  const slot = barSlot(active, pinned);
  const moreCount = PINNABLE.filter((id) => !pinned.includes(id)).reduce((a, id) => a + (counts[id] ? 1 : 0), 0);
  return (
    <nav className="bottom-bar" data-tour="tabs">
      {[...pinned, "more" as Page].map((id) => {
        const p = pageInfo(id);
        return (
          <button key={id} className={slot === id ? "active" : ""} data-tour={`tab-${id}`} onClick={() => onSelect(id)}>
            <NavIcon d={p.icon} />
            <span>{p.short}</span>
            {id !== "more" && counts[id] ? <span className="count-badge">{counts[id]}</span> : null}
            {id === "more" && moreCount > 0 && <span className="more-dot" aria-hidden="true" />}
          </button>
        );
      })}
    </nav>
  );
}

/** Phones: "‹ Planen" above pages that belong to a hub. */
export function PageBack({ page, onSelect }: { page: Page; onSelect: (p: Page) => void }) {
  const parent = pageInfo(page).parent;
  if (!parent) return null;
  return (
    <div className="page-back">
      <button className="link" onClick={() => onSelect(parent)}>
        ‹ {pageInfo(parent).label}
      </button>
      <h1>{pageInfo(page).label}</h1>
    </div>
  );
}

/** Which pages sit in the phone bar (per device). */
export function PinEditor({ pinned, onChange }: { pinned: Page[]; onChange: (ids: Page[]) => void }) {
  const toggle = (id: Page) => {
    const next = pinned.includes(id) ? pinned.filter((p) => p !== id) : [...pinned, id];
    if (next.length === 0 || next.length > MAX_PINNED) return;
    onChange(PINNABLE.filter((p) => next.includes(p)));
  };
  return (
    <div className="pin-editor">
      <div className="list-card">
        {PAGES.filter((p) => PINNABLE.includes(p.id)).map((p) => {
          const on = pinned.includes(p.id);
          const disabled = (!on && pinned.length >= MAX_PINNED) || (on && pinned.length === 1);
          return (
            <label key={p.id} className={`list-row check ${disabled ? "disabled" : ""}`}>
              <NavIcon d={p.icon} />
              <span className="grow">{p.label}</span>
              <input type="checkbox" checked={on} disabled={disabled} onChange={() => toggle(p.id)} />
            </label>
          );
        })}
      </div>
      <div className="row-between">
        <span className="muted small">
          {t("w.shell.nav.pinned", { count: pinned.length, max: MAX_PINNED })}
        </span>
        <button className="link" onClick={() => onChange(DEFAULT_PINNED)}>
          {t("w.shell.nav.default")}
        </button>
      </div>
    </div>
  );
}
