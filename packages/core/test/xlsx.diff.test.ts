import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { parseProject } from "../src/sync";
import { exportXlsx } from "../src/xlsx";
import { diff, fixtures, germanAmounts, json, oracle } from "./harness";

const o = oracle!;

/** Everything visible in a workbook as plain JSON (read back with exceljs). */
async function dump(bytes: Uint8Array) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(bytes) as never);
  return wb.worksheets.map((ws) => {
    const cells: Record<string, unknown> = {};
    ws.eachRow({ includeEmpty: false }, (row) =>
      row.eachCell({ includeEmpty: false }, (c) => {
        let v: unknown = c.value;
        if (v instanceof Date) v = { date: v.toISOString().slice(0, 10) };
        else if (v && typeof v === "object" && "formula" in v) v = { f: (v as { formula: string }).formula, r: (v as unknown as { result: unknown }).result };
        const f = c.font ?? {};
        const fill = c.fill as { fgColor?: { argb?: string } } | undefined;
        cells[c.address] = {
          v,
          numFmt: c.numFmt ?? null,
          bold: !!f.bold,
          italic: !!f.italic,
          size: f.size ?? 11,
          color: f.color?.argb ?? null,
          fill: fill?.fgColor?.argb ?? null,
          top: c.border?.top?.style ?? null,
          bottom: c.border?.bottom?.style ?? null,
        };
      }),
    );
    const view = ws.views[0] as { state?: string; xSplit?: number; ySplit?: number } | undefined;
    return {
      name: ws.name,
      tab: ws.properties.tabColor?.argb ?? null,
      widths: ws.columns?.map((c) => c.width ?? null) ?? [],
      freeze: view?.state === "frozen" ? [view.ySplit ?? 0, view.xSplit ?? 0] : null,
      filter: ws.autoFilter ?? null,
      cells,
    };
  });
}

describe.skipIf(!oracle)("xlsx = Rust", () => {
  for (const { name, project } of fixtures()) {
    for (const today of ["2026-11-22", "2027-01-31"]) {
      it(`${name} @ ${today}`, async () => {
        const rust = await dump(o.exportXlsx(JSON.stringify(project), today) as Uint8Array);
        const ts = await dump(exportXlsx(parseProject(json(project)), today));
        expect(diff(json(ts), germanAmounts(json(rust)))).toBeNull();
      });
    }
  }
});
