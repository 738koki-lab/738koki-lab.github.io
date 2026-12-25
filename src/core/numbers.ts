/** 管理番号と棚番号（仕様 5.5、9.4）。 */
export type NumberKind = "reagent" | "shelf";
export const TEST_NUMBER = "R00-0000";
const PATTERN = /^(R\d{2}-\d{4,}|C-\d{4,})$/;

const prefixOf = (kind: NumberKind, year: number): string =>
  kind === "shelf" ? "C-" : `R${String(year % 100).padStart(2, "0")}-`;

/** いまある番号（ごみ箱の行も含む）の最大に1を足す。 */
export function nextNumber(kind: NumberKind, year: number, have: Iterable<string>): string {
  const prefix = prefixOf(kind, year);
  let max = 0;
  for (const h of have) if (PATTERN.test(h) && h.startsWith(prefix)) max = Math.max(max, Number(h.slice(prefix.length)));
  return prefix + String(max + 1).padStart(4, "0");
}

/** 読み取った文字から番号を取り出す。このアプリのラベルでなければ null。 */
export function parseScanned(text: string, origin: string): string | null {
  const s = text.trim();
  const at = s.toLowerCase().startsWith(`${origin}/#`.toLowerCase()) ? s.slice(origin.length + 2) : s;
  const number = at.toUpperCase();
  return PATTERN.test(number) ? number : null;
}

/** 手で入れた番号。数字だけなら今年度の管理番号、C を付ければ棚番号とみなす。 */
export function parseTyped(text: string, year: number): string | null {
  const s = text.normalize("NFKC").toUpperCase().replace(/[\s‐‑–—−ー]/g, (c) => (/\s/.test(c) ? "" : "-"));
  if (PATTERN.test(s)) return s;
  const digits = /^(\d{1,6})$/.exec(s)?.[1];
  if (digits && Number(digits) > 0) return prefixOf("reagent", year) + String(Number(digits)).padStart(4, "0");
  const shelf = /^C-?(\d{1,6})$/.exec(s)?.[1];
  if (shelf && Number(shelf) > 0) return `C-${String(Number(shelf)).padStart(4, "0")}`;
  const full = /^R(\d{2})-?(\d{1,6})$/.exec(s);
  return full && Number(full[2]) > 0 ? `R${full[1]}-${String(Number(full[2])).padStart(4, "0")}` : null;
}
