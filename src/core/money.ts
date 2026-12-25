/** 金額の読み取り（仕様 7.1）。税込の整数の円。読めなければ null。 */
export function parseYen(text: string): number | null {
  const s = text.normalize("NFKC").replace(/[−‐–]/g, "-").trim().replace(/^(-?)\s*[¥\\]/, "$1").replace(/\s*円$/, "");
  if (!/^-?(\d{1,3}(,\d{3})+|\d+)$/.test(s)) return null;
  const n = Number(s.replaceAll(",", ""));
  return Number.isSafeInteger(n) ? n : null;
}
