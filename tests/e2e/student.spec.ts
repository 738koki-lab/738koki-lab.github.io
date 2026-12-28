import type { BrowserContext, Page } from "@playwright/test";
import { decodeQR } from "qr/decode.js";
import { fakeScript, type FakeScript } from "../fake-script";
import { NOW } from "../fixtures/stage2";
import { seed } from "../fixtures/stage5";
import { connect, expect, test } from "./helpers";

const DOOR = "AKfycb" + "x".repeat(66);
const URL_ = `https://script.google.com/macros/s/${DOOR}/exec`;
/** 受け口への通信を、組み立てたスクリプトそのものにつなぐ */
async function route(context: BrowserContext, script: () => FakeScript): Promise<{ sent: any[]; lose: number }> {
  const state = { sent: [] as any[], lose: 0 };
  await context.route("https://script.google.com/**", async (r) => {
    const q = r.request();
    expect(q.method()).toBe("POST"); // 確かめの通信（OPTIONS）が要らない形で送る
    expect(q.url()).toBe(URL_);
    state.sent.push(JSON.parse(q.postData()!));
    const body = JSON.stringify(script().post(q.postData()!));
    if (state.lose > 0 && state.lose--) return r.abort(); // 書いたあとに、返事だけが届かない
    await r.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, contentType: "application/json", body });
  });
  return state;
}
const check = async (page: Page, name: string, path: string) => {
  await page.screenshot({ path, fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => [...document.querySelectorAll("button, a, input:not([type=radio])")].filter((e) => (e as HTMLElement).offsetParent && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent)), name).toEqual([]);
};

test("受け口を準備し、学生が QR だけで記録し、依頼がメールで届く", async ({ page, google, browser, context }, info) => {
  test.setTimeout(90_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.clock.setFixedTime(NOW);
  await connect(page);
  await page.waitForLoadState("networkidle");
  seed(google.api);
  await page.reload();
  await expect(page.getByText("基盤B").first()).toBeVisible();
  const ledger = [...google.api.files.values()].find((f) => f.appProperties["labLedger"] === "stock")!.id;
  const script = await fakeScript(google.api, ledger, NOW.getTime());
  await route(context, () => script);

  await page.getByRole("navigation", { name: "メイン" }).getByRole("button", { name: "設定" }).click();
  await expect(page.getByLabel("依頼と発注を知らせるメールアドレス")).toHaveValue("me@example.com");
  const mail = page.locator("section", { has: page.getByRole("heading", { name: "学生の記録とメール" }) });
  await mail.getByRole("button", { name: "足す" }).click();
  await page.getByLabel("依頼と発注を知らせるメールアドレス").fill("partner@example.com");
  await mail.getByRole("button", { name: "足す" }).click();
  await expect(page.getByRole("button", { name: "partner@example.comに知らせるのをやめる" })).toBeVisible();
  await page.getByRole("button", { name: "準備する" }).click();
  await page.getByRole("button", { name: "スクリプトをコピー" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`const LEDGER_ID = "${ledger}"`);
  await page.getByRole("button", { name: "設定をコピー" }).click();
  await expect.poll(async () => JSON.parse(await page.evaluate(() => navigator.clipboard.readText()))["webapp"]).toEqual({ executeAs: "USER_DEPLOYING", access: "ANYONE_ANONYMOUS" });
  await mail.screenshot({ path: info.outputPath("setup.png") });
  await page.getByLabel("ウェブアプリの URL").fill("https://script.google.com/home");
  await page.getByRole("button", { name: "登録して確かめる" }).click();
  await expect(page.getByText("アドレスの形が違います。", { exact: false })).toBeVisible();
  await page.getByLabel("ウェブアプリの URL").fill(URL_);
  await page.getByRole("button", { name: "登録して確かめる" }).click();
  await expect(page.getByText("「start」を1回実行してください", { exact: false })).toBeVisible();
  script.start();
  await page.getByRole("button", { name: "登録して確かめる" }).click();
  await expect(page.getByAltText("学生用の「はじめの QR」")).toBeVisible();
  await page.getByRole("button", { name: "つながるか確かめる" }).click();
  await expect(page.getByText("メールの知らせも動いています")).toBeVisible();
  await mail.screenshot({ path: info.outputPath("door.png") });
  await page.getByAltText("学生用の「はじめの QR」").evaluate((e) => (e as HTMLImageElement).decode());
  const key = google.api.records("stock", "設定").find((r) => r["キー"] === "学生用の鍵")!["値"];
  // 印刷したものを読み取ると、登録のリンクになる
  const pixels = await page.getByAltText("学生用の「はじめの QR」").evaluate((e) => {
    const img = e as HTMLImageElement;
    const c = Object.assign(document.createElement("canvas"), { width: img.naturalWidth, height: img.naturalHeight });
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    return { width: c.width, height: c.height, data: [...ctx.getImageData(0, 0, c.width, c.height).data] };
  });
  expect(decodeQR({ ...pixels, data: Uint8ClampedArray.from(pixels.data) })).toBe(`http://localhost:4173/#lab=${DOOR}.${String(key)}`);
  await page.evaluate(() => (window.print = () => document.body.setAttribute("data-printed", "")));
  await page.getByRole("button", { name: "A5 で印刷する" }).click();
  await expect(page.locator("body[data-printed]")).toBeAttached();
  const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString("latin1");
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
  const [, w, h] = /\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf)!;
  expect([Math.round((Number(w) / 72) * 25.4), Math.round((Number(h) / 72) * 25.4)]).toEqual([148, 210]);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));

  // 学生の iPhone。Google には一度もつながない
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const state = await route(phone, () => script);
  const others: string[] = [];
  phone.on("request", (r) => void (/google/.test(r.url()) && !r.url().startsWith(URL_) && others.push(r.url())));
  let t = await phone.newPage();
  await t.clock.setFixedTime(NOW);
  await t.goto("/#R26-0042");
  await expect(t.getByRole("button", { name: "Google ドライブにつなぐ" })).toBeVisible(); // 登録の前
  await expect(t.getByText("「はじめの QR」", { exact: false })).toBeVisible();
  await t.goto("about:blank");
  await t.goto(`/#lab=${DOOR}.${String(key)}`);
  await t.getByLabel("あなたの名前").fill("学生A");
  await check(t, "name", info.outputPath("name.png"));
  await t.getByRole("button", { name: "決める" }).click();
  expect(t.url()).not.toContain(String(key));
  // 登録の前に読んだラベルに、そのまま進む
  await expect(t.getByRole("heading", { name: "KOD One PCR Master Mix" })).toBeVisible();
  await t.getByRole("button", { name: "はじめの画面に戻る" }).click();
  await check(t, "home", info.outputPath("student-home.png"));
  await t.close();

  // 次の日、標準のカメラでラベルを読む
  t = await phone.newPage();
  await t.clock.setFixedTime(NOW);
  await t.goto("/#R26-0049");
  await expect(t.getByRole("heading", { name: "脱イオンホルムアミド" })).toBeVisible();
  await check(t, "card", info.outputPath("student-card.png"));
  state.lose = 1;
  await t.getByRole("button", { name: "開封を記録する" }).click();
  await expect(t.getByRole("alert")).toContainText("二重には記録されません");
  await t.getByRole("button", { name: "開封を記録する" }).click();
  await expect(t.getByRole("status")).toContainText("開封を記録しました");
  const row = () => google.api.records("stock", "試薬").find((r) => r["管理番号"] === "R26-0049")!;
  expect(row()).toMatchObject({ 開封した人: "学生A", 開封日: "2026-12-24" });
  await t.getByRole("button", { name: "取り消す" }).click();
  await expect(t.getByRole("button", { name: "開封を記録する" })).toBeVisible();
  expect(row()["開封日"]).toBeNull();
  await t.getByRole("button", { name: "開封を記録する" }).click();
  await t.getByRole("button", { name: "使い切りを記録する" }).click();
  await t.getByLabel("メモ（なくてもよい）").fill("来週までに");
  await check(t, "ask", info.outputPath("student-ask.png"));
  await t.getByRole("button", { name: "この数で依頼する" }).click();
  await expect(t.getByRole("status")).toContainText("再発注を依頼しました");
  await expect(t.getByText("学生Aが", { exact: false })).toBeVisible();
  await t.goto("about:blank");
  await t.goto("/#C-0005");
  await t.getByRole("button", { name: "1つ取り出した" }).click();
  await expect(t.getByRole("status")).toContainText("1つ取り出しました");
  await check(t, "supply", info.outputPath("student-supply.png"));
  // キットは、使った数で減る
  google.api.edit("stock", "品目", google.api.records("stock", "品目").findIndex((r) => r["品名"] === "KOD One PCR Master Mix") + 1, { 中身の数: 100, 中身の単位: "回" });
  await t.goto("about:blank");
  await t.goto("/#R26-0043");
  await t.getByLabel("使った数（回）").fill("30");
  await check(t, "kit", info.outputPath("student-kit.png"));
  await t.getByRole("button", { name: "使った数を記録する" }).click();
  await expect(t.getByText("70 / 100回")).toBeVisible();
  await t.getByRole("button", { name: "取り消す" }).click();
  await expect(t.getByText("100 / 100回")).toBeVisible();
  expect(others).toEqual([]);
  expect(JSON.stringify(state.sent)).not.toContain("基盤");

  // メールと、管理する人のホーム
  script.tick();
  expect(script.mails).toHaveLength(1);
  expect(script.mails[0]).toMatchObject({ to: "me@example.com,partner@example.com" });
  expect(script.mails[0]!.body).toContain("メモ：来週までに");
  await page.clock.setFixedTime(NOW.getTime() + 6 * 60_000);
  await page.goto("about:blank");
  await page.goto("/");
  await expect(page.getByRole("region", { name: "お知らせ" })).toContainText("学生Aが再発注を依頼しました");

  // QR を作り直すと、前の端末は使えない
  await page.getByRole("navigation", { name: "メイン" }).getByRole("button", { name: "設定" }).click();
  await page.getByRole("button", { name: "QR を作り直す" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "作り直す" }).click();
  await expect.poll(() => google.api.records("stock", "設定").find((r) => r["キー"] === "学生用の鍵")!["値"]).not.toBe(key);
  await t.getByRole("button", { name: "使った数を記録する" }).click();
  await expect(t.getByRole("alert")).toContainText("読み直してください");
  await phone.close();
});
