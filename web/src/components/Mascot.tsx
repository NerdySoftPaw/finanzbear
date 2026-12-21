// Taler, the finanzbear mascot. Images in public/mascot (WebP, trimmed, max. 640 px).
import { t } from "../i18n";
export type Pose = "wave" | "think" | "celebrate" | "sleep" | "coins" | "piggy";

const ALT: Record<Pose, () => string> = {
  wave: () => t("w.shell.mascot.wave"),
  think: () => t("w.shell.mascot.think"),
  celebrate: () => t("w.shell.mascot.celebrate"),
  sleep: () => t("w.shell.mascot.sleep"),
  coins: () => t("w.shell.mascot.coins"),
  piggy: () => t("w.shell.mascot.piggy"),
};

/** `size` = height in px; decorative by default (alt only when `label`). */
export function Mascot({ pose, size = 120, label = false, className = "" }: { pose: Pose; size?: number; label?: boolean; className?: string }) {
  return (
    <img
      className={`mascot ${className}`}
      src={`/mascot/${pose}.webp`}
      alt={label ? ALT[pose]() : ""}
      aria-hidden={label ? undefined : true}
      style={{ height: size }}
      draggable={false}
      decoding="async"
    />
  );
}

/** Empty state with the bear peeking out. */
export function EmptyState({ children, pose = "coins" }: { children: React.ReactNode; pose?: Pose }) {
  return (
    <div className="empty empty-mascot">
      <Mascot pose={pose} size={110} />
      <div>{children}</div>
    </div>
  );
}
