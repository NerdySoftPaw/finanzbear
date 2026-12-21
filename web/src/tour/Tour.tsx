// Spotlight tour: highlights real UI elements (`[data-tour="…"]`) one after another.
import { t } from "../i18n";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Mascot, type Pose } from "../components/Mascot";

export interface TourStep {
  /** `data-tour` id of the element; missing/not found = centered card. */
  target?: string;
  title: string;
  body: ReactNode;
  /** Tab to show before this step. */
  tab?: string;
  /** Bear shown in the bubble. */
  pose?: Pose;
}

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const PAD = 6;
const GAP = 12;

function find(target?: string): HTMLElement | null {
  if (!target) return null;
  // The first visible match (desktop/mobile variants of the same anchor).
  const all = [...document.querySelectorAll<HTMLElement>(`[data-tour="${target}"]`)];
  return (
    all.find((el) => {
      const r = el.getBoundingClientRect();
      return (el.offsetParent !== null || getComputedStyle(el).position === "fixed") && r.width > 2 && r.height > 2;
    }) ?? null
  );
}

export function Tour({
  steps,
  onTab,
  onDone,
}: {
  steps: TourStep[];
  onTab: (tab: string) => void;
  /** `completed` = ran to the end (false = skipped). */
  onDone: (completed: boolean) => void;
}) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [tip, setTip] = useState<{ top: number; left: number; mobile: boolean } | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const step = steps[i];
  const last = i === steps.length - 1;

  const measure = useCallback(() => {
    const el = find(step?.target);
    if (!el) {
      setRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    setRect({ top: r.top - PAD, left: r.left - PAD, width: r.width + 2 * PAD, height: r.height + 2 * PAD });
  }, [step]);

  // Switch tab, wait for render, bring the element into view.
  useEffect(() => {
    if (!step) return;
    if (step.tab) onTab(step.tab);
    let cancelled = false;
    setRect(null);
    let tries = 0;
    const locate = () => {
      if (cancelled) return;
      const el = find(step.target);
      if (!el && step.target && tries++ < 10) {
        window.setTimeout(locate, 60);
        return;
      }
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      window.setTimeout(() => !cancelled && measure(), el ? 380 : 0);
    };
    window.setTimeout(locate, 30);
    return () => {
      cancelled = true;
    };
  }, [step, onTab, measure]);

  useEffect(() => {
    const on = () => measure();
    window.addEventListener("resize", on);
    window.addEventListener("scroll", on, true);
    return () => {
      window.removeEventListener("resize", on);
      window.removeEventListener("scroll", on, true);
    };
  }, [measure]);

  // Tooltip below/above the spotlight; bottom sheet on phones when there's no room.
  useLayoutEffect(() => {
    const tipEl = tipRef.current;
    if (!tipEl) return;
    const vw = window.innerWidth;
    // iOS app: the native tab bar covers the bottom of the web view.
    const vh = window.innerHeight;
    const mobile = vw < 640;
    const h = tipEl.offsetHeight;
    const w = tipEl.offsetWidth;
    if (!rect) {
      setTip({ top: Math.max(16, (vh - h) / 2), left: Math.max(16, (vw - w) / 2), mobile: false });
      return;
    }
    const left = Math.min(Math.max(12, rect.left + rect.width / 2 - w / 2), vw - w - 12);
    if (rect.top + rect.height + GAP + h < vh - 8) setTip({ top: rect.top + rect.height + GAP, left, mobile: false });
    else if (rect.top - GAP - h > 8) setTip({ top: rect.top - GAP - h, left, mobile: false });
    else setTip({ top: mobile ? vh - h - 12 : Math.max(12, vh - h - 24), left, mobile });
  }, [rect, i]);

  const next = useCallback(() => (last ? onDone(true) : setI((x) => x + 1)), [last, onDone]);
  const back = useCallback(() => setI((x) => Math.max(0, x - 1)), []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDone(false);
      else if (e.key === "ArrowRight" || e.key === "Enter") next();
      else if (e.key === "ArrowLeft") back();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [next, back, onDone]);

  if (!step) return null;
  return createPortal(
    <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {rect ? (
        <div className="tour-spot" style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }} />
      ) : (
        <div className="tour-dim" />
      )}
      <div
        ref={tipRef}
        className={`tour-tip ${rect ? "" : "centered"} ${tip?.mobile ? "sheet" : ""}`}
        style={tip ? { top: tip.top, left: tip.mobile ? undefined : tip.left } : { visibility: "hidden" }}
      >
        <div className="tour-head">
          <span className="tour-count">
            {i + 1} / {steps.length}
          </span>
          <button className="icon tour-close" aria-label={t("w.shell.tour.close")} onClick={() => onDone(false)}>
            ✕
          </button>
        </div>
        <div className={step.pose ? "tour-content with-mascot" : "tour-content"}>
          {step.pose && <Mascot pose={step.pose} size={step.target ? 72 : 120} />}
          <div>
            <h3 id="tour-title">{step.title}</h3>
            <div className="tour-body">{step.body}</div>
          </div>
        </div>
        <div className="tour-dots" aria-hidden="true">
          {steps.map((_, k) => (
            <span key={k} className={k === i ? "on" : ""} />
          ))}
        </div>
        <div className="tour-actions">
          {i > 0 ? <button onClick={back}>{t("w.shell.wizard.back")}</button> : <button onClick={() => onDone(false)}>{t("w.shell.tour.skip")}</button>}
          <button className="primary" autoFocus onClick={next}>
            {last ? t("w.shell.tour.done") : t("w.shell.wizard.next")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
