import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "@playwright/test";
import decodeQR from "qr/decode.js";
import { connect, expect, test, mockGoogle } from "./helpers";

/** 画面に出ているラベルの画素 */
const pixels = async (page: Page) => {
  const image = page.getByRole("img", { name: "R00-0000 のラベル" });
  await expect(image).toBeVisible();
  const got = await image.evaluate(async (el: HTMLImageElement) => {
    await el.decode();
    const c = document.createElement("canvas");
    c.width = el.naturalWidth;
    c.height = el.naturalHeight;
    const x = c.getContext("2d")!;
    x.drawImage(el, 0, 0);
    return { width: c.width, height: c.height, data: [...x.getImageData(0, 0, c.width, c.height).data] };
  });
  return { ...got, data: Uint8ClampedArray.from(got.data) };
};
const openLabel = async (page: Page) => {
  await connect(page);
  await page.getByRole("button", { name: "設定" }).click();
  await page.getByRole("button", { name: "試し刷りへ" }).click();
};

test("ラベルは白黒で、印刷できる範囲に収まり、読み取れる", async ({ page }) => {
  await openLabel(page);
  const image = await pixels(page);
  expect([image.width, image.height]).toEqual([732, 342]);
  let outside = 0;
  const tones = new Set<number>();
  for (let y = 0; y < 342; y++)
    for (let x = 0; x < 732; x++) {
      const v = image.data[(y * 732 + x) * 4]!;
      tones.add(v);
      if (!v && (x < 18 || x >= 714 || y < 36 || y >= 306)) outside++;
    }
  expect([outside, [...tones].sort()]).toEqual([0, [0, 255]]);
  expect(decodeQR(image, { effort: Infinity, timeLimit: 3000 })).toBe("http://localhost:4173/#R00-0000");
});

test("PC の印刷は、62 × 29 mm の1ページになる", async ({ page }, info) => {
  await openLabel(page);
  await pixels(page);
  await page.evaluate(() => (window.print = () => document.body.setAttribute("data-printed", "")));
  await page.getByRole("button", { name: "印刷する" }).click();
  await expect(page.locator("body[data-printed]")).toBeAttached();
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  const text = pdf.toString("latin1");
  const boxes = [...text.matchAll(/\/MediaBox \[([^\]]+)\]/g)].map((m) => m[1]!.trim().split(/\s+/).map(Number));
  expect(boxes.length).toBe(1);
  expect(boxes[0]![2]! / 72 * 25.4).toBeCloseTo(62, 0);
  expect(boxes[0]![3]! / 72 * 25.4).toBeCloseTo(29, 0);
  writeFileSync(info.outputPath("print.pdf"), pdf);
});

test("カメラで読み取ると、知らせて画面を閉じる", async ({ page }) => {
  await openLabel(page);
  const folder = mkdtempSync(join(tmpdir(), "label-")); // Chrome は、日本語の入ったパスを開けないことがある
  const png = join(folder, "label.png");
  const src = await page.getByRole("img", { name: "R00-0000 のラベル" }).evaluate(async (el: HTMLImageElement) => {
    const c = document.createElement("canvas");
    c.width = 1280;
    c.height = 720;
    const x = c.getContext("2d")!;
    x.fillStyle = "#6a7680";
    x.fillRect(0, 0, 1280, 720);
    x.translate(640, 360);
    x.rotate(0.12);
    x.drawImage(el, -366, -171);
    return c.toDataURL("image/png");
  });
  writeFileSync(png, Buffer.from(src.split(",")[1]!, "base64"));
  const video = join(folder, "camera.y4m");
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-loop", "1", "-i", png, "-t", "1", "-r", "10", "-pix_fmt", "yuv420p", video]);
  const executablePath = process.env["CHROMIUM_PATH"];
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${video}`],
  });
  const context = await browser.newContext({ baseURL: "http://localhost:4173", viewport: { width: 390, height: 844 }, permissions: ["camera"], serviceWorkers: "block" });
  await mockGoogle(context);
  const phone = await context.newPage();
  await connect(phone);
  await phone.getByRole("button", { name: "読み取る", exact: true }).click();
  await expect(phone.getByText("試しのラベルを読み取りました")).toBeVisible({ timeout: 20_000 });
  await expect(phone.getByRole("heading", { name: "ラベルを読み取る" })).toHaveCount(0);
  await browser.close();
});

test("写真と番号でも読み取れる。QR コードから開いても番号を受け取る", async ({ page }) => {
  await openLabel(page);
  const buffer = await page.getByRole("img", { name: "R00-0000 のラベル" }).screenshot();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const scan = () => page.getByRole("button", { name: "読み取る", exact: true }).click();
  await scan();
  await page.locator("input[type=file]").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer });
  await expect(page.getByText("試しのラベルを読み取りました")).toBeVisible();
  await scan();
  await page.getByRole("button", { name: "番号を入力する" }).click();
  await page.getByLabel("番号").fill("abc");
  await page.getByRole("button", { name: "開く" }).click();
  await expect(page.getByRole("alert")).toContainText("番号の形が違います");
  await page.getByLabel("番号").fill("c7");
  await page.getByRole("button", { name: "開く" }).click();
  await expect(page.getByText("C-0007 は、台帳に見つかりません")).toBeVisible();

  await page.goto("about:blank");
  await page.goto("/#r26-0051");
  await expect(page.getByText("R26-0051 は、台帳に見つかりません")).toBeVisible();
  expect(page.url()).toBe("http://localhost:4173/");
});
