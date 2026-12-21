import { t } from "../i18n";
import type { PlanSnapshot } from "../sync/store";

const TAB_NAMES = new Set(["overview", "costs", "incomes", "debts", "savings", "persons"]);
const tabName = (where: string) => (TAB_NAMES.has(where) ? t(`w.shell.sync.tab.${where}`) : where);

export function SyncStatus({ snap }: { snap: PlanSnapshot }) {
  const { status, pending } = snap;
  const [cls, text] =
    status === "online"
      ? pending > 0
        ? ["syncing", t("w.shell.sync.saving")]
        : ["live", t("w.shell.sync.live")]
      : status === "connecting"
        ? ["syncing", t("w.shell.sync.connecting")]
        : status === "offline"
          ? ["offline", pending > 0 ? t("w.shell.sync.offlinePending", { count: pending }) : t("w.shell.sync.offline")]
          : ["offline", t("w.shell.sync.disconnected")];
  return (
    <div className="sync-area">
      {snap.presence.length > 0 && (
        <div className="presence" title={t("w.shell.sync.presence")}>
          {dedupe(snap.presence).map((p) => (
            <span key={p.userId} className="avatar" title={`${p.name}${p.where ? ` · ${tabName(p.where)}` : ""}`}>
              {initials(p.name)}
            </span>
          ))}
        </div>
      )}
      <span className={`sync ${cls}`} title={text}>
        <span className="dot" />
        {text}
      </span>
    </div>
  );
}

/** One avatar per person, even with several devices open. */
function dedupe<T extends { userId: string }>(xs: T[]): T[] {
  const seen = new Set<string>();
  return xs.filter((x) => (seen.has(x.userId) ? false : (seen.add(x.userId), true)));
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
