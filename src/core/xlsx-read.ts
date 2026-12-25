/** Excel のファイル（.xlsx）から、値だけを読む。書式、数式、マクロは読まない。 */
export type Raw = string | number | boolean | null;
export interface SheetData {
  name: string;
  /** rows[0] がシートの1行目 */
  rows: Raw[][];
  /** 日付の番号に足す日数。1904年を起点にするファイルでは 1462 */
  dateShift: number;
}
export class XlsxError extends Error {}
const MAX_BYTES = 30_000_000;

async function inflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new XlsxError("ファイルが大きすぎます。");
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
/** 目次を後ろから読み、要るファイルだけを取り出す関数を返す。 */
function openZip(data: Uint8Array<ArrayBuffer>): (name: string) => Promise<string | null> {
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  let end = data.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new XlsxError("Excel のファイル（.xlsx）として読めません。");
  const files = new Map<string, { at: number; size: number; method: number }>();
  const decoder = new TextDecoder();
  let p = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new XlsxError("ファイルがこわれています。");
    const [n, extra, comment] = [view.getUint16(p + 28, true), view.getUint16(p + 30, true), view.getUint16(p + 32, true)];
    files.set(decoder.decode(data.subarray(p + 46, p + 46 + n)), { at: view.getUint32(p + 42, true), size: view.getUint32(p + 20, true), method: view.getUint16(p + 10, true) });
    p += 46 + n + extra + comment;
  }
  return async (name) => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.at + 30 + view.getUint16(f.at + 26, true) + view.getUint16(f.at + 28, true);
    const body = data.slice(start, start + f.size);
    if (f.method !== 0 && f.method !== 8) throw new XlsxError("このファイルの圧縮の形は読めません。");
    return decoder.decode(f.method === 8 ? await inflate(body) : body);
  };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => (e[0] === "#" ? String.fromCodePoint(e[1]!.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e] ?? all)));
const attr = (tag: string, name: string) => {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag);
  return m ? unescape(m[1]!) : null;
};
/** ふりがな（rPh）を除いて、文字をつなぐ */
const textOf = (xml: string) =>
  [...xml.replace(/<(?:\w+:)?rPh\b.*?<\/(?:\w+:)?rPh>/gs, "").matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>(.*?)<\/(?:\w+:)?t>/gs)].map((m) => unescape(m[1]!).replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))).join("");
function columnIndex(ref: string): number {
  let n = 0;
  for (const c of ref.replace(/\d+$/, "")) n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
}

export async function readXlsx(data: Uint8Array<ArrayBuffer>): Promise<SheetData[]> {
  if (data[0] === 0xd0 && data[1] === 0xcf) throw new XlsxError("パスワード付きか、古い形（.xls）のファイルは読めません。.xlsx で保存し直してください。");
  const file = openZip(data);
  const workbook = await file("xl/workbook.xml");
  const rels = await file("xl/_rels/workbook.xml.rels");
  if (!workbook || !rels) throw new XlsxError("Excel のファイル（.xlsx）として読めません。");
  // 1904年を起点にするファイルでは、日付の番号がずれる
  const shift = /<(?:\w+:)?workbookPr\b[^>]*\bdate1904="(1|true)"/.test(workbook) ? 1462 : 0;
  const targets = new Map([...rels.matchAll(/<Relationship\b([^>]*)>/g)].map((m) => [attr(m[1]!, "Id"), attr(m[1]!, "Target") ?? ""]));
  const shared = [...((await file("xl/sharedStrings.xml")) ?? "").matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>(.*?)<\/(?:\w+:)?si>)/gs)].map((m) => textOf(m[1] ?? ""));
  const out: SheetData[] = [];
  for (const m of workbook.matchAll(/<(?:\w+:)?sheet\b([^>]*)>/g)) {
    const target = targets.get(attr(m[1]!, "r:id")) ?? "";
    const xml = await file(target.startsWith("/") ? target.slice(1) : `xl/${target}`);
    if (xml === null) continue;
    const rows: Raw[][] = [];
    for (const r of xml.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>(.*?)<\/(?:\w+:)?row>)/gs)) {
      const n = Number(attr(r[1]!, "r") ?? rows.length + 1);
      if (n > 20_000) break;
      const row: Raw[] = [];
      for (const c of (r[2] ?? "").matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>(.*?)<\/(?:\w+:)?c>)/gs)) {
        const ref = attr(c[1]!, "r");
        const at = ref ? columnIndex(ref) : row.length;
        if (at > 200) continue;
        const type = attr(c[1]!, "t") ?? "n";
        const v = /<(?:\w+:)?v\b[^>]*>(.*?)<\/(?:\w+:)?v>/s.exec(c[2] ?? "")?.[1];
        if (type === "inlineStr") row[at] = textOf(c[2] ?? "");
        else if (v === undefined) continue;
        else if (type === "s") row[at] = shared[Number(v)] ?? "";
        else if (type === "b") row[at] = v === "1";
        else if (type === "str" || type === "e" || type === "d") row[at] = unescape(v);
        else row[at] = Number(v);
      }
      while (rows.length < n - 1) rows.push([]);
      rows[n - 1] = Array.from(row, (x) => x ?? null);
    }
    out.push({ name: attr(m[1]!, "name") ?? "", rows, dateShift: shift });
  }
  return out;
}
