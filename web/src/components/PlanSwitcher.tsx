import { t } from "../i18n";
import { useEffect, useRef, useState } from "react";
import type { PlanInfo } from "../sync/types";

export function PlanSwitcher({
  plans,
  current,
  name,
  onSelect,
  onNew,
  onImport,
  onRename,
  onTour,
  onVideo,
}: {
  plans: PlanInfo[];
  current: PlanInfo;
  /** Live name (may be newer than `current.name`). */
  name: string;
  onSelect: (id: string) => void;
  onNew: () => void;
  onImport: () => void;
  onRename: () => void;
  onTour: () => void;
  onVideo: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  const item = (label: string, action: () => void, extra = "") => (
    <button
      className={`menu-item ${extra}`}
      onClick={() => {
        setOpen(false);
        action();
      }}
    >
      {label}
    </button>
  );

  return (
    <div className="plan-switcher" ref={ref} data-tour="plan">
      <button className="plan-button" onClick={() => setOpen((o) => !o)} title={t("w.shell.switcher.title")}>
        <span className="plan-name">{name}</span> ▾
      </button>
      {open && (
        <div className="menu">
          {plans.map((p) => item(p.id === current.id ? `✓ ${p.name}` : p.name, () => onSelect(p.id), p.id === current.id ? "active" : ""))}
          <div className="menu-sep" />
          {item(t("w.shell.switcher.new"), onNew)}
          {item(t("w.shell.switcher.import"), onImport)}
          {item(t("w.shell.switcher.rename"), onRename)}
          {item(t("w.shell.switcher.tour"), onTour)}
          {item(t("w.shell.switcher.video"), onVideo)}
        </div>
      )}
    </div>
  );
}
