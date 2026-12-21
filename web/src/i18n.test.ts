import { afterEach, describe, expect, it } from "vitest";
import { de } from "./i18n/de";
import { en } from "./i18n/en";
import { applyLang, t } from "./i18n";

afterEach(() => applyLang("de"));

describe("web i18n", () => {
  it("German and English catalogs have the same keys", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(de).sort());
  });
  it("switches language", () => {
    applyLang("en");
    expect(t("settings.language")).toBe("Language");
    applyLang("de");
    expect(t("settings.language")).toBe("Sprache");
    expect(t("settings.language.auto", { lang: "Deutsch" })).toBe("Automatisch (Deutsch)");
  });
});
