import { afterEach, describe, expect, it } from "vitest";
import { formatLocale, getLang, langFromHeader, missing, normLang, register, setFormatLocale, setLang, t, tr } from "../src/i18n";

afterEach(() => {
  setLang("de");
  setFormatLocale("de-DE");
});

describe("i18n", () => {
  register("de", { "test.hello": "Hallo {name}", "test.items": { one: "{count} Eintrag", other: "{count} Einträge", zero: "keine Einträge" }, "test.onlyDe": "nur deutsch" });
  register("en", { "test.hello": "Hello {name}", "test.items": { one: "{count} entry", other: "{count} entries" } });

  it("looks up, interpolates and pluralises", () => {
    expect(t("de", "test.hello", { name: "Anna" })).toBe("Hallo Anna");
    expect(t("en", "test.hello", { name: "Anna" })).toBe("Hello Anna");
    expect(t("de", "test.items", { count: 1 })).toBe("1 Eintrag");
    expect(t("de", "test.items", { count: 3 })).toBe("3 Einträge");
    expect(t("de", "test.items", { count: 0 })).toBe("keine Einträge");
    expect(t("en", "test.items", { count: 0 })).toBe("0 entries");
    expect(t("en", "test.items", { count: 1 })).toBe("1 entry");
  });

  it("falls back to German, then to the key; keeps unknown placeholders", () => {
    expect(t("en", "test.onlyDe")).toBe("nur deutsch");
    expect(t("en", "test.nothing")).toBe("test.nothing");
    expect(t("de", "test.hello")).toBe("Hallo {name}");
    expect(missing("en")).toContain("test.onlyDe");
  });

  it("languages from tags and headers", () => {
    expect(normLang("en-US")).toBe("en");
    expect(normLang("en_GB")).toBe("en");
    expect(normLang("de-AT")).toBe("de");
    expect(normLang("fr")).toBe("de");
    expect(normLang(undefined)).toBe("de");
    expect(langFromHeader("en-US,en;q=0.9,de;q=0.8")).toBe("en");
    expect(langFromHeader("fr-FR,fr;q=0.9,de;q=0.5,en;q=0.4")).toBe("de");
    expect(langFromHeader("de;q=0.3, en;q=0.7")).toBe("en");
    expect(langFromHeader("")).toBe("de");
  });

  it("current language and region", () => {
    expect(setLang("en-GB")).toBe("en");
    expect(getLang()).toBe("en");
    expect(tr("test.hello", { name: "Ben" })).toBe("Hello Ben");
    setFormatLocale("en_DE");
    expect(formatLocale()).toBe("en-DE");
  });
});
