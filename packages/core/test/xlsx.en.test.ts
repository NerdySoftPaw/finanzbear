import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { parseProject } from "../src/sync";
import { exportXlsx } from "../src/xlsx";
import { fixtures, json } from "./harness";

/** Sheet names plus every string and formula of a workbook (read back with exceljs). */
async function read(bytes: Uint8Array) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(bytes) as never);
  const strings: string[] = [];
  const formulas: string[] = [];
  const dateFormats = new Set<string>();
  for (const ws of wb.worksheets)
    ws.eachRow({ includeEmpty: false }, (row) =>
      row.eachCell({ includeEmpty: false }, (c) => {
        const v = c.value;
        if (typeof v === "string") strings.push(v);
        else if (v instanceof Date) dateFormats.add(c.numFmt);
        else if (v && typeof v === "object" && "formula" in v) formulas.push((v as { formula: string }).formula);
      }),
    );
  return { sheets: wb.worksheets.map((ws) => ws.name), strings, formulas, dateFormats };
}

const GERMAN = ["Übersicht", "Kosten", "Einkommen", "Summe", "Monatsplan", "Sparkonten", "Auslagen", "bezahlt", "überfällig", "Gemeinsam", "Kredite", "Raten", "Stichmonat", "Restschuld", "Zuordnung", "Bezeichnung", "monatlich", "einmalig", "Sparen", "Notiz"];
const germanIn = (s: string) => GERMAN.filter((w) => new RegExp(`(^|[^\\p{L}])${w}([^\\p{L}]|$)`, "u").test(s));

describe("xlsx in English", () => {
  for (const { name, project } of fixtures()) {
    it(name, async () => {
      const p = parseProject(json(project));
      const wb = await read(exportXlsx(p, "2026-11-22", "en"));

      for (const s of ["Overview", "Joint", "All costs", "All income", "Loans & instalments", "Savings accounts", "Monthly plan"]) expect(wb.sheets).toContain(s);
      if (p.expenses.length) expect(wb.sheets).toContain("Expenses");

      // User data (names, categories, notes) may be German; the fixtures' data avoids these words.
      const left = [...wb.sheets, ...wb.strings].flatMap((s) => germanIn(s).map((w) => `${w} in "${s}"`));
      expect(left).toEqual([]);

      // Every sheet a formula points to exists, and criteria use the English joint name.
      const refs = wb.formulas.flatMap((f) => [...f.matchAll(/'((?:[^']|'')+)'!/g)].map((m) => m[1].replace(/''/g, "'")));
      expect(refs.length).toBeGreaterThan(0);
      expect(refs.filter((r) => !wb.sheets.includes(r))).toEqual([]);
      expect(wb.formulas.some((f) => f.includes('"Joint"'))).toBe(true);
      expect(wb.formulas.filter((f) => /Gemeinsam|Einkommen|Kosten|Sparen/.test(f))).toEqual([]);

      expect([...wb.dateFormats]).not.toContain("dd.mm.yyyy");
    });
  }
});
