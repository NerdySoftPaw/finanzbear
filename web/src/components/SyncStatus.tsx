import type { PlanSnapshot } from "../sync/store";

const TAB_NAMES: Record<string, string> = {
  overview: "Übersicht",
  costs: "Kosten",
  incomes: "Einkommen",
  debts: "Kredite & Raten",
  savings: "Sparen",
  persons: "Personen",
};

export function SyncStatus({ snap }: { snap: PlanSnapshot }) {
  const { status, pending } = snap;
  const [cls, text] =
    status === "online"
      ? pending > 0
        ? ["syncing", "Speichert …"]
        : ["live", "Live"]
      : status === "connecting"
        ? ["syncing", "Verbinde …"]
        : status === "offline"
          ? ["offline", pending > 0 ? `Offline · ${pending} ${pending === 1 ? "Änderung wartet" : "Änderungen warten"}` : "Offline"]
          : ["offline", "Getrennt"];
  return (
    <div className="sync-area">
      {snap.presence.length > 0 && (
        <div className="presence" title="Gerade auch im Plan">
          {dedupe(snap.presence).map((p) => (
            <span key={p.userId} className="avatar" title={`${p.name}${p.where ? ` · ${TAB_NAMES[p.where] ?? p.where}` : ""}`}>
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
