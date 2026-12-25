import { connect, expect, open, PASSWORD, test } from "./helpers";

const field = (page: Parameters<typeof open>[0]) => page.getByLabel("パスワード", { exact: true });

test("はじめてのパスワードは、短すぎるものと、2つが違うものを受け取らない", async ({ page }) => {
  await page.goto("/");
  const set = async (a: string, b: string) => {
    await field(page).fill(a);
    await page.getByLabel("もう一度").fill(b);
    await page.getByRole("button", { name: "このパスワードにする" }).click();
  };
  await set("12345", "12345");
  await expect(page.getByRole("alert")).toContainText("6文字以上");
  await set("123456", "123457");
  await expect(page.getByRole("alert")).toContainText("違います");
});

test("さわらないとロックし、正しいパスワードで続きから使える", async ({ page, google }) => {
  await page.clock.install();
  await connect(page);
  await page.reload();
  await expect(page.getByRole("heading", { name: "台帳につながりました" })).toBeVisible(); // 開き直しただけでは求めない
  await page.clock.runFor(16 * 60_000);
  await expect(field(page)).toBeVisible();
  await expect(page.getByText("me@example.com")).toHaveCount(0);
  const before = google.api.log.length;
  await page.clock.runFor(11 * 60_000);
  expect(google.api.log.length).toBe(before); // ロックの間は通信しない

  await field(page).fill("ちがう番号");
  await page.getByRole("button", { name: "開く" }).click();
  await expect(page.getByRole("alert")).toContainText("違います");
  await field(page).fill(PASSWORD);
  await page.getByRole("button", { name: "開く" }).click();
  await expect(page.getByRole("heading", { name: "台帳につながりました" })).toBeVisible();
  expect(google.api.files.size).toBe(3);
});

test("いまロックすると、ほかの画面も閉じる。パスワードを忘れたら、はじめからやり直せる", async ({ page, context, google }) => {
  await connect(page);
  const other = await context.newPage();
  await other.goto("/");
  await expect(other.getByRole("heading", { name: "台帳につながりました" })).toBeVisible();
  if (await page.getByRole("button", { name: "メニュー" }).isVisible()) await page.getByRole("button", { name: "メニュー" }).click();
  await page.getByRole("button", { name: "設定" }).click();
  await page.getByRole("button", { name: "いまロックする" }).click();
  await expect(field(page)).toBeVisible();
  await expect(field(other)).toBeVisible();
  await other.close();
  await page.getByRole("button", { name: "パスワードを忘れた" }).click();
  await page.getByRole("button", { name: "消してやり直す" }).click();
  await expect(page.getByRole("button", { name: "このパスワードにする" })).toBeVisible();
  await connect(page);
  expect(google.api.files.size).toBe(3);
});

test("パスワードを変えると、新しいほうだけで開く", async ({ page }) => {
  await open(page);
  if (await page.getByRole("button", { name: "メニュー" }).isVisible()) await page.getByRole("button", { name: "メニュー" }).click();
  await page.getByRole("button", { name: "設定" }).click();
  await page.getByRole("button", { name: "パスワードを変える" }).click();
  await page.getByLabel("いまのパスワード").fill(PASSWORD);
  await page.getByLabel("新しいパスワード").fill("あたらしい番号");
  await page.getByLabel("もう一度").fill("あたらしい番号");
  await page.getByRole("button", { name: "変える", exact: true }).click();
  await expect(page.getByText("パスワードを変えました")).toBeVisible();
  await page.getByRole("button", { name: "いまロックする" }).click();
  await field(page).fill(PASSWORD);
  await page.getByRole("button", { name: "開く" }).click();
  await expect(page.getByRole("alert")).toContainText("違います");
  await field(page).fill("あたらしい番号");
  await page.getByRole("button", { name: "開く" }).click();
  await expect(page.getByRole("heading", { name: /月\d+日/ })).toBeVisible();
});
