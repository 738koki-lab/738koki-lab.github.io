/** 日付と時刻。日本時間に固定し、日付は YYYY-MM-DD の文字列のまま扱う（仕様 7.1）。 */
const JST_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;
/** スプレッドシートの通し番号の起点 */
const SERIAL_ZERO = Date.UTC(1899, 11, 30);

/** 例 2026-12-24T18:42:05+09:00 */
export const isoJst = (ms: number): string => `${new Date(ms + JST_MS).toISOString().slice(0, 19)}+09:00`;
export const dateJst = (ms: number): string => isoJst(ms).slice(0, 10);
/** 例 18:42 */
export const clockJst = (ms: number): string => isoJst(ms).slice(11, 16);

/** 実在する日付なら YYYY-MM-DD にする。2026/12/24 の形も受け取る。 */
export function parseDate(text: string): string | null {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(text.normalize("NFKC").trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0, 10);
}
export const dateFromSerial = (n: number): string | null =>
  n >= 1 && n < 2_958_466 ? new Date(SERIAL_ZERO + Math.floor(n) * DAY_MS).toISOString().slice(0, 10) : null;
export const dateTimeFromSerial = (n: number): string | null =>
  dateFromSerial(n) && `${new Date(SERIAL_ZERO + Math.round(n * 86_400) * 1000).toISOString().slice(0, 19)}+09:00`;

/** 4月1日から翌年3月31日まで */
export function fiscalYear(date: string): number {
  const y = Number(date.slice(0, 4));
  return Number(date.slice(5, 7)) >= 4 ? y : y - 1;
}
/** 日付の足し算と、2つの日付の間の日数 */
export const addDays = (date: string, n: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
export const serialOf = (date: string): number => Math.round((Date.parse(`${date}T00:00:00Z`) - SERIAL_ZERO) / DAY_MS);
