import type { Page } from "@playwright/test";
import { connect, expect, mockGoogle, open, PASSWORD, test } from "./helpers";

const field = (page: Page) => page.getByLabel("パスワード", { exact: true });
/** 端末の写しから先に描くので、同期の通信が終わるまで待つ。途中で画面を開き直すと、WebKit が中断をエラーとして残す */
async function ready(page: Page) {
  await expect(page.getByRole("heading", { name: "台帳につながりました" })).toBeVisible();
  await page.waitForLoadState("networkidle");
}
async function unlock(page: Page, password: string) {
  await field(page).fill(password);
  await page.getByRole("button", { name: /^(パスワードで)?開く$/ }).click();
}
async function settings(page: Page) {
  await expect(page.getByRole("heading", { level: 1, name: /月\d+日/ })).toBeVisible();
  if (await page.getByRole("button", { name: "メニュー" }).isVisible()) await page.getByRole("button", { name: "メニュー" }).click();
  await page.getByRole("button", { name: "設定" }).click();
}

test("はじめてのパスワードは、短すぎるものと、2つが違うものを受け取らない", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Google ドライブにつなぐ" }).click();
  const set = async (a: string, b: string) => {
    await page.getByLabel("マスターパスワード").fill(a);
    await page.getByLabel("もう一度").fill(b);
    await page.getByRole("button", { name: "このパスワードにする" }).click();
  };
  await set("12345", "12345");
  await expect(page.getByRole("alert")).toContainText("6文字以上");
  await set("123456", "123457");
  await expect(page.getByRole("alert")).toContainText("違います");
});

test("ほかの端末では、同じマスターパスワードを入れるまで台帳を読まない", async ({ page, google, browser }, info) => {
  await connect(page);
  const context = await browser.newContext({ ...info.project.use, baseURL: "http://localhost:4173", serviceWorkers: "block" });
  await mockGoogle(context, google.api);
  const other = await context.newPage();
  const from = google.api.log.length;
  await open(other, "ちがう番号");
  await expect(other.getByRole("alert")).toContainText("違います");
  await expect(other.getByLabel("もう一度")).toHaveCount(0); // 決め直す画面ではない
  await other.reload();
  await expect(other.getByRole("button", { name: "Google ドライブにつなぐ" })).toBeVisible();
  expect(google.api.log.slice(from).filter((l) => /spreadsheets|POST|PATCH/.test(l))).toEqual([]);
  await connect(other);

  // 1台目で変えると、2台目も、次につないだあとは新しいほうで開く
  await settings(page);
  await page.getByRole("button", { name: "パスワードを変える" }).click();
  await page.getByLabel("いまのパスワード").fill(PASSWORD);
  await page.getByLabel("新しいパスワード").fill("あたらしい番号");
  await page.getByLabel("もう一度").fill("あたらしい番号");
  await page.getByRole("button", { name: "変える", exact: true }).click();
  await expect(page.getByText("マスターパスワードを変えました")).toBeVisible();
  await other.reload();
  await ready(other);
  await expect(other.getByRole("button", { name: /に同期しました/ }).or(other.getByText("me@example.com")).first()).toBeVisible();
  for (const p of [page, other]) {
    if (p === other) await settings(p);
    await p.getByRole("button", { name: "いまロックする" }).click();
    await unlock(p, PASSWORD);
    await expect(p.getByRole("alert")).toContainText("違います");
    await unlock(p, "あたらしい番号");
    await expect(field(p)).toHaveCount(0);
  }
  await context.close();
});

test("端末ごとのパスワード（0.2.0）から、写しを残したまま切り替わる", async ({ page, google }) => {
  await connect(page);
  // 0.2.0 の形に戻す：ドライブにはなく、端末の記録に番号がない
  for (const f of google.api.files.values()) if (f.appProperties["labLedger"] === "lock") f.trashed = true;
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done) => (indexedDB.open("lab-ledger").onsuccess = (e) => done((e.target as IDBOpenDBRequest).result)));
    const kv = db.transaction("kv", "readwrite").objectStore("kv");
    kv.get("lock").onsuccess = (e) => {
      const { id: _, ...old } = (e.target as IDBRequest<Record<string, unknown>>).result;
      kv.put(old, "lock");
    };
    await new Promise((done) => (kv.transaction.oncomplete = done));
  });
  await page.reload();
  await page.getByLabel("マスターパスワード").fill("おなじ番号です");
  await page.getByLabel("もう一度").fill("おなじ番号です");
  await page.getByRole("button", { name: "このパスワードにする" }).click();
  await ready(page);
  await settings(page);
  await page.getByRole("button", { name: "いまロックする" }).click();
  await unlock(page, "おなじ番号です");
  await expect(field(page)).toHaveCount(0);
  expect(google.api.files.size).toBe(5);
});

test("さわらないとロックし、正しいパスワードで続きから使える", async ({ page, google }) => {
  await page.clock.install();
  await connect(page);
  await page.reload();
  await ready(page); // 開き直しただけでは求めない
  await page.clock.runFor(16 * 60_000);
  await expect(field(page)).toBeVisible();
  await expect(page.getByText("me@example.com")).toHaveCount(0);
  const before = google.api.log.length;
  await page.clock.runFor(11 * 60_000);
  expect(google.api.log.length).toBe(before); // ロックの間は通信しない

  await unlock(page, "ちがう番号");
  await expect(page.getByRole("alert")).toContainText("違います");
  await unlock(page, PASSWORD);
  await ready(page);
  expect(google.api.files.size).toBe(4);
});

test("いまロックすると、ほかの画面も閉じる。はじめからやり直しても、マスターパスワードが要る", async ({ page, context, google }) => {
  await connect(page);
  const other = await context.newPage();
  await other.goto("/");
  await ready(other);
  await settings(page);
  await page.getByRole("button", { name: "いまロックする" }).click();
  await expect(field(page)).toBeVisible();
  await expect(field(other)).toBeVisible();
  await other.close();
  await page.getByRole("button", { name: "パスワードを忘れた" }).click();
  await page.getByRole("button", { name: "消してやり直す" }).click();
  await expect(page.getByRole("button", { name: "Google ドライブにつなぐ" })).toBeVisible();
  await open(page, "ちがう番号");
  await expect(page.getByRole("alert")).toContainText("違います");
  await connect(page);
  expect(google.api.files.size).toBe(4);

  // ドライブのファイルを消せば、決め直せる
  [...google.api.files.values()].find((f) => f.appProperties["labLedger"] === "lock")!.trashed = true;
  await page.reload();
  await expect(page.getByLabel("もう一度")).toBeVisible();
});

test("パスキーで開ける。やめるとパスワードに戻る", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "仮の認証器は Chromium にしかない");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true },
  });
  await open(page);
  await expect(page.getByText("パスワードの代わりに")).toBeVisible();
  await page.getByRole("button", { name: /を使う$/ }).click();
  await ready(page);
  await settings(page);
  await page.getByRole("button", { name: "いまロックする" }).click();

  const biometric = page.getByRole("button", { name: /^(?!パスワード).+ で開く$/ });
  await expect(biometric).toBeFocused();
  await biometric.click();
  await expect(field(page)).toHaveCount(0);

  await settings(page);
  await page.getByRole("button", { name: "使うのをやめる" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "使うのをやめる" }).click();
  await page.getByRole("button", { name: "使う", exact: true }).click();
  await page.getByLabel("いまのパスワード").fill(PASSWORD);
  await page.getByRole("button", { name: /を使う$/ }).click();
  await expect(page.getByText("で開けるようにしました")).toBeVisible();

  // 認証に失敗しても、パスワードで開ける
  await page.getByRole("button", { name: "いまロックする" }).click();
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
  await biometric.click();
  await expect(page.getByRole("alert")).toContainText("確かめられませんでした");
  await unlock(page, PASSWORD);
  await settings(page);
  await page.getByRole("button", { name: "使うのをやめる" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "使うのをやめる" }).click();
  await page.getByRole("button", { name: "いまロックする" }).click();
  await expect(field(page)).toBeVisible();
  await expect(biometric).toHaveCount(0);
});
