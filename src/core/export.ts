/** 書き出し（仕様11章）。Excel は圧縮なしの zip として自分で組み立てる。 */
import { balance, statusOf, type Book, type Spend } from "./book";
import { SCHEMA, type ColumnType, type LedgerKind } from "./schema";
import type { Copy } from "./sync/model";
import { serialOf } from "./time";

type Cell = string | number | null;
export interface Table {
  name: string;
  columns: { name: string; type: "text" | "date" | "number" }[];
  rows: Cell[][];
}
const DETAIL = ["日付", "品名", "型番", "メーカー", "業者", "研究費", "費目", "数", "単位", "単価", "金額", "支払い方法", "状態", "納品日", "検収日", "申請日", "入金日", "領収書の提出日", "請求書の提出日", "メモ"];
const RENAMED: Record<string, string> = { 申請日: "立替の申請日", 入金日: "立替の入金日" };
const columnType = (name: string): Table["columns"][number]["type"] =>
  /日付$|日$/.test(name) ? "date" : ["数", "単価", "金額", "配分", "使用済み", "発注中", "残り", "年度"].includes(name) ? "number" : "text";
const columnsOf = (names: string[]) => names.map((name) => ({ name, type: columnType(name) }));

export function detailTable(book: Book, spends: Spend[]): Table {
  const names = new Map(book.funds.map((f) => [f.id, f.name]));
  return {
    name: "明細",
    columns: columnsOf(DETAIL),
    rows: spends.map((s) =>
      DETAIL.map((c) => {
        if (c === "研究費") return names.get(s.fund) ?? "";
        if (c === "状態") return statusOf(s, book).map((x) => x.text).join("・");
        return s.row.cells[RENAMED[c] ?? c] ?? null;
      }),
    ),
  };
}
/** 書き出す支出に出てくる、研究費と年度の組み合わせごとに集計する。 */
export function summaryTable(book: Book, spends: Spend[]): Table {
  const keys = new Set(spends.map((s) => `${s.fund}/${s.year}`));
  const rows = book.funds.flatMap((f) =>
    [...keys]
      .filter((k) => k.startsWith(`${f.id}/`))
      .map((k) => Number(k.split("/")[1]))
      .sort((a, b) => a - b)
      .flatMap((year) => balance(book, f, year).items.map((i): Cell[] => [f.name, year, i.item, i.alloc, i.used, i.ordered, i.left])),
  );
  return { name: "集計", columns: columnsOf(["研究費", "年度", "費目", "配分", "使用済み", "発注中", "残り"]), rows };
}
export function allTables(copies: Record<LedgerKind, Copy>): Table[] {
  const kind = (t: ColumnType) => (t === "date" ? "date" : t === "int" || t === "yen" ? "number" : "text");
  return (["funds", "stock"] as const).flatMap((ledger) =>
    SCHEMA[ledger].flatMap((sheet) => {
      const copy = copies[ledger][sheet.name];
      if (!copy) return [];
      const name = sheet.name === "設定" ? `設定（${ledger === "funds" ? "研究費と備品" : "試薬と消耗品"}）` : sheet.name;
      return [{ name, columns: sheet.columns.map((c) => ({ name: c.name, type: kind(c.type) }) as const), rows: copy.rows.map((r) => sheet.columns.map((c) => r.cells[c.name] ?? null)) }];
    }),
  );
}

/** BOM 付きの UTF-8。表計算ソフトが式として動かさないよう、文字の値の先頭を直す。 */
export function toCsv(table: Table): string {
  const cell = (v: Cell) => {
    const s = typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v ?? "");
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return `\ufeff${[table.columns.map((c) => c.name), ...table.rows].map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const esc = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
function columnName(i: number): string {
  return i < 26 ? String.fromCharCode(65 + i) : columnName(Math.floor(i / 26) - 1) + columnName(i % 26);
}
const wide = (s: string) => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0xff ? 2 : 1), 0);
function sheetXml({ columns, rows }: Table, first: boolean): string {
  const cell = (v: Cell, c: number, r: number, type: string) => {
    if (v === null || v === "") return "";
    const at = `${columnName(c)}${r}`;
    if (typeof v === "number") return `<c r="${at}" s="${columns[c]!.name === "年度" ? 0 : 2}"><v>${v}</v></c>`;
    if (type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return `<c r="${at}" s="1"><v>${serialOf(v)}</v></c>`;
    return `<c r="${at}" t="inlineStr"${r === 1 ? ' s="3"' : ""}><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  };
  const line = (r: Cell[], n: number, head: boolean) => `<row r="${n}">${r.map((v, c) => cell(v, c, n, head ? "text" : columns[c]!.type)).join("")}</row>`;
  const widths = columns.map((c, i) => Math.min(44, Math.max(wide(c.name) + 3, c.type === "date" ? 12 : 0, ...rows.slice(0, 300).map((r) => wide(String(r[i] ?? "")) + 2))));
  return `${HEAD}<worksheet ${NS}><sheetViews><sheetView${first ? ' tabSelected="1"' : ""} workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join("")}</cols><sheetData>${line(columns.map((c) => c.name), 1, true)}${rows.map((r, i) => line(r, i + 2, false)).join("")}</sheetData></worksheet>`;
}
export function toXlsx(tables: Table[]): Uint8Array<ArrayBuffer> {
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const ids = tables.map((_, i) => i + 1);
  const override = (part: string, type: string) => `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`;
  return zip({
    "[Content_Types].xml": `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${override("/xl/workbook.xml", "sheet.main")}${override("/xl/styles.xml", "styles")}${ids.map((i) => override(`/xl/worksheets/sheet${i}.xml`, "worksheet")).join("")}</Types>`,
    "_rels/.rels": `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${HEAD}<workbook ${NS} xmlns:r="${rel}"><sheets>${tables.map((t, i) => `<sheet name="${esc(t.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${ids.map((i) => `<Relationship Id="rId${i}" Type="${rel}/worksheet" Target="worksheets/sheet${i}.xml"/>`).join("")}<Relationship Id="rId${ids.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `${HEAD}<styleSheet ${NS}><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy/mm/dd"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Yu Gothic"/></font><font><b/><sz val="11"/><name val="Yu Gothic"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    ...Object.fromEntries(tables.map((t, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(t, i === 0)])),
  });
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** 名前の順のとおりに並べた、圧縮なしの zip。 */
function zip(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const body: Uint8Array[] = [];
  const index: Uint8Array[] = [];
  let at = 0;
  for (const [name, content] of Object.entries(files)) {
    const [n, data] = [encoder.encode(name), encoder.encode(content)];
    // 版 2.0、UTF-8 の名前、圧縮なし、日付は 1980-01-01
    const common = [20, 0x0800, 0, 0, 0x21] as const;
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    common.forEach((x, i) => local.setUint16(4 + i * 2, x, true));
    [crc, data.length, data.length].forEach((x, i) => local.setUint32(14 + i * 4, x, true));
    local.setUint16(26, n.length, true);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    common.forEach((x, i) => central.setUint16(6 + i * 2, x, true));
    [crc, data.length, data.length].forEach((x, i) => central.setUint32(16 + i * 4, x, true));
    central.setUint16(28, n.length, true);
    central.setUint32(42, at, true);
    body.push(new Uint8Array(local.buffer), n, data);
    index.push(new Uint8Array(central.buffer), n);
    at += 30 + n.length + data.length;
  }
  const size = index.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, index.length / 2, true);
  end.setUint16(10, index.length / 2, true);
  end.setUint32(12, size, true);
  end.setUint32(16, at, true);
  const out = new Uint8Array(at + size + 22);
  let p = 0;
  for (const part of [...body, ...index, new Uint8Array(end.buffer)]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}
