// Reminders in English: same events as German, no German words left, plural and money format.
import { describe, expect, it } from "vitest";
import { bankAlerts, forecastWarnings, milestones, monthClose, monthSummary, transferChange, upcoming } from "../src/reminders";
import { fixtures } from "./harness";

const GERMAN = /\b(Fällig|fällig|heute|morgen|Überweisung|Sparziel|Kündig|Zinsbindung|Rate |Kreditrate|abschließen|Dauerauftrag|Achtung|läuft ins Minus|Gemeinsam|Girokonto|überweisen|angespart|Monate?\b)/;
const DAYS = ["2026-01-01", "2026-01-02", "2026-02-20", "2026-03-03", "2026-06-25", "2026-10-01", "2026-12-21"];

describe("reminders in English", () => {
  for (const { name, project } of fixtures()) {
    it(name, () => {
      let n = 0;
      for (const today of DAYS) {
        const de = [...upcoming(project, today, 30, "de"), ...milestones(project, today, "de"), ...transferChange(project, today, "de"), ...bankAlerts(project, today, "de"), ...forecastWarnings(project, today, "de")];
        const en = [...upcoming(project, today, 30, "en"), ...milestones(project, today, "en"), ...transferChange(project, today, "en"), ...bankAlerts(project, today, "en"), ...forecastWarnings(project, today, "en")];
        for (const x of [monthSummary(project, today, "en"), monthClose(project, today, "en")]) if (x) en.push(x);
        for (const x of [monthSummary(project, today, "de"), monthClose(project, today, "de")]) if (x) de.push(x);
        expect(en.map((r) => r.key)).toEqual(de.map((r) => r.key));
        for (const r of en) {
          n++;
          expect(`${r.title} ${r.body}`, `${r.key}: ${r.title} – ${r.body}`).not.toMatch(GERMAN);
          expect(`${r.title} ${r.body}`).not.toMatch(/\d,\d\d €/);
        }
      }
      expect(n).toBeGreaterThan(0);
    });
  }
});
