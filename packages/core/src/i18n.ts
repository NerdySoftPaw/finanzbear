// Languages of finanzbear: German (source) and English. Messages are looked up by key with
// {placeholders}; plural forms per Intl.PluralRules ("one"/"other"). Catalogs are registered
// by the modules that own the texts (core, client, server), so this file only holds the logic.
//
// The device (engine, web) has one current language; the server passes the user's language
// explicitly. Number and date formatting follow the *region* (formatLocale), not the language.

export type Lang = "de" | "en";
export const LANGS: readonly Lang[] = ["de", "en"];

/** "en", "en-US", "en_GB" → en; anything else (and nothing) → de. */
export function normLang(x: unknown): Lang {
  return typeof x === "string" && /^en\b|^en[-_]/i.test(x.trim()) ? "en" : "de";
}

/** First supported language of an Accept-Language header ("en-US,en;q=0.9,de;q=0.8"). */
export function langFromHeader(h: string | null | undefined): Lang {
  if (!h) return "de";
  const tags = h
    .split(",")
    .map((p) => {
      const [tag, ...rest] = p.trim().split(";");
      const q = rest.find((r) => r.trim().startsWith("q="));
      return { tag: tag.trim().toLowerCase(), q: q ? Number(q.trim().slice(2)) || 0 : 1 };
    })
    .filter((x) => x.tag)
    .sort((a, b) => b.q - a.q);
  for (const { tag } of tags) {
    if (tag === "de" || tag.startsWith("de-")) return "de";
    if (tag === "en" || tag.startsWith("en-")) return "en";
  }
  return "de";
}

export type Message = string | { one?: string; other: string; zero?: string };
export type Catalog = Record<string, Message>;

const catalogs: Record<Lang, Catalog> = { de: {}, en: {} };

/** Adds messages (later registrations win for the same key). */
export function register(lang: Lang, entries: Catalog): void {
  Object.assign(catalogs[lang], entries);
}

let current: Lang = "de";
/** The device's language (engine/web); the server passes it per call instead. */
export const setLang = (l: unknown): Lang => (current = normLang(l));
export const getLang = (): Lang => current;

let region = "de-DE";
/** Locale for numbers and dates (the device's region, e.g. "de-DE", "en-DE", "en-US"). */
export const setFormatLocale = (l: string): string => (region = l.replace(/_/g, "-") || "de-DE");
export const formatLocale = (): string => region;

type Params = Record<string, string | number | null | undefined>;

/** Message `key` in `lang` (falls back to German, then to the key itself). */
export function t(lang: Lang, key: string, params: Params = {}): string {
  const m = catalogs[lang][key] ?? catalogs.de[key];
  if (m === undefined) return key;
  let s: string;
  if (typeof m === "string") s = m;
  else {
    const n = Number(params.count ?? 0);
    const form = n === 0 && m.zero !== undefined ? "zero" : new Intl.PluralRules(lang).select(n);
    s = (form === "zero" ? m.zero : form === "one" ? m.one : undefined) ?? m.other;
  }
  return s.replace(/\{(\w+)\}/g, (all, name: string) => {
    const v = params[name];
    return v === undefined || v === null ? all : String(v);
  });
}

/** Message in the device's current language. */
export const tr = (key: string, params?: Params) => t(current, key, params);

/** Keys present in German but missing in `lang` (for tests). */
export function missing(lang: Lang): string[] {
  return Object.keys(catalogs.de).filter((k) => !(k in catalogs[lang]));
}
