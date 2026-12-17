/**
 * xlsx.ts — an Excel workbook out, with no dependencies.
 *
 * An .xlsx file is a zip of small XML files. This writes the XML by hand and
 * packs it in a plain (uncompressed) zip, so the library keeps zero runtime
 * dependencies and works the same in the browser and in Node.
 *
 * The workbook has four sheets:
 *  - Transactions: real Excel dates and numbers, the account, the amount in
 *    the base currency next to the original amount and currency, a header row
 *    that stays put when you scroll, and filter buttons on every column.
 *  - By month: money in, out, net and a running net (transfers left out).
 *  - By category: spend per category as SUMIFS formulas over the first sheet,
 *    so a category changed in Excel moves the totals.
 *  - By account: in, out and net change per bank (transfers included).
 */
import type { Transaction } from "./parse";
import { byCategory } from "./analyse.js";
import { trend, accountTotals } from "./money.js";

// ---------- zip (stored, no compression) ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** UTF-8 bytes of a string (no TextEncoder, so the library needs no DOM or Node types). */
export function utf8(s: string): Uint8Array {
  const out: number[] = [];
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

export function zipStored(files: { name: string; data: string | Uint8Array }[]): Uint8Array {
  const enc = { encode: utf8 };
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true); lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true); lv.setUint16(12, 0x21, true); // 1980-01-01 00:00
    lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true); lv.setUint16(28, 0, true);
    local.set(name, 30);
    const cen = new Uint8Array(46 + name.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true); cv.setUint16(12, 0, true); cv.setUint16(14, 0x21, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true);
    cen.set(name, 46);
    chunks.push(local, data); central.push(cen);
    offset += local.length + data.length;
  }
  const cenSize = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, cenSize, true); ev.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((a, c) => a + c.length, 0));
  let p = 0;
  for (const c of all) { out.set(c, p); p += c.length; }
  return out;
}

// ---------- sheet XML ----------

type Cell =
  | { t: "s"; v: string; style?: number }
  | { t: "n"; v: number; style?: number }
  | { t: "d"; v: string; style?: number }
  | { t: "f"; f: string; v: number; style?: number };

const STYLE = { plain: 0, date: 1, money: 2, header: 3, percent: 4 } as const;

function xmlText(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function colName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Excel's date serial: days since 1899-12-30. */
export function excelDate(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
}

function cellXml(c: Cell, ref: string): string {
  const s = c.style ? ` s="${c.style}"` : "";
  switch (c.t) {
    case "s": return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${xmlText(c.v)}</t></is></c>`;
    case "n": return `<c r="${ref}"${s}><v>${c.v}</v></c>`;
    case "d": return `<c r="${ref}" s="${c.style ?? STYLE.date}"><v>${excelDate(c.v)}</v></c>`;
    case "f": return `<c r="${ref}"${s}><f>${xmlText(c.f)}</f><v>${c.v}</v></c>`;
  }
}

function sheetXml(rows: Cell[][], widths: number[], opts: { freeze?: boolean; filter?: boolean } = {}): string {
  const lastCol = colName(Math.max(0, widths.length - 1));
  const lastRow = Math.max(1, rows.length);
  const view = opts.freeze
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;
  const cols = `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`;
  const data = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((c, ci) => cellXml(c, `${colName(ci)}${ri + 1}`)).join("")}</row>`).join("");
  const filter = opts.filter ? `<autoFilter ref="A1:${lastCol}${lastRow}"/>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${view}${cols}<sheetData>${data}</sheetData>${filter}</worksheet>`;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0F1B33"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

export const XLSX_HEADER = ["Date", "Account", "Merchant", "Category", "Direction", "Amount", "Signed amount", "Original amount", "Original currency", "Transfer", "Description"] as const;

/** Rows may carry account and original-currency fields (see money.ts); plain transactions work too. */
type Row = Transaction & { account?: string; originalAmount?: number; originalCurrency?: string };

/** Build the workbook. Amounts are in `base`, the currency the rows were converted to. Returns .xlsx bytes. */
export function toXlsx(txs: Row[], opts: { base?: string | null } = {}): Uint8Array {
  const base = opts.base || txs.find((t) => t.currency)?.currency || "";
  const head = (labels: readonly string[]): Cell[] => labels.map((v) => ({ t: "s", v, style: STYLE.header }));
  const inBase = (l: string) => (base ? `${l} (${base})` : l);

  const txRows: Cell[][] = [head(XLSX_HEADER.map((h) => (h === "Amount" || h === "Signed amount" ? inBase(h) : h)))];
  for (const t of txs) {
    txRows.push([
      { t: "d", v: t.date },
      { t: "s", v: t.account || t.source },
      { t: "s", v: t.merchant },
      { t: "s", v: t.category || "Uncategorised" },
      { t: "s", v: t.direction },
      { t: "n", v: t.amount, style: STYLE.money },
      { t: "n", v: t.direction === "out" ? -t.amount : t.amount, style: STYLE.money },
      { t: "n", v: t.originalAmount ?? t.amount, style: STYLE.money },
      { t: "s", v: t.originalCurrency || t.currency || "" },
      { t: "s", v: t.isTransfer ? "yes" : "no" },
      { t: "s", v: t.description },
    ]);
  }

  // "By category" formulas point at Transactions columns D (category), E (direction), F (amount), J (transfer).
  const last = Math.max(2, txs.length + 1);
  const rng = (col: string) => `Transactions!$${col}$2:$${col}$${last}`;
  const cats = byCategory(txs);
  const sumRange = `$B$2:$B$${cats.length + 1}`;
  const catRows: Cell[][] = [head(["Category", inBase("Spend"), "Transactions", "Share"])];
  cats.forEach((c, i) => {
    const r = i + 2;
    catRows.push([
      { t: "s", v: c.category },
      { t: "f", f: `SUMIFS(${rng("F")},${rng("D")},A${r},${rng("E")},"out",${rng("J")},"no")`, v: c.total, style: STYLE.money },
      { t: "f", f: `COUNTIFS(${rng("D")},A${r},${rng("E")},"out",${rng("J")},"no")`, v: c.count },
      { t: "f", f: `IF(SUM(${sumRange})=0,0,B${r}/SUM(${sumRange}))`, v: c.share / 100, style: STYLE.percent },
    ]);
  });

  const monthRows: Cell[][] = [head(["Month", inBase("In"), inBase("Out"), inBase("Net"), inBase("Running net"), "Transactions"])];
  for (const m of trend(txs)) {
    monthRows.push([{ t: "s", v: m.month }, { t: "n", v: m.in, style: STYLE.money }, { t: "n", v: m.out, style: STYLE.money },
      { t: "n", v: m.net, style: STYLE.money }, { t: "n", v: m.cumulative, style: STYLE.money }, { t: "n", v: m.count }]);
  }

  const acctRows: Cell[][] = [head(["Account", "Currencies", inBase("In"), inBase("Out"), inBase("Net change"), "Transactions", "From", "To"])];
  const withAccount = txs.map((t) => ({ ...t, account: t.account || t.source, originalAmount: t.originalAmount ?? t.amount, originalCurrency: t.originalCurrency || t.currency || base }));
  for (const a of accountTotals(withAccount)) {
    acctRows.push([{ t: "s", v: a.account }, { t: "s", v: a.currencies.join(", ") }, { t: "n", v: a.in, style: STYLE.money }, { t: "n", v: a.out, style: STYLE.money },
      { t: "n", v: a.net, style: STYLE.money }, { t: "n", v: a.count }, a.from ? { t: "d", v: a.from } : { t: "s", v: "" }, a.to ? { t: "d", v: a.to } : { t: "s", v: "" }]);
  }

  const sheets = [
    { name: "Transactions", xml: sheetXml(txRows, [12, 18, 26, 18, 10, 16, 18, 16, 10, 10, 40], { freeze: true, filter: true }) },
    { name: "By month", xml: sheetXml(monthRows, [12, 14, 14, 14, 18, 14], { freeze: true }) },
    { name: "By category", xml: sheetXml(catRows, [22, 16, 14, 10], { freeze: true }) },
    { name: "By account", xml: sheetXml(acctRows, [22, 14, 14, 14, 18, 14, 12, 12], { freeze: true }) },
  ];
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Transactions!$A$1:$${colName(XLSX_HEADER.length - 1)}$${txs.length + 1}</definedName></definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;
  const sheetType = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
  const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

  return zipStored([
    { name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${sheetType}"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
    { name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: "xl/workbook.xml", data: workbook },
    { name: "xl/_rels/workbook.xml.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_s, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>` },
    { name: "xl/styles.xml", data: STYLES_XML },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: s.xml })),
  ]);
}

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
