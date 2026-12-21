import { afterEach, describe, expect, it } from "vitest";
import { de } from "./i18n/de";
import { en } from "./i18n/en";
import { AREAS, applyLang, t } from "./i18n";

afterEach(() => applyLang("de"));

describe("web i18n", () => {
  it("German and English catalogs have the same keys and placeholders", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(de).sort());
    const ph = (m: unknown) => [...JSON.stringify(m).matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort().join(",");
    for (const [name, a] of Object.entries(AREAS)) {
      expect(Object.keys(a.en).sort(), name).toEqual(Object.keys(a.de).sort());
      for (const k of Object.keys(a.de)) {
        expect(k.startsWith(`w.${name}.`), k).toBe(true);
        expect(ph((a.en as Record<string, unknown>)[k]), k).toBe(ph((a.de as Record<string, unknown>)[k]));
      }
    }
  });
  it("switches language", () => {
    applyLang("en");
    expect(t("settings.language")).toBe("Language");
    applyLang("de");
    expect(t("settings.language")).toBe("Sprache");
    expect(t("settings.language.auto", { lang: "Deutsch" })).toBe("Automatisch (Deutsch)");
  });
});
