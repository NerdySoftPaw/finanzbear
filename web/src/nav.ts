// Pages of the app and how they are grouped: five areas on phones (Start, Konten,
// Fixkosten, Planen, Mehr), a sidebar with the same groups on the desktop.

export type Page =
  | "overview"
  | "accounts"
  | "fixed"
  | "plan"
  | "forecast"
  | "debts"
  | "savings"
  | "analysis"
  | "more"
  | "expenses"
  | "fuel"
  | "settings";

export interface PageInfo {
  id: Page;
  label: string;
  short: string;
  icon: string;
  /** Hub page the page belongs to (phones: back link, bar highlight). */
  parent?: "plan" | "more";
}

const ICONS = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  wallet: "M3 7h15a3 3 0 0 1 3 3v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7zm0 0V6a2 2 0 0 1 2-2h11M16 14h.01",
  list: "M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01",
  plan: "M3 3v18h18M7 15l4-4 3 3 6-7",
  forecast: "M3 17l5-5 4 4 8-9M14 7h6v6",
  debt: "M3 7h18v10H3zM3 11h18M7 15h3",
  savings: "M5 11a7 6 0 0 1 13-2h2v4h-2a7 6 0 0 1-3 3v3h-3v-2H9v2H6v-3.5A6 6 0 0 1 5 11zM15 8V6",
  analysis: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  expenses: "M4 7h16v10H4zM8 12h8M16 9l2 3-2 3",
  fuel: "M4 20V5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v15M3 20h11M6 8h5M13 10h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V8l-3-3",
  settings:
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
};

export const PAGES: PageInfo[] = [
  { id: "overview", label: "Start", short: "Start", icon: ICONS.home },
  { id: "accounts", label: "Konten", short: "Konten", icon: ICONS.wallet },
  { id: "fixed", label: "Fixkosten", short: "Fixkosten", icon: ICONS.list },
  { id: "plan", label: "Planen", short: "Planen", icon: ICONS.plan },
  { id: "forecast", label: "Vorhersage", short: "Vorhersage", icon: ICONS.forecast, parent: "plan" },
  { id: "debts", label: "Kredite & Raten", short: "Kredite", icon: ICONS.debt, parent: "plan" },
  { id: "savings", label: "Sparen", short: "Sparen", icon: ICONS.savings, parent: "plan" },
  { id: "analysis", label: "Auswertung", short: "Auswertung", icon: ICONS.analysis, parent: "plan" },
  { id: "more", label: "Mehr", short: "Mehr", icon: ICONS.more },
  { id: "expenses", label: "Auslagen", short: "Auslagen", icon: ICONS.expenses, parent: "more" },
  { id: "fuel", label: "Tanken", short: "Tanken", icon: ICONS.fuel, parent: "more" },
  { id: "settings", label: "Einstellungen", short: "Einstellungen", icon: ICONS.settings, parent: "more" },
];

export const pageInfo = (id: Page): PageInfo => PAGES.find((p) => p.id === id) ?? PAGES[0];

/** Tabs of older versions, still in localStorage or links. */
const LEGACY: Record<string, Page> = { costs: "fixed", incomes: "fixed", persons: "settings" };

export function toPage(id: string | null | undefined): Page | null {
  if (!id) return null;
  if (PAGES.some((p) => p.id === id)) return id as Page;
  return LEGACY[id] ?? null;
}

// ---------- phone bar: four pinned pages plus "Mehr" ----------

const PIN_KEY = "finanzbear.nav.pinned";
export const MAX_PINNED = 4;
export const DEFAULT_PINNED: Page[] = ["overview", "accounts", "fixed", "plan"];
/** Everything except the "Mehr" hub can be pinned. */
export const PINNABLE: Page[] = PAGES.filter((p) => p.id !== "more").map((p) => p.id);

export function readPinned(): Page[] {
  try {
    const v = JSON.parse(localStorage.getItem(PIN_KEY) ?? "null");
    if (Array.isArray(v)) {
      const ok = v.filter((id): id is Page => PINNABLE.includes(id)).slice(0, MAX_PINNED);
      if (ok.length > 0) return ok;
    }
  } catch {
    /* default */
  }
  return DEFAULT_PINNED;
}

export function savePinned(ids: Page[]) {
  try {
    localStorage.setItem(PIN_KEY, JSON.stringify(ids));
  } catch {
    /* private mode: only for this session */
  }
}

/** Which slot of the phone bar is highlighted for a page. */
export function barSlot(page: Page, pinned: Page[]): Page {
  if (pinned.includes(page)) return page;
  const parent = pageInfo(page).parent;
  if (parent && pinned.includes(parent)) return parent;
  return "more";
}

/** Pages listed on the "Mehr" page: neither pinned nor reachable through a pinned hub. */
export function morePages(pinned: Page[]): Page[] {
  return PINNABLE.filter((id) => {
    if (pinned.includes(id)) return false;
    const parent = pageInfo(id).parent;
    if (parent === "plan" && pinned.includes("plan")) return false;
    // The plan hub itself is only needed when it is pinned; otherwise its pages are listed directly.
    if (id === "plan") return false;
    return true;
  });
}
