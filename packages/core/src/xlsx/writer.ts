// Minimal XLSX writer (Office Open XML + fflate): strings, numbers, dates, formulas with
// cached results, cell formats, column widths, frozen panes, autofilter, tab colour.
// Mirrors what the Rust export used from rust_xlsxwriter, nothing more.
import { zipSync, strToU8 } from "fflate";
import { toDays, type IsoDate } from "../date";

export interface Style {
  bold?: boolean;
  italic?: boolean;
  size?: number;
  /** RGB hex without '#', e.g. "1F4E79". */
  color?: string;
  fill?: string;
  borderTop?: boolean;
  borderBottom?: boolean;
  numFmt?: string;
}

type Cell =
  | { t: "s"; v: string; s?: Style }
  | { t: "b"; s?: Style }
  | { t: "n"; v: number; s?: Style }
  | { t: "d"; v: IsoDate; s?: Style }
  | { t: "f"; f: string; v: number; s?: Style };

export function colName(c: number): string {
  let n = c + 1;
  let s = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** A1 reference (relative) for a 0-based cell. */
export const a1 = (r: number, c: number) => `${colName(c)}${r + 1}`;
export const abs = (r: number, c: number) => `$${colName(c)}$${r + 1}`;

/** Rust `{}` of an f64: shortest round-trip, never exponent notation. */
export function fnum(v: number): string {
  if (Object.is(v, -0)) return "-0";
  if (!Number.isFinite(v)) return Number.isNaN(v) ? "NaN" : v > 0 ? "inf" : "-inf";
  const s = String(v);
  if (!/e/i.test(s)) return s;
  // Expand exponent notation.
  const [mant, expS] = s.split(/e/i);
  const exp = Number(expS);
  const neg = mant.startsWith("-");
  const digits = mant.replace("-", "").replace(".", "");
  const point = (mant.replace("-", "").indexOf(".") + 1 || mant.replace("-", "").length + 1) - 1 + exp;
  let out: string;
  if (point <= 0) out = `0.${"0".repeat(-point)}${digits}`;
  else if (point >= digits.length) out = digits + "0".repeat(point - digits.length);
  else out = `${digits.slice(0, point)}.${digits.slice(point)}`;
  return (neg ? "-" : "") + out;
}

export class Worksheet {
  readonly rows = new Map<number, Map<number, Cell>>();
  readonly widths = new Map<number, number>();
  freeze: [number, number] | null = null;
  autofilter: [number, number, number, number] | null = null;
  tabColor: string | null = null;

  constructor(readonly name: string) {}

  private put(r: number, c: number, cell: Cell) {
    let row = this.rows.get(r);
    if (!row) this.rows.set(r, (row = new Map()));
    row.set(c, cell);
  }
  /** Excel has no empty strings: "" becomes a blank cell (only kept when formatted). */
  string(r: number, c: number, v: string, s?: Style) {
    if (v === "") {
      if (s) this.put(r, c, { t: "b", s });
    } else this.put(r, c, { t: "s", v, s });
  }
  number(r: number, c: number, v: number, s?: Style) {
    this.put(r, c, { t: "n", v, s });
  }
  date(r: number, c: number, v: IsoDate | null | undefined, s?: Style) {
    if (v) this.put(r, c, { t: "d", v, s });
  }
  /** `f` with or without leading "=", `v` = cached result. */
  formula(r: number, c: number, f: string, v: number, s?: Style) {
    this.put(r, c, { t: "f", f: f.startsWith("=") ? f.slice(1) : f, v, s });
  }
  headers(r: number, c0: number, cols: string[], s: Style) {
    cols.forEach((h, i) => this.string(r, c0 + i, h, s));
  }
  setWidths(w: number[]) {
    w.forEach((x, i) => this.widths.set(i, x));
  }
}

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Control characters are not allowed in XML: Excel's escape `_xHHHH_`.
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, (c) => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`);

/** Excel's column width in the file for a width in characters (Calibri 11, 7 px digits). */
const xmlWidth = (w: number) => (w <= 0 ? 0 : w < 1 ? Math.trunc((w * 12 + 0.5) / 12 * 256) / 256 : Math.trunc(((w * 7 + 5) / 7) * 256) / 256);

/** Excel serial number of a date (1900 date system). */
const serial = (d: IsoDate) => toDays(d) - toDays("1899-12-30");

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

class Styles {
  private fonts = ['<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>'];
  private fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  private borders = ["<border><left/><right/><top/><bottom/><diagonal/></border>"];
  private numFmts: string[] = [];
  private xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  private byKey = new Map<string, number>([["{}", 0]]);

  private index(list: string[], xml: string): number {
    const i = list.indexOf(xml);
    if (i >= 0) return i;
    list.push(xml);
    return list.length - 1;
  }

  id(s?: Style): number {
    if (!s) return 0;
    const key = JSON.stringify(s, Object.keys(s).sort());
    const known = this.byKey.get(key);
    if (known !== undefined) return known;
    const font =
      s.bold || s.italic || s.size || s.color
        ? this.index(
            this.fonts,
            `<font>${s.bold ? "<b/>" : ""}${s.italic ? "<i/>" : ""}<sz val="${s.size ?? 11}"/>${s.color ? `<color rgb="FF${s.color}"/>` : '<color theme="1"/>'}<name val="Calibri"/><family val="2"/><scheme val="minor"/></font>`,
          )
        : 0;
    const fill = s.fill ? this.index(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const border =
      s.borderTop || s.borderBottom
        ? this.index(this.borders, `<border><left/><right/>${s.borderTop ? '<top style="thin"><color auto="1"/></top>' : "<top/>"}${s.borderBottom ? '<bottom style="thin"><color auto="1"/></bottom>' : "<bottom/>"}<diagonal/></border>`)
        : 0;
    const fmt = s.numFmt ? 164 + this.index(this.numFmts, s.numFmt) : 0;
    const xf = `<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${fmt ? ' applyNumberFormat="1"' : ""}${font ? ' applyFont="1"' : ""}${fill ? ' applyFill="1"' : ""}${border ? ' applyBorder="1"' : ""}/>`;
    this.xfs.push(xf);
    const id = this.xfs.length - 1;
    this.byKey.set(key, id);
    return id;
  }

  xml(): string {
    const nf = this.numFmts.length ? `<numFmts count="${this.numFmts.length}">${this.numFmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`).join("")}</numFmts>` : "";
    return (
      `${XML}<styleSheet xmlns="${NS_MAIN}">${nf}` +
      `<fonts count="${this.fonts.length}">${this.fonts.join("")}</fonts>` +
      `<fills count="${this.fills.length}">${this.fills.join("")}</fills>` +
      `<borders count="${this.borders.length}">${this.borders.join("")}</borders>` +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${this.xfs.length}">${this.xfs.join("")}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/><tableStyles count="0" defaultTableStyle="TableStyleMedium9" defaultPivotStyle="PivotStyleLight16"/></styleSheet>'
    );
  }
}

class SharedStrings {
  readonly list: string[] = [];
  private index = new Map<string, number>();
  count = 0;
  id(s: string): number {
    this.count++;
    let i = this.index.get(s);
    if (i === undefined) {
      i = this.list.length;
      this.list.push(s);
      this.index.set(s, i);
    }
    return i;
  }
  xml(): string {
    const si = this.list.map((s) => (/^\s|\s$/.test(s) ? `<si><t xml:space="preserve">${esc(s)}</t></si>` : `<si><t>${esc(s)}</t></si>`)).join("");
    return `${XML}<sst xmlns="${NS_MAIN}" count="${this.count}" uniqueCount="${this.list.length}">${si}</sst>`;
  }
}

function sheetXml(ws: Worksheet, selected: boolean, styles: Styles, sst: SharedStrings): string {
  let pane = "";
  if (ws.freeze) {
    const [r, c] = ws.freeze;
    const active = r && c ? "bottomRight" : r ? "bottomLeft" : "topRight";
    pane = `<pane${c ? ` xSplit="${c}"` : ""}${r ? ` ySplit="${r}"` : ""} topLeftCell="${a1(r, c)}" activePane="${active}" state="frozen"/><selection pane="${active}"/>`;
  }
  const view = `<sheetViews><sheetView${selected ? ' tabSelected="1"' : ""} workbookViewId="0">${pane}</sheetView></sheetViews>`;
  const pr = ws.tabColor ? `<sheetPr><tabColor rgb="FF${ws.tabColor}"/></sheetPr>` : "";
  const cols = [...ws.widths.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([c, w]) => `<col min="${c + 1}" max="${c + 1}" width="${xmlWidth(w)}" customWidth="1"/>`)
    .join("");
  const rows = [...ws.rows.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([r, row]) => {
      const cells = [...row.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([c, cell]) => {
          const ref = a1(r, c);
          const st = styles.id(cell.s);
          const s = st ? ` s="${st}"` : "";
          switch (cell.t) {
            case "b":
              return `<c r="${ref}"${s}/>`;
            case "s":
              return `<c r="${ref}"${s} t="s"><v>${sst.id(cell.v)}</v></c>`;
            case "n":
              return `<c r="${ref}"${s}><v>${fnum(cell.v)}</v></c>`;
            case "d":
              return `<c r="${ref}"${s}><v>${serial(cell.v)}</v></c>`;
            case "f":
              return `<c r="${ref}"${s}><f>${esc(cell.f)}</f><v>${fnum(cell.v)}</v></c>`;
          }
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  const rowNums = [...ws.rows.keys()];
  const colNums = [...ws.rows.values()].flatMap((row) => [...row.keys()]);
  const dim = rowNums.length ? `${a1(rowNums.reduce((a, b) => Math.min(a, b)), colNums.reduce((a, b) => Math.min(a, b)))}:${a1(rowNums.reduce((a, b) => Math.max(a, b)), colNums.reduce((a, b) => Math.max(a, b)))}` : "A1";
  const filter = ws.autofilter ? `<autoFilter ref="${a1(ws.autofilter[0], ws.autofilter[1])}:${a1(ws.autofilter[2], ws.autofilter[3])}"/>` : "";
  return (
    `${XML}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_R}">${pr}<dimension ref="${dim}"/>${view}<sheetFormatPr defaultRowHeight="15"/>` +
    `${cols ? `<cols>${cols}</cols>` : ""}<sheetData>${rows}</sheetData>${filter}` +
    '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>'
  );
}

const quoteSheet = (name: string) => `'${name.replace(/'/g, "''")}'`;

/** The workbook as .xlsx bytes. */
export function workbookBytes(sheets: Worksheet[]): Uint8Array {
  const styles = new Styles();
  const sst = new SharedStrings();
  // Sheets first: they register the styles and strings.
  const sheetFiles = sheets.map((ws, i) => strToU8(sheetXml(ws, i === 0, styles, sst)));
  const files: Record<string, Uint8Array> = {};
  const defined = sheets
    .map((ws, i) => (ws.autofilter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${esc(`${quoteSheet(ws.name)}!${abs(ws.autofilter[0], ws.autofilter[1])}:${abs(ws.autofilter[2], ws.autofilter[3])}`)}</definedName>` : ""))
    .join("");
  files["[Content_Types].xml"] = strToU8(
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>',
  );
  files["_rels/.rels"] = strToU8(
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  files["xl/_rels/workbook.xml.rels"] = strToU8(
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
      `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `<Relationship Id="rId${sheets.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
  );
  files["xl/workbook.xml"] = strToU8(
    `${XML}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_R}"><bookViews><workbookView/></bookViews><sheets>` +
      sheets.map((ws, i) => `<sheet name="${esc(ws.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") +
      `</sheets>${defined ? `<definedNames>${defined}</definedNames>` : ""}<calcPr calcId="124519" fullCalcOnLoad="1"/></workbook>`,
  );
  sheetFiles.forEach((x, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = x));
  files["xl/styles.xml"] = strToU8(styles.xml());
  files["xl/sharedStrings.xml"] = strToU8(sst.xml());
  // Fixed timestamp: identical bytes for identical content (reproducible, testable).
  return zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) });
}
