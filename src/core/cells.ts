/** セルと値の変換（仕様 5.1）。 */
import { parseYen } from "./money";
import type { Column, ColumnType } from "./schema";
import { dateFromSerial, dateTimeFromSerial, parseDate } from "./time";

/** 空は null。はい・いいえは文字のまま持つ */
export type Value = string | number | null;
export const BAD = Symbol("読めない値");

/** values:batchGet が返す生の値を読む。 */
export function readCell(raw: unknown, { type, required }: Column): Value | typeof BAD {
  if (raw === undefined || raw === null || raw === "") return required ? BAD : null;
  const text = String(raw);
  if (type === "text") return typeof raw === "boolean" ? text.toUpperCase() : text;
  if (type === "date") return (typeof raw === "number" ? dateFromSerial(raw) : parseDate(text)) ?? BAD;
  if (type === "datetime") {
    if (typeof raw === "number") return dateTimeFromSerial(raw) ?? BAD;
    return Number.isNaN(Date.parse(text)) ? BAD : text;
  }
  if (type === "int" || type === "yen")
    return (typeof raw === "number" ? (Number.isSafeInteger(raw) ? raw : null) : parseYen(text)) ?? BAD;
  if (type === "bool") {
    if (typeof raw === "boolean") return raw ? "はい" : "いいえ";
    return text === "はい" || text === "いいえ" ? text : BAD;
  }
  return type.includes(text) ? text : BAD;
}

export interface CellData {
  userEnteredValue?: { stringValue: string } | { numberValue: number };
}
/** 文字は stringValue で入れるので、= で始まっても数式にならない。 */
export const writeCell = (value: Value): CellData =>
  value === null || value === ""
    ? {}
    : { userEnteredValue: typeof value === "number" ? { numberValue: value } : { stringValue: value } };

export const numberFormat = (type: ColumnType): { type: string; pattern?: string } =>
  type === "int" || type === "yen" ? { type: "NUMBER", pattern: "#,##0" } : { type: "TEXT" };
