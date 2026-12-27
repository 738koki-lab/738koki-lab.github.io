/** ラベルを canvas に描く（仕様 9.1、9.2）。1ドットを1画素とし、最後に白黒の2値にする。 */
import encodeQR from "qr";

export const LABEL = { width: 732, height: 342, mmWidth: 62, mmHeight: 29 } as const;
/** プリンターが印刷できる範囲 */
export const PRINTABLE = { left: 18, top: 36, right: 714, bottom: 306 } as const;
const INK_LEVEL = 140;
const TEXT_LEFT = 325;
const TEXT_RIGHT = 706;
const SANS = '"IBM Plex Sans JP", sans-serif';
const MONO = '"IBM Plex Mono", monospace';

export interface LabelContent {
  number: string;
  name: string;
  /** 試薬は型番、消耗品は内容量 */
  detail: string;
  /** 試薬の納品日（YYYY-MM-DD） */
  delivered?: string | null;
  kind: "reagent" | "shelf" | "test";
}

export function qrModules(origin: string, number: string): boolean[][] {
  // まわりの1列を除く。ラベルの余白が、その代わりになる
  return encodeQR(`${origin}/#${number}`, "raw", { ecc: "medium", border: 1 }).slice(1, -1).map((r) => r.slice(1, -1));
}

/** 幅に収まるように折り返す。maxLines を超えたら、末尾を … にする。 */
export function wrap(text: string, width: number, maxLines: number, measure: (s: string) => number): string[] {
  const words = text.trim().match(/[\u0021-\u024F]+\s*|\s+|./gu) ?? [];
  const lines = [""];
  for (const word of words) {
    let rest = word;
    if (lines.at(-1) && measure((lines.at(-1)! + rest).trimEnd()) > width) lines.push("");
    while (measure(rest.trimEnd()) > width) {
      let n = rest.length;
      while (n > 1 && measure(rest.slice(0, n)) > width) n--;
      lines[lines.length - 1] = rest.slice(0, n);
      lines.push("");
      rest = rest.slice(n);
    }
    lines[lines.length - 1] += lines.at(-1) ? rest : rest.trimStart();
  }
  const out = lines.map((l) => l.trimEnd()).filter(Boolean);
  if (out.length <= maxLines) return out;
  let last = out[maxLines - 1]!;
  while (last && measure(`${last}…`) > width) last = [...last].slice(0, -1).join("").trimEnd();
  return [...out.slice(0, maxLines - 1), `${last}…`];
}

export async function drawLabel(content: LabelContent, origin: string): Promise<ImageData> {
  const text = Object.values(content).join("") + "開封納品取り出したら読み取るアプリの試し刷りです…";
  await Promise.all([
    document.fonts.load(`600 70px ${MONO}`, content.number),
    document.fonts.load(`600 32px ${SANS}`, text),
    document.fonts.load(`400 24px ${SANS}`, text),
    document.fonts.load(`400 24px ${MONO}`, content.detail),
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = LABEL.width;
  canvas.height = LABEL.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";

  const modules = qrModules(origin, content.number);
  const cell = Math.floor(264 / modules.length); // 29 なら 9 ドット、33 なら 8 ドット
  const side = cell * modules.length;
  const top = Math.floor((LABEL.height - side) / 2);
  modules.forEach((row, y) => row.forEach((on, x) => on && ctx.fillRect(36 + x * cell, top + y * cell, cell, cell)));

  const width = TEXT_RIGHT - TEXT_LEFT;
  const put = (s: string, font: string, baseline: number, align: CanvasTextAlign = "left") => {
    ctx.font = font;
    ctx.textAlign = align;
    ctx.fillText(s, align === "left" ? TEXT_LEFT : TEXT_RIGHT, baseline);
  };
  put(content.number, `600 70px ${MONO}`, 96);
  const nameFont = `600 32px ${SANS}`;
  ctx.font = nameFont;
  wrap(content.name, width, 2, (s) => ctx.measureText(s).width).forEach((line, i) => put(line, nameFont, 145 + i * 39, "left"));
  if (content.kind === "reagent") {
    const code = [...content.detail].length > 14 ? `${[...content.detail].slice(0, 13).join("")}…` : content.detail;
    put(code, `400 24px ${MONO}`, 232);
    if (content.delivered) put(`納品 ${content.delivered.replaceAll("-", "/")}`, `400 24px ${SANS}`, 232, "right");
    put("開封", `400 27px ${SANS}`, 299);
    ctx.fillRect(TEXT_LEFT + 66, 301, width - 66, 2);
  } else {
    ctx.font = `400 24px ${SANS}`;
    put(wrap(content.detail, width, 1, (s) => ctx.measureText(s).width)[0] ?? "", `400 24px ${SANS}`, 240);
    put(content.kind === "shelf" ? "取り出したら読み取る" : "印刷と読み取りの確認用", `400 27px ${SANS}`, 294);
  }

  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let p = 0; p < image.data.length; p += 4) {
    const light = 0.299 * image.data[p]! + 0.587 * image.data[p + 1]! + 0.114 * image.data[p + 2]!;
    image.data[p] = image.data[p + 1] = image.data[p + 2] = light > INK_LEVEL ? 255 : 0;
    image.data[p + 3] = 255;
  }
  return image;
}

export async function toPngUrl(image: ImageData): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext("2d")!.putImageData(image, 0, 0);
  return URL.createObjectURL(await toBlob(canvas));
}
async function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("画像を作れませんでした");
  return blob;
}

/** 学生用の「はじめの QR」。A5 の紙1枚 */
export async function drawPoster(link: string): Promise<Blob> {
  const lines = ["試薬と消耗品の記録", "はじめの QR", "1. スマートフォンのカメラで読み、開いた画面で名前を入れる", "2. 次からは、箱や棚のラベルの QR を読む", "3. 開封、使い切り、取り出し、再発注の依頼を記録する", "Google アカウントは要りません。", "この QR は、部屋の外に出さないでください。"] as const;
  const text = lines.join("");
  await Promise.all([document.fonts.load(`600 60px ${SANS}`, text), document.fonts.load(`400 36px ${SANS}`, text)]);
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [1240, 1751];
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  const put = (s: string, font: string, y: number, align: CanvasTextAlign = "center") => {
    ctx.font = font;
    ctx.textAlign = align;
    ctx.fillText(s, align === "center" ? canvas.width / 2 : 150, y);
  };
  put(lines[0], `600 68px ${SANS}`, 170);
  put(lines[1], `600 46px ${SANS}`, 250);
  const modules = encodeQR(link, "raw", { ecc: "medium", border: 1 }).slice(1, -1).map((r) => r.slice(1, -1));
  const cell = Math.floor(860 / modules.length);
  const [left, top] = [Math.floor((canvas.width - cell * modules.length) / 2), 320];
  modules.forEach((row, y) => row.forEach((on, x) => on && ctx.fillRect(left + x * cell, top + y * cell, cell, cell)));
  lines.slice(2, 5).forEach((line, i) => put(line, `400 34px ${SANS}`, 1290 + i * 66, "left"));
  put(lines[5], `400 34px ${SANS}`, 1540);
  put(lines[6], `600 34px ${SANS}`, 1606);
  return toBlob(canvas);
}
