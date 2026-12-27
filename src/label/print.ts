/** ラベルを印刷に回す（仕様 9.3）。PC は印刷の画面、iPhone は PDF を共有の画面へ。 */
import { labelPdf } from "./pdf";

export async function labelFile(images: ImageData[], number: string): Promise<File> {
  return new File([await labelPdf(images)], `label-${number}.pdf`, { type: "application/pdf" });
}
export const canShare = (file: File): boolean => !!navigator.canShare?.({ files: [file] });

/**
 * 印刷用の画面を作り、印刷の画面を開く。urls は実寸の PNG。
 * 画像が読み込まれる前に開くと白紙になるので、先に待つ。
 */
export async function printPage(urls: string[], paper: "label" | "A5" = "label"): Promise<void> {
  document.getElementById("print")?.remove();
  const sheet = document.createElement("div");
  sheet.id = "print";
  sheet.dataset["paper"] = paper;
  const images = urls.map((src) => {
    const img = document.createElement("img");
    img.src = src;
    img.alt = "";
    sheet.append(img);
    return img;
  });
  document.body.append(sheet);
  await Promise.all(images.map((i) => i.decode()));
  window.addEventListener("afterprint", () => sheet.remove(), { once: true });
  window.print();
}
