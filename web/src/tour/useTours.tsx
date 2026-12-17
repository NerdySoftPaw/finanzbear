// Which tour to show when: welcome on the first start, "new" tours after updates,
// tips on the first visit of a tab. Seen tours are stored per user on the server
// (all devices) and cached locally (offline).
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../sync/http";
import { Tour, type TourStep } from "./Tour";
import { MAIN, TAB_TOURS, WELCOME, WHATS_NEW } from "./tours";
import { Welcome } from "./Welcome";

type Active = { kind: "welcome" } | { kind: "tour"; steps: TourStep[]; marks: string[] };

const cacheKey = (user: string) => `finanzbear.tours.${user}`;
const readCache = (user: string): string[] | null => {
  try {
    const v = localStorage.getItem(cacheKey(user));
    return v ? JSON.parse(v) : null;
  } catch {
    return null;
  }
};
const writeCache = (user: string, seen: Set<string>) => {
  try {
    localStorage.setItem(cacheKey(user), JSON.stringify([...seen]));
  } catch {
    /* private mode */
  }
};

export function useTours({ userId, name, tab, ready, setTab }: { userId: string; name: string; tab: string; ready: boolean; setTab: (t: string) => void }): {
  element: ReactNode;
  restart: () => void;
} {
  const [seen, setSeen] = useState<Set<string> | null>(() => {
    const c = readCache(userId);
    return c ? new Set(c) : null;
  });
  const [active, setActive] = useState<Active | null>(null);
  const timer = useRef<number | undefined>(undefined);

  // Server state; tours marked while offline are sent along.
  useEffect(() => {
    let alive = true;
    api<string[]>("/api/me/tours")
      .then(async (server) => {
        const local = readCache(userId) ?? [];
        const missing = local.filter((t) => !server.includes(t));
        const all = missing.length ? await api<string[]>("/api/me/tours", { method: "POST", body: { tours: missing } }) : server;
        if (!alive) return;
        const s = new Set(all);
        writeCache(userId, s);
        setSeen(s);
      })
      .catch(() => {
        /* offline: cache only (no cache = don't show anything) */
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  const mark = useCallback(
    (ids: string[]) => {
      setSeen((prev) => {
        const s = new Set(prev ?? []);
        ids.forEach((id) => s.add(id));
        writeCache(userId, s);
        return s;
      });
      api("/api/me/tours", { method: "POST", body: { tours: ids } }).catch(() => {
        /* sent with the next start */
      });
    },
    [userId],
  );

  // Decide what to show next.
  useEffect(() => {
    window.clearTimeout(timer.current);
    if (!ready || !seen || active) return;
    if (!seen.has(WELCOME)) {
      setActive({ kind: "welcome" });
      return;
    }
    const news = WHATS_NEW.filter((n) => !seen.has(n.id));
    if (news.length) {
      setActive({ kind: "tour", steps: news.flatMap((n) => n.steps), marks: news.map((n) => n.id) });
      return;
    }
    const tips = TAB_TOURS[tab];
    if (tips && !seen.has(`tab:${tab}`)) {
      // Let the tab render; never on top of an open dialog.
      timer.current = window.setTimeout(() => {
        if (!document.querySelector(".modal-backdrop")) setActive({ kind: "tour", steps: tips, marks: [`tab:${tab}`] });
      }, 700);
    }
    return () => window.clearTimeout(timer.current);
  }, [ready, seen, active, tab]);

  const all = [WELCOME, ...WHATS_NEW.map((n) => n.id)];
  const restart = useCallback(() => {
    api("/api/me/tours", { method: "DELETE" }).catch(() => {});
    const s = new Set<string>();
    writeCache(userId, s);
    setSeen(s);
    setActive({ kind: "welcome" });
  }, [userId]);

  let element: ReactNode = null;
  if (active?.kind === "welcome") {
    element = (
      <Welcome
        name={name}
        onLater={() => {
          mark(all);
          setActive(null);
        }}
        onStart={() => setActive({ kind: "tour", steps: MAIN, marks: all })}
      />
    );
  } else if (active?.kind === "tour") {
    element = (
      <Tour
        steps={active.steps}
        onTab={setTab}
        onDone={() => {
          mark(active.marks);
          setActive(null);
        }}
      />
    );
  }
  return { element, restart };
}
