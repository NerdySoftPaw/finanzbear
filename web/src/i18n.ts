// Language of the web app: the user's choice (this browser, localStorage) or the browser's.
// Numbers and dates follow the browser's region (formatLocale), not the language.
//   t("key", { name: "Anna" })  – texts in src/i18n/de.ts and en.ts
import { i18n, normLang, type Lang } from "@finanzbear/core";
import { de } from "./i18n/de";
import { en } from "./i18n/en";

export type Catalog = i18n.Catalog;
export type { Lang };
export type LangPref = "auto" | Lang;

i18n.register("de", de);
i18n.register("en", en);

const KEY = "finanzbear.lang";

export const browserLang = (): Lang => normLang((typeof navigator !== "undefined" && (navigator.languages?.[0] ?? navigator.language)) || "de");

export function langPref(): LangPref {
  const v = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
  return v === "de" || v === "en" ? v : "auto";
}

export const effectiveLang = (pref: LangPref = langPref()): Lang => (pref === "auto" ? browserLang() : pref);

/** Applies the language and the browser region; call once at start and after a change. */
export function applyLang(pref: LangPref = langPref()): Lang {
  const lang = i18n.setLang(effectiveLang(pref));
  if (typeof navigator !== "undefined" && navigator.language) i18n.setFormatLocale(navigator.language);
  if (typeof document !== "undefined") document.documentElement.lang = lang;
  return lang;
}

/** Stores the choice on this browser (the server gets it with PATCH /api/me, see App). */
export function setLangPref(pref: LangPref): Lang {
  if (pref === "auto") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, pref);
  return applyLang(pref);
}

export const t = (key: string, params?: Record<string, string | number | null | undefined>) => i18n.tr(key, params);
export const lang = (): Lang => i18n.getLang();
