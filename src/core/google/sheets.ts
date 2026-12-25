/** Sheets API v4。読むのは values:batchGet、書くのは spreadsheets.batchUpdate だけ。 */
import { numberFormat, writeCell, type CellData } from "../cells";
import { INITIAL_SETTINGS, INITIAL_VENDORS, SCHEMA, SETTINGS, type LedgerKind } from "../schema";
import { isoJst } from "../time";
import { ulid } from "../ulid";
import type { Request } from "./http";

const BASE = "https://sheets.googleapis.com/v4/spreadsheets";
export interface SheetInfo {
  title: string;
  sheetId: number;
}
export type SheetRequest = Record<string, unknown>;
export type Grid = unknown[][];

export class Sheets {
  constructor(private readonly request: Request) {}

  async info(id: string): Promise<SheetInfo[]> {
    const res = await this.request<{ sheets?: { properties: { title: string; sheetId?: number } }[] }>(
      `${BASE}/${encodeURIComponent(id)}?fields=sheets.properties`,
    );
    return (res.sheets ?? []).map(({ properties: p }) => ({ title: p.title, sheetId: p.sheetId ?? 0 }));
  }

  async read(id: string, titles: string[]): Promise<Record<string, Grid>> {
    const params = new URLSearchParams({
      majorDimension: "ROWS",
      valueRenderOption: "UNFORMATTED_VALUE",
      dateTimeRenderOption: "SERIAL_NUMBER",
    });
    for (const t of titles) params.append("ranges", `'${t.replaceAll("'", "''")}'`);
    const res = await this.request<{ valueRanges?: { values?: Grid }[] }>(
      `${BASE}/${encodeURIComponent(id)}/values:batchGet?${params}`,
    );
    return Object.fromEntries(titles.map((t, i) => [t, res.valueRanges?.[i]?.values ?? []]));
  }

  async update(id: string, requests: SheetRequest[]): Promise<void> {
    await this.request(`${BASE}/${encodeURIComponent(id)}:batchUpdate`, { method: "POST", body: { requests } });
  }
}

export const appendRow = (sheetId: number, cells: CellData[]): SheetRequest => ({
  appendCells: { sheetId, rows: [{ values: cells }], fields: "userEnteredValue" },
});
/** 変える列だけを、連続する範囲ごとに書く。 */
export function updateRow(sheetId: number, row: number, cells: Map<number, CellData>): SheetRequest[] {
  const columns = [...cells.keys()].sort((a, b) => a - b);
  const groups: number[][] = [];
  for (const c of columns) {
    const last = groups.at(-1);
    if (last && last.at(-1) === c - 1) last.push(c);
    else groups.push([c]);
  }
  return groups.map((g) => ({
    updateCells: {
      range: { sheetId, startRowIndex: row, endRowIndex: row + 1, startColumnIndex: g[0], endColumnIndex: g.at(-1)! + 1 },
      rows: [{ values: g.map((c) => cells.get(c)!) }],
      fields: "userEnteredValue",
    },
  }));
}

/** 足りないシートを、見出し、表示形式、固定、保護、はじめの行と一緒に作る（仕様 4.3 の3）。足りていれば空。 */
export function setupRequests(kind: LedgerKind, have: SheetInfo[], now: number, account: string): SheetRequest[] {
  const missing = SCHEMA[kind].filter((s) => !have.some((h) => h.title === s.name));
  if (!missing.length) return [];
  const known = new Set(SCHEMA[kind].map((s) => s.name));
  // 作ったばかりの台帳には、空のシートが1枚だけある。名前を変えて使う
  const blank = have.length === 1 && !known.has(have[0]!.title) ? have[0]! : null;
  let nextId = Math.max(0, ...have.map((h) => h.sheetId)) + 1;
  const requests: SheetRequest[] = [];
  if (blank)
    requests.push({ updateSpreadsheetProperties: { properties: { timeZone: "Asia/Tokyo", locale: "ja_JP" }, fields: "timeZone,locale" } });
  for (const [i, sheet] of missing.entries()) {
    const reuse = blank && i === 0;
    const sheetId = reuse ? blank.sheetId : nextId++;
    const gridProperties = { rowCount: 1000, columnCount: sheet.columns.length + 3, frozenRowCount: 1 };
    requests.push(
      reuse
        ? {
            updateSheetProperties: {
              properties: { sheetId, title: sheet.name, gridProperties },
              fields: "title,gridProperties(rowCount,columnCount,frozenRowCount)",
            },
          }
        : { addSheet: { properties: { sheetId, title: sheet.name, gridProperties } } },
    );
    for (const [c, column] of sheet.columns.entries())
      requests.push({
        repeatCell: {
          range: { sheetId, startRowIndex: 1, startColumnIndex: c, endColumnIndex: c + 1 },
          cell: { userEnteredFormat: { numberFormat: numberFormat(column.type) } },
          fields: "userEnteredFormat.numberFormat",
        },
      });
    const rows = [sheet.columns.map((c) => ({ ...writeCell(c.name), userEnteredFormat: { textFormat: { bold: true } } }))];
    const at = isoJst(now);
    const row = (values: Record<string, string | number>) => sheet.columns.map((c) => writeCell(values[c.name] ?? null)) as typeof rows[0];
    if (sheet.name === SETTINGS)
      for (const [キー, 値] of INITIAL_SETTINGS[kind]) rows.push(row({ キー, 値, 更新日時: at, 更新者: account }));
    if (sheet.name === "業者")
      for (const v of INITIAL_VENDORS) rows.push(row({ ...v, ID: ulid(now), 版: 1, 更新日時: at, 更新者: account }));
    requests.push(
      {
        updateCells: {
          start: { sheetId, rowIndex: 0, columnIndex: 0 },
          rows: rows.map((values) => ({ values })),
          fields: "userEnteredValue,userEnteredFormat.textFormat.bold",
        },
      },
      { addProtectedRange: { protectedRange: { range: { sheetId }, description: "ラボ台帳が使うシート", warningOnly: true } } },
    );
  }
  return requests;
}
